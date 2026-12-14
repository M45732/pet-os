-- Phase 1 foundation: profiles, privacy preferences, audit log, command idempotency.
-- Rules (docs/DATABASE.md): RLS default deny, clients select own rows only, all writes
-- go through server commands (ADR 0010) that call service-role-only functions.

-- ---------------------------------------------------------------- profiles
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text check (display_name is null or char_length(display_name) between 1 and 50),
  locale text not null default 'en' check (locale in ('de', 'en')),
  birth_year integer check (birth_year is null or birth_year between 1900 and 2100),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.profiles is 'One row per auth user. Written only via app_update_profile.';

-- ---------------------------------------------------------------- privacy preferences
create table public.privacy_preferences (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  purpose text not null check (purpose ~ '^[a-z][a-z0-9_.]{1,63}$'),
  granted boolean not null,
  version integer not null default 1 check (version >= 1),
  updated_at timestamptz not null default now(),
  unique (user_id, purpose)
);
create index privacy_preferences_user_id_idx on public.privacy_preferences (user_id);

-- ---------------------------------------------------------------- audit log
-- user_id is set null when the account is deleted, so the entry stays without personal link.
create table public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users (id) on delete set null,
  action text not null check (action ~ '^[a-z][a-z0-9_.]{1,63}$'),
  target_type text,
  target_id text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index audit_logs_user_id_created_at_idx on public.audit_logs (user_id, created_at desc);

-- ---------------------------------------------------------------- command idempotency
create table public.command_requests (
  user_id uuid not null references auth.users (id) on delete cascade,
  idempotency_key uuid not null,
  command text not null,
  request_hash text not null,
  response jsonb not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '24 hours',
  primary key (user_id, idempotency_key)
);
create index command_requests_expires_at_idx on public.command_requests (expires_at);

-- ---------------------------------------------------------------- updated_at
create function public.set_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

create trigger profiles_set_updated_at before update on public.profiles
  for each row execute function public.set_updated_at();
create trigger privacy_preferences_set_updated_at before update on public.privacy_preferences
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------- profile on sign-up
create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_locale text := coalesce(new.raw_user_meta_data ->> 'locale', 'en');
begin
  if v_locale not in ('de', 'en') then v_locale := 'en'; end if;
  insert into public.profiles (id, locale) values (new.id, v_locale) on conflict (id) do nothing;
  insert into public.audit_logs (user_id, action, target_type, target_id)
    values (new.id, 'account.create', 'user', new.id::text);
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------- anonymise audit on deletion
-- The FK sets audit_logs.user_id to null; target_id may also hold the user's id, so clear it first.
create function public.handle_user_deleted() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.audit_logs set target_id = null
    where target_id = old.id::text or (user_id = old.id and target_type in ('user', 'profile'));
  return old;
end $$;

create trigger on_auth_user_deleted before delete on auth.users
  for each row execute function public.handle_user_deleted();

-- ---------------------------------------------------------------- RLS
alter table public.profiles enable row level security;
alter table public.privacy_preferences enable row level security;
alter table public.audit_logs enable row level security;
alter table public.command_requests enable row level security;

revoke all on public.profiles, public.privacy_preferences, public.audit_logs, public.command_requests
  from anon, authenticated;
grant select on public.profiles, public.privacy_preferences, public.audit_logs to authenticated;

create policy profiles_select_own on public.profiles
  for select to authenticated using (id = (select auth.uid()));
create policy privacy_preferences_select_own on public.privacy_preferences
  for select to authenticated using (user_id = (select auth.uid()));
create policy audit_logs_select_own on public.audit_logs
  for select to authenticated using (user_id = (select auth.uid()));
-- command_requests: no client access at all.

-- ---------------------------------------------------------------- commands
-- Called only by the API with the service role, after it authenticated the user.
-- p_user_id comes from the verified session, never from the request body.
create function public.app_update_profile(
  p_user_id uuid,
  p_idempotency_key uuid,
  p_request_hash text,
  p_patch jsonb
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_existing public.command_requests;
  v_profile public.profiles;
  v_response jsonb;
begin
  if p_user_id is null or p_idempotency_key is null or p_request_hash is null then
    raise exception 'missing argument' using errcode = '22004';
  end if;
  if p_patch is null or jsonb_typeof(p_patch) <> 'object'
     or exists (select 1 from jsonb_object_keys(p_patch) k where k not in ('display_name', 'locale', 'birth_year')) then
    raise exception 'invalid patch' using errcode = '22023';
  end if;

  -- Serialise concurrent requests with the same key.
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text || p_idempotency_key::text, 0));

  -- Enforce the 24 h retention of stored responses (docs/PRIVACY.md) without a
  -- scheduler: every command removes this user's expired rows plus a bounded
  -- batch of other expired rows. app_purge_expired_command_requests() remains
  -- for an optional pg_cron job (docs/DEPLOYMENT.md).
  delete from public.command_requests
    where user_id = p_user_id and expires_at <= now();
  delete from public.command_requests
    where ctid in (select ctid from public.command_requests where expires_at <= now() limit 100);

  select * into v_existing from public.command_requests
    where user_id = p_user_id and idempotency_key = p_idempotency_key and expires_at > now();
  if found then
    if v_existing.command <> 'profile.update' or v_existing.request_hash <> p_request_hash then
      raise exception 'idempotency key reused with a different request' using errcode = 'P0409';
    end if;
    return v_existing.response || jsonb_build_object('replayed', true);
  end if;

  update public.profiles set
    display_name = case when p_patch ? 'display_name' then p_patch ->> 'display_name' else display_name end,
    locale       = case when p_patch ? 'locale' then p_patch ->> 'locale' else locale end,
    birth_year   = case when p_patch ? 'birth_year' then (p_patch ->> 'birth_year')::integer else birth_year end
  where id = p_user_id
  returning * into v_profile;
  if not found then
    raise exception 'profile not found' using errcode = 'P0404';
  end if;

  insert into public.audit_logs (user_id, action, target_type, target_id, metadata)
    values (p_user_id, 'profile.update', 'profile', p_user_id::text,
            jsonb_build_object('fields', (select jsonb_agg(k order by k) from jsonb_object_keys(p_patch) k)));

  v_response := jsonb_build_object('profile', to_jsonb(v_profile), 'replayed', false);
  delete from public.command_requests
    where user_id = p_user_id and idempotency_key = p_idempotency_key;
  insert into public.command_requests (user_id, idempotency_key, command, request_hash, response)
    values (p_user_id, p_idempotency_key, 'profile.update', p_request_hash, v_response);
  return v_response;
end $$;

create function public.app_record_audit(
  p_user_id uuid, p_action text, p_target_type text, p_target_id text, p_metadata jsonb
) returns void
language sql security definer set search_path = '' as $$
  insert into public.audit_logs (user_id, action, target_type, target_id, metadata)
  values (p_user_id, p_action, p_target_type, p_target_id, coalesce(p_metadata, '{}'::jsonb));
$$;

create function public.app_purge_expired_command_requests() returns integer
language sql security definer set search_path = '' as $$
  with d as (delete from public.command_requests where expires_at <= now() returning 1)
  select count(*)::integer from d;
$$;

revoke all on function public.app_update_profile(uuid, uuid, text, jsonb) from public, anon, authenticated;
revoke all on function public.app_record_audit(uuid, text, text, text, jsonb) from public, anon, authenticated;
revoke all on function public.app_purge_expired_command_requests() from public, anon, authenticated;
revoke all on function public.handle_new_user() from public, anon, authenticated;
revoke all on function public.handle_user_deleted() from public, anon, authenticated;
revoke all on function public.set_updated_at() from public, anon, authenticated;
grant execute on function public.app_update_profile(uuid, uuid, text, jsonb) to service_role;
grant execute on function public.app_record_audit(uuid, text, text, text, jsonb) to service_role;
grant execute on function public.app_purge_expired_command_requests() to service_role;
