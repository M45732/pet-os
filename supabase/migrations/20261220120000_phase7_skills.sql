-- Phase 7: useful agent (plan 12, 23, 24.2; ADR 0019, ADR 0020).
-- Skill engine state, reminders, scheduled tasks, read-only integrations and
-- tool approvals. Clients only read their own rows; every write is a
-- service-role function below (ADR 0010). OAuth tokens are ciphertext only.

-- ---------------------------------------------------------------- widen phase 5 checks
alter table public.chat_messages drop constraint chat_messages_kind_check;
alter table public.chat_messages add constraint chat_messages_kind_check
  check (kind in ('chat', 'crisis', 'disclosure', 'proactive', 'notice', 'reminder', 'briefing'));
alter table public.agent_tasks drop constraint agent_tasks_type_check;
alter table public.agent_tasks add constraint agent_tasks_type_check
  check (type in ('chat.reply', 'proactive.checkin', 'memory.save', 'schedule.run', 'tool.execute'));
alter table public.agent_approvals drop constraint agent_approvals_action_check;
alter table public.agent_approvals add constraint agent_approvals_action_check
  check (action ~ '^[a-z_]+\.[a-z_]+$');

-- ---------------------------------------------------------------- helpers
create function public.is_time_zone(p_tz text) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_tz is not null and char_length(p_tz) between 1 and 64
         and exists (select 1 from pg_catalog.pg_timezone_names where name = p_tz);
$$;

-- ---------------------------------------------------------------- skills
-- No row = the manifest default (packages/core SKILLS.defaultInstalled, no
-- permissions granted). A row records the user's own choice.
create table public.installed_skills (
  user_id uuid not null references auth.users (id) on delete cascade,
  skill_id text not null check (skill_id ~ '^[a-z_]{2,40}$'),
  version text not null check (version ~ '^\d+\.\d+\.\d+$'),
  installed boolean not null default true,
  enabled boolean not null default true,
  permissions jsonb not null default '{}' check (jsonb_typeof(permissions) = 'object'),
  installed_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, skill_id)
);
create trigger installed_skills_set_updated_at before update on public.installed_skills
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------- reminders
create table public.reminders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  pet_id uuid not null references public.pets (id) on delete cascade,
  text text not null check (char_length(text) between 1 and 200),
  due_at timestamptz not null,
  recurrence text not null default 'none' check (recurrence in ('none', 'daily', 'weekly')),
  timezone text not null check (char_length(timezone) between 1 and 64),
  -- Requested local wall-clock time: recurring reminders return to it after a DST gap.
  local_time time not null,
  state text not null default 'scheduled' check (state in ('scheduled', 'delivered', 'cancelled')),
  source text not null check (source in ('user', 'agent')),
  task_id uuid references public.agent_tasks (id) on delete set null,
  delivered_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index reminders_due_idx on public.reminders (due_at) where state = 'scheduled';
create index reminders_user_idx on public.reminders (user_id, due_at);
create index reminders_pet_idx on public.reminders (pet_id);
create index reminders_task_idx on public.reminders (task_id);
create trigger reminders_set_updated_at before update on public.reminders
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------- scheduled tasks
create table public.schedules (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  pet_id uuid not null references public.pets (id) on delete cascade,
  kind text not null check (kind in ('daily_briefing')),
  local_time text not null check (local_time ~ '^([01]\d|2[0-3]):[0-5]\d$'),
  timezone text not null check (char_length(timezone) between 1 and 64),
  weekdays smallint[] not null check (cardinality(weekdays) between 1 and 7 and weekdays <@ '{1,2,3,4,5,6,7}'),
  enabled boolean not null default true,
  next_run_at timestamptz,
  last_run_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, kind)
);
create index schedules_due_idx on public.schedules (next_run_at) where enabled;
create index schedules_pet_idx on public.schedules (pet_id);
create trigger schedules_set_updated_at before update on public.schedules
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------- integrations (ADR 0020)
create table public.integrations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  provider text not null check (provider in ('google_calendar', 'microsoft_mail')),
  status text not null default 'active' check (status in ('active', 'error', 'revoked')),
  scopes text[] not null default '{}',
  account_hint text check (account_hint is null or char_length(account_hint) <= 80),
  error text check (error is null or char_length(error) <= 200),
  last_used_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, provider)
);
create trigger integrations_set_updated_at before update on public.integrations
  for each row execute function public.set_updated_at();

-- OAuth tokens as AES-256-GCM ciphertext (same envelope as provider_credentials).
-- No client grants at all.
create table public.integration_credentials (
  integration_id uuid primary key references public.integrations (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  key_id text not null check (key_id ~ '^[A-Za-z0-9_-]{1,32}$'),
  wrapped_key text not null,
  nonce text not null,
  ciphertext text not null,
  access_expires_at timestamptz,
  updated_at timestamptz not null default now()
);
create index integration_credentials_user_id_idx on public.integration_credentials (user_id);

-- OAuth authorisation in flight: state (hashed) + PKCE verifier, 10 minutes,
-- single use. No client grants.
create table public.oauth_states (
  state_hash text primary key check (state_hash ~ '^[A-Za-z0-9_-]{43}$'),
  user_id uuid not null references auth.users (id) on delete cascade,
  provider text not null check (provider in ('google_calendar', 'microsoft_mail')),
  code_verifier text not null check (char_length(code_verifier) between 43 and 128),
  return_to text not null default '/integrations' check (return_to ~ '^/[a-z0-9/_-]{0,60}$'),
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index oauth_states_user_idx on public.oauth_states (user_id);
create index oauth_states_expires_idx on public.oauth_states (expires_at);

-- ---------------------------------------------------------------- RLS
alter table public.installed_skills enable row level security;
alter table public.reminders enable row level security;
alter table public.schedules enable row level security;
alter table public.integrations enable row level security;
alter table public.integration_credentials enable row level security;
alter table public.oauth_states enable row level security;

revoke all on public.installed_skills, public.reminders, public.schedules, public.integrations,
  public.integration_credentials, public.oauth_states from anon, authenticated;
grant select on public.installed_skills, public.reminders, public.schedules, public.integrations to authenticated;

create policy installed_skills_select_own on public.installed_skills
  for select to authenticated using (user_id = (select auth.uid()));
create policy reminders_select_own on public.reminders
  for select to authenticated using (user_id = (select auth.uid()));
create policy schedules_select_own on public.schedules
  for select to authenticated using (user_id = (select auth.uid()));
create policy integrations_select_own on public.integrations
  for select to authenticated using (user_id = (select auth.uid()));
-- integration_credentials, oauth_states: no client access.

-- ---------------------------------------------------------------- command plumbing
create function public.command_store(
  p_user_id uuid, p_idempotency_key uuid, p_command text, p_request_hash text, p_response jsonb
) returns jsonb
language sql security definer set search_path = '' as $$
  insert into public.command_requests (user_id, idempotency_key, command, request_hash, response)
    values (p_user_id, p_idempotency_key, p_command, p_request_hash, p_response);
  select p_response;
$$;

create function public.first_pet(p_user_id uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select id from public.pets where user_id = p_user_id order by created_at limit 1;
$$;

-- ---------------------------------------------------------------- skill.update
-- p_skill: {"skill_id","version","default_installed"} from the manifest (the API
-- rejects unknown skills); p_patch: {"installed"?, "enabled"?, "permissions"?}.
create function public.app_skill_update(
  p_user_id uuid, p_idempotency_key uuid, p_request_hash text, p_skill jsonb, p_patch jsonb
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_replay jsonb;
  v public.installed_skills;
  v_installed boolean;
begin
  if p_user_id is null or p_idempotency_key is null or p_skill is null or p_patch is null
     or jsonb_typeof(p_patch) <> 'object'
     or exists (select 1 from jsonb_object_keys(p_patch) k where k not in ('installed', 'enabled', 'permissions'))
     or (p_patch ? 'permissions' and jsonb_typeof(p_patch -> 'permissions') <> 'object') then
    raise exception 'invalid argument' using errcode = '22023';
  end if;
  v_replay := public.device_command_replay(p_user_id, p_idempotency_key, p_request_hash, 'skill.update');
  if v_replay is not null then return v_replay; end if;

  insert into public.installed_skills (user_id, skill_id, version, installed, enabled)
    values (p_user_id, p_skill ->> 'skill_id', p_skill ->> 'version',
            coalesce((p_skill ->> 'default_installed')::boolean, false), true)
    on conflict (user_id, skill_id) do nothing;
  select * into v from public.installed_skills
    where user_id = p_user_id and skill_id = p_skill ->> 'skill_id' for update;
  v_installed := coalesce((p_patch ->> 'installed')::boolean, v.installed);

  update public.installed_skills set
      version = p_skill ->> 'version',
      installed = v_installed,
      installed_at = case when v_installed and not v.installed then now() else installed_at end,
      enabled = case when not v_installed then false
                     when p_patch ? 'enabled' then (p_patch ->> 'enabled')::boolean
                     when v_installed and not v.installed then true
                     else enabled end,
      -- Uninstalling revokes every permission; reinstalling starts from none.
      permissions = case when not v_installed then '{}'::jsonb
                         else permissions || coalesce(p_patch -> 'permissions', '{}') end
    where user_id = p_user_id and skill_id = v.skill_id
    returning * into v;

  insert into public.audit_logs (user_id, action, target_type, target_id, metadata)
    values (p_user_id, 'skill.update', 'skill', v.skill_id,
            jsonb_build_object('installed', v.installed, 'enabled', v.enabled, 'permissions', v.permissions));
  return public.command_store(p_user_id, p_idempotency_key, 'skill.update', p_request_hash,
    jsonb_build_object('skill', to_jsonb(v) - 'user_id', 'replayed', false));
end $$;

-- ---------------------------------------------------------------- reminders
create function public.reminder_insert(
  p_user_id uuid, p_pet_id uuid, p_text text, p_due_at timestamptz, p_recurrence text,
  p_timezone text, p_source text, p_task_id uuid
) returns public.reminders
language plpgsql security definer set search_path = '' as $$
declare
  v public.reminders;
begin
  if p_pet_id is null or not exists (select 1 from public.pets where id = p_pet_id and user_id = p_user_id) then
    raise exception 'pet not found' using errcode = 'P0404';
  end if;
  if not public.is_time_zone(p_timezone) then
    raise exception 'invalid time zone' using errcode = '22023';
  end if;
  if p_text is null or char_length(btrim(p_text)) = 0 or p_text ~ '[[:cntrl:]]' then
    raise exception 'invalid text' using errcode = '22023';
  end if;
  if p_due_at is null or p_due_at < now() - interval '1 minute' or p_due_at > now() + interval '366 days' then
    raise exception 'due time out of range' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('reminders:' || p_user_id::text, 0));
  if (select count(*) from public.reminders where user_id = p_user_id and state = 'scheduled') >= 50 then
    raise exception 'too many reminders' using errcode = 'P0429';
  end if;
  insert into public.reminders (user_id, pet_id, text, due_at, recurrence, timezone, local_time, source, task_id)
    values (p_user_id, p_pet_id, btrim(p_text), p_due_at, coalesce(p_recurrence, 'none'), p_timezone,
            (p_due_at at time zone p_timezone)::time, p_source, p_task_id)
    returning * into v;
  insert into public.audit_logs (user_id, action, target_type, target_id, metadata)
    values (p_user_id, 'reminder.create', 'reminder', v.id::text,
            jsonb_build_object('source', p_source, 'recurrence', v.recurrence));
  return v;
end $$;

-- p_reminder: {"text","due_at","recurrence","timezone"}
create function public.app_reminder_create(
  p_user_id uuid, p_idempotency_key uuid, p_request_hash text, p_reminder jsonb
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_replay jsonb;
  v public.reminders;
begin
  if p_user_id is null or p_idempotency_key is null or p_reminder is null then
    raise exception 'missing argument' using errcode = '22004';
  end if;
  v_replay := public.device_command_replay(p_user_id, p_idempotency_key, p_request_hash, 'reminder.create');
  if v_replay is not null then return v_replay; end if;
  v := public.reminder_insert(p_user_id, public.first_pet(p_user_id), p_reminder ->> 'text',
                              (p_reminder ->> 'due_at')::timestamptz, p_reminder ->> 'recurrence',
                              p_reminder ->> 'timezone', 'user', null);
  return public.command_store(p_user_id, p_idempotency_key, 'reminder.create', p_request_hash,
    jsonb_build_object('reminder', to_jsonb(v) - 'user_id', 'replayed', false));
end $$;

create function public.app_reminder_cancel(p_user_id uuid, p_reminder_id uuid, p_actor text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v public.reminders;
begin
  update public.reminders set state = 'cancelled'
    where id = p_reminder_id and user_id = p_user_id and state = 'scheduled'
    returning * into v;
  if not found then
    if exists (select 1 from public.reminders where id = p_reminder_id and user_id = p_user_id) then
      raise exception 'reminder no longer scheduled' using errcode = 'P0410';
    end if;
    raise exception 'reminder not found' using errcode = 'P0404';
  end if;
  insert into public.audit_logs (user_id, action, target_type, target_id, metadata)
    values (p_user_id, 'reminder.cancel', 'reminder', v.id::text,
            jsonb_build_object('actor', coalesce(p_actor, 'user')));
  return jsonb_build_object('reminder', to_jsonb(v) - 'user_id');
end $$;

-- Delivers due reminders as pet messages (no AI involved, works when the agent
-- is switched off). Recurring reminders move to their next local occurrence.
create function public.app_deliver_due_reminders(p_limit integer) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  r public.reminders;
  v_msg uuid;
  v_next timestamptz;
  v_day date;
  v_count integer := 0;
begin
  for r in select * from public.reminders where state = 'scheduled' and due_at <= now()
             order by due_at limit greatest(1, least(coalesce(p_limit, 100), 500))
             for update skip locked loop
    insert into public.chat_messages (user_id, pet_id, role, kind, content, ai_generated)
      values (r.user_id, r.pet_id, 'pet', 'reminder', r.text, false)
      returning id into v_msg;
    perform public.chat_event(r.user_id, r.pet_id, v_msg);
    if r.recurrence = 'none' then
      update public.reminders set state = 'delivered', delivered_at = now() where id = r.id;
    else
      v_day := (r.due_at at time zone r.timezone)::date;
      -- The requested local time on the next day/week, skipping missed ones. Always from
      -- local_time, so a time moved by a DST gap (02:30 -> 03:30) does not stick.
      loop
        v_day := v_day + case r.recurrence when 'daily' then 1 else 7 end;
        v_next := (v_day + r.local_time) at time zone r.timezone;
        exit when v_next > now();
      end loop;
      update public.reminders set due_at = v_next, delivered_at = now() where id = r.id;
    end if;
    v_count := v_count + 1;
  end loop;
  return v_count;
end $$;

-- ---------------------------------------------------------------- schedules
-- Next run strictly after p_after at p_local_time in p_tz on one of p_weekdays (ISO).
create function public.schedule_next_run(
  p_local_time text, p_tz text, p_weekdays smallint[], p_after timestamptz
) returns timestamptz
language plpgsql stable security definer set search_path = '' as $$
declare
  v_day date := (p_after at time zone p_tz)::date;
  v_at timestamptz;
begin
  for i in 0..8 loop
    v_at := ((v_day + i) + p_local_time::time) at time zone p_tz;
    if v_at > p_after and extract(isodow from (v_day + i))::smallint = any (p_weekdays) then
      return v_at;
    end if;
  end loop;
  return null;
end $$;

-- p_schedule: {"kind","local_time","timezone","weekdays":[..],"enabled"}
create function public.app_schedule_upsert(
  p_user_id uuid, p_idempotency_key uuid, p_request_hash text, p_schedule jsonb
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_replay jsonb;
  v public.schedules;
  v_pet uuid;
  v_days smallint[];
  v_enabled boolean;
begin
  if p_user_id is null or p_idempotency_key is null or p_schedule is null
     or jsonb_typeof(p_schedule -> 'weekdays') <> 'array' then
    raise exception 'invalid argument' using errcode = '22023';
  end if;
  v_replay := public.device_command_replay(p_user_id, p_idempotency_key, p_request_hash, 'schedule.upsert');
  if v_replay is not null then return v_replay; end if;
  if not public.is_time_zone(p_schedule ->> 'timezone') then
    raise exception 'invalid time zone' using errcode = '22023';
  end if;
  v_pet := public.first_pet(p_user_id);
  if v_pet is null then raise exception 'pet not found' using errcode = 'P0404'; end if;
  select array_agg(distinct d::smallint order by d::smallint) into v_days
    from jsonb_array_elements_text(p_schedule -> 'weekdays') d;
  v_enabled := coalesce((p_schedule ->> 'enabled')::boolean, true);

  insert into public.schedules (user_id, pet_id, kind, local_time, timezone, weekdays, enabled, next_run_at)
    values (p_user_id, v_pet, p_schedule ->> 'kind', p_schedule ->> 'local_time', p_schedule ->> 'timezone',
            v_days, v_enabled,
            case when v_enabled then public.schedule_next_run(p_schedule ->> 'local_time',
                                       p_schedule ->> 'timezone', v_days, now()) end)
    on conflict (user_id, kind) do update set
      local_time = excluded.local_time, timezone = excluded.timezone, weekdays = excluded.weekdays,
      enabled = excluded.enabled, next_run_at = excluded.next_run_at
    returning * into v;
  -- Disabling stops briefings that were already queued or running for this schedule.
  if not v.enabled then
    update public.agent_tasks set state = 'cancelled', error = 'schedule disabled', lease_owner = null,
        lease_expires_at = case when state = 'running' then lease_expires_at end
      where user_id = p_user_id and type = 'schedule.run' and state in ('pending', 'running')
        and payload ->> 'scheduleId' = v.id::text;
  end if;
  insert into public.audit_logs (user_id, action, target_type, target_id, metadata)
    values (p_user_id, 'schedule.upsert', 'schedule', v.id::text,
            jsonb_build_object('kind', v.kind, 'enabled', v.enabled));
  return public.command_store(p_user_id, p_idempotency_key, 'schedule.upsert', p_request_hash,
    jsonb_build_object('schedule', to_jsonb(v) - 'user_id', 'replayed', false));
end $$;

-- Enqueues schedule.run tasks for due schedules and advances them. Autonomous
-- kill switches (user or system) skip the run but still advance the schedule.
create function public.app_fire_due_schedules(p_limit integer) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  s public.schedules;
  v_settings public.ai_settings;
  v_count integer := 0;
begin
  for s in select * from public.schedules where enabled and next_run_at <= now()
             order by next_run_at limit greatest(1, least(coalesce(p_limit, 100), 500))
             for update skip locked loop
    v_settings := public.ai_settings_row(s.user_id);
    if not (v_settings.kill_agent or v_settings.kill_autonomous
            or public.system_kill('agent') or public.system_kill('autonomous')) then
      insert into public.agent_tasks (user_id, pet_id, type, payload, dedupe_key, max_attempts)
        values (s.user_id, s.pet_id, 'schedule.run',
                jsonb_build_object('scheduleId', s.id, 'kind', s.kind, 'timezone', s.timezone,
                                   'scheduledFor', s.next_run_at),
                'schedule:' || s.id::text || ':' || extract(epoch from s.next_run_at)::bigint, 2)
        on conflict (user_id, dedupe_key) where dedupe_key is not null do nothing;
      v_count := v_count + 1;
    end if;
    update public.schedules set last_run_at = s.next_run_at,
           next_run_at = public.schedule_next_run(s.local_time, s.timezone, s.weekdays, greatest(now(), s.next_run_at))
      where id = s.id;
  end loop;
  return v_count;
end $$;

-- ---------------------------------------------------------------- integrations
create function public.app_oauth_state_create(
  p_user_id uuid, p_provider text, p_state_hash text, p_code_verifier text, p_return_to text
) returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.oauth_states where expires_at <= now();
  if (select count(*) from public.oauth_states where user_id = p_user_id) >= 5 then
    raise exception 'too many pending authorisations' using errcode = 'P0429';
  end if;
  insert into public.oauth_states (state_hash, user_id, provider, code_verifier, return_to, expires_at)
    values (p_state_hash, p_user_id, p_provider, p_code_verifier, coalesce(p_return_to, '/integrations'),
            now() + interval '10 minutes');
end $$;

-- Single use: the row is deleted whether or not it is still valid; an invalid,
-- foreign or expired state returns null (no exception, so the delete persists).
create function public.app_oauth_state_take(p_user_id uuid, p_state_hash text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v public.oauth_states;
begin
  delete from public.oauth_states where state_hash = p_state_hash returning * into v;
  if not found or v.user_id <> p_user_id or v.expires_at <= now() then
    return null;
  end if;
  return jsonb_build_object('provider', v.provider, 'code_verifier', v.code_verifier, 'return_to', v.return_to);
end $$;

-- p_integration: {"provider","scopes":[..],"account_hint"}; p_credential: envelope + "access_expires_at"
create function public.app_integration_save(p_user_id uuid, p_integration jsonb, p_credential jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v public.integrations;
begin
  if p_user_id is null or p_integration is null or p_credential is null then
    raise exception 'missing argument' using errcode = '22004';
  end if;
  insert into public.integrations (user_id, provider, status, scopes, account_hint, error)
    values (p_user_id, p_integration ->> 'provider', 'active',
            array(select jsonb_array_elements_text(coalesce(p_integration -> 'scopes', '[]'))),
            p_integration ->> 'account_hint', null)
    on conflict (user_id, provider) do update set status = 'active', scopes = excluded.scopes,
      account_hint = excluded.account_hint, error = null
    returning * into v;
  insert into public.integration_credentials (integration_id, user_id, key_id, wrapped_key, nonce, ciphertext,
                                              access_expires_at)
    values (v.id, p_user_id, p_credential ->> 'key_id', p_credential ->> 'wrapped_key', p_credential ->> 'nonce',
            p_credential ->> 'ciphertext', (p_credential ->> 'access_expires_at')::timestamptz)
    on conflict (integration_id) do update set key_id = excluded.key_id, wrapped_key = excluded.wrapped_key,
      nonce = excluded.nonce, ciphertext = excluded.ciphertext, access_expires_at = excluded.access_expires_at,
      updated_at = now();
  insert into public.audit_logs (user_id, action, target_type, target_id, metadata)
    values (p_user_id, 'integration.connect', 'integration', v.id::text,
            jsonb_build_object('provider', v.provider, 'scopes', to_jsonb(v.scopes)));
  return jsonb_build_object('integration', to_jsonb(v) - 'user_id');
end $$;

-- Deletes the tokens; the metadata row stays as 'revoked' for the activity history.
create function public.app_integration_remove(p_user_id uuid, p_provider text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v public.integrations;
begin
  update public.integrations set status = 'revoked', error = null
    where user_id = p_user_id and provider = p_provider and status <> 'revoked'
    returning * into v;
  if not found then raise exception 'integration not found' using errcode = 'P0404'; end if;
  delete from public.integration_credentials where integration_id = v.id;
  insert into public.audit_logs (user_id, action, target_type, target_id, metadata)
    values (p_user_id, 'integration.disconnect', 'integration', v.id::text, jsonb_build_object('provider', v.provider));
  return jsonb_build_object('integration', to_jsonb(v) - 'user_id');
end $$;

-- For the worker / API only: sealed tokens of an active integration (or null).
create function public.app_integration_credential(p_user_id uuid, p_provider text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('integration_id', i.id, 'scopes', to_jsonb(i.scopes), 'key_id', c.key_id,
                            'wrapped_key', c.wrapped_key, 'nonce', c.nonce, 'ciphertext', c.ciphertext,
                            'access_expires_at', c.access_expires_at)
    from public.integrations i join public.integration_credentials c on c.integration_id = i.id
    where i.user_id = p_user_id and i.provider = p_provider and i.status = 'active';
$$;

-- After a token refresh (p_credential not null), a use (both null) or a failure (p_error).
-- 'revoked' = the provider rejected the grant: tokens are deleted.
create function public.app_integration_touch(
  p_integration_id uuid, p_credential jsonb, p_error text, p_revoked boolean
) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_credential is not null then
    update public.integration_credentials set key_id = p_credential ->> 'key_id',
           wrapped_key = p_credential ->> 'wrapped_key', nonce = p_credential ->> 'nonce',
           ciphertext = p_credential ->> 'ciphertext',
           access_expires_at = (p_credential ->> 'access_expires_at')::timestamptz, updated_at = now()
      where integration_id = p_integration_id;
  end if;
  if coalesce(p_revoked, false) then
    delete from public.integration_credentials where integration_id = p_integration_id;
    update public.integrations set status = 'error', error = left(coalesce(p_error, 'access revoked'), 200)
      where id = p_integration_id;
  elsif p_error is not null then
    update public.integrations set error = left(p_error, 200) where id = p_integration_id;
  else
    update public.integrations set last_used_at = now(), error = null, status = 'active'
      where id = p_integration_id and status <> 'revoked';
  end if;
end $$;

-- ---------------------------------------------------------------- tools from the worker
-- Skill state, integrations and upcoming reminders for one leased task.
create function public.app_skill_context(p_task_id uuid, p_worker text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_task public.agent_tasks;
begin
  select * into v_task from public.agent_tasks where id = p_task_id;
  if not found then raise exception 'task not found' using errcode = 'P0404'; end if;
  if v_task.state <> 'running' or v_task.lease_owner is distinct from p_worker then
    raise exception 'lease lost' using errcode = 'P0410';
  end if;
  return jsonb_build_object(
    -- Autonomous work (daily briefings) stops with the system-wide switch too.
    'autonomous_killed', public.system_kill('autonomous'),
    'skills', coalesce((select jsonb_agg(to_jsonb(s) - 'user_id') from public.installed_skills s
                        where s.user_id = v_task.user_id), '[]'),
    'integrations', coalesce((select jsonb_agg(i.provider) from public.integrations i
                              where i.user_id = v_task.user_id and i.status = 'active'
                                and exists (select 1 from public.integration_credentials c
                                            where c.integration_id = i.id)), '[]'),
    'reminders', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'text', r.text, 'due_at', r.due_at,
                                                               'recurrence', r.recurrence, 'timezone', r.timezone)
                                            order by r.due_at)
                           from (select * from public.reminders r where r.user_id = v_task.user_id
                                   and r.state = 'scheduled' order by r.due_at limit 20) r), '[]')
  );
end $$;

-- A tool write executed by the worker inside a leased task (reminder.create / reminder.cancel).
-- Replay-safe: the call is stored as a command keyed by task, action and arguments, so a
-- task that runs again after a worker crash gets the first result instead of a second write.
create function public.app_tool_reminder(p_task_id uuid, p_worker text, p_action text, p_args jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_task public.agent_tasks;
  v public.reminders;
  v_key uuid;
  v_command text;
  v_replay jsonb;
begin
  v_task := public.leased_task(p_task_id, p_worker);
  if p_action not in ('create', 'cancel') then
    raise exception 'unknown action' using errcode = '22023';
  end if;
  v_command := 'tool.reminder.' || p_action;
  -- jsonb text is canonical (sorted keys), so equal arguments give the same key.
  v_key := md5(v_task.id::text || ':' || v_command || ':' || coalesce(p_args, '{}'::jsonb)::text)::uuid;
  v_replay := public.device_command_replay(v_task.user_id, v_key, v_key::text, v_command);
  if v_replay is not null then return v_replay; end if;
  if p_action = 'create' then
    v := public.reminder_insert(v_task.user_id, v_task.pet_id, p_args ->> 'text', (p_args ->> 'due_at')::timestamptz,
                                p_args ->> 'recurrence', p_args ->> 'timezone', 'agent', v_task.id);
    return public.command_store(v_task.user_id, v_key, v_command, v_key::text,
      jsonb_build_object('reminder', to_jsonb(v) - 'user_id'));
  end if;
  return public.command_store(v_task.user_id, v_key, v_command, v_key::text,
    public.app_reminder_cancel(v_task.user_id, (p_args ->> 'reminder_id')::uuid, 'agent'));
end $$;

-- A tool call that needs the user's confirmation becomes a tool.execute task
-- waiting for approval (approved: the worker runs exactly this call, no model).
create function public.app_request_tool_approval(
  p_task_id uuid, p_worker text, p_tool text, p_args jsonb, p_summary text
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_task public.agent_tasks;
  v_child uuid;
begin
  v_task := public.leased_task(p_task_id, p_worker);
  if p_tool !~ '^[a-z_]+\.[a-z_]+$' then raise exception 'invalid tool' using errcode = '22023'; end if;
  -- A task that runs again after a worker crash asks only once for the same call.
  perform pg_advisory_xact_lock(hashtextextended('approvals:' || v_task.id::text, 0));
  select t.id into v_child from public.agent_tasks t
    where t.user_id = v_task.user_id and t.type = 'tool.execute'
      and t.payload ->> 'parentTaskId' = v_task.id::text
      and t.payload ->> 'tool' = p_tool and t.payload -> 'args' = coalesce(p_args, '{}'::jsonb)
    limit 1;
  if found then return v_child; end if;
  if (select count(*) from public.agent_approvals where user_id = v_task.user_id and state = 'pending') >= 20 then
    raise exception 'too many pending approvals' using errcode = 'P0429';
  end if;
  insert into public.agent_tasks (user_id, pet_id, type, state, payload, max_attempts)
    values (v_task.user_id, v_task.pet_id, 'tool.execute', 'waiting_for_approval',
            jsonb_build_object('tool', p_tool, 'args', coalesce(p_args, '{}'), 'parentTaskId', v_task.id), 1)
    returning id into v_child;
  insert into public.agent_approvals (task_id, user_id, pet_id, action, summary, expires_at)
    values (v_child, v_task.user_id, v_task.pet_id, p_tool, left(p_summary, 500), now() + interval '24 hours');
  insert into public.audit_logs (user_id, action, target_type, target_id, metadata)
    values (v_task.user_id, 'tool.approval_requested', 'agent_task', v_child::text, jsonb_build_object('tool', p_tool));
  return v_child;
end $$;

-- Audit entry for a tool call made by the worker (name, decision, outcome; never arguments or results).
create function public.app_tool_audit(p_task_id uuid, p_worker text, p_tool text, p_metadata jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_task public.agent_tasks;
begin
  v_task := public.leased_task(p_task_id, p_worker);
  insert into public.audit_logs (user_id, action, target_type, target_id, metadata)
    values (v_task.user_id, 'tool.call', 'agent_task', v_task.id::text,
            jsonb_build_object('tool', p_tool) || coalesce(p_metadata, '{}'));
end $$;

-- ---------------------------------------------------------------- app_complete_task: reply flags
-- p_reply may now carry "ai_generated": false (template briefings, tool notices).
create or replace function public.app_complete_task(
  p_task_id uuid, p_worker text, p_result jsonb, p_reply jsonb, p_memories jsonb,
  p_memory_proposals jsonb, p_run jsonb
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_task public.agent_tasks;
  v_reply public.chat_messages;
  v_mem jsonb;
  v_child uuid;
  v_full boolean := false;
begin
  v_task := public.leased_task(p_task_id, p_worker);
  perform public.insert_agent_run(v_task.user_id, v_task, p_run);

  if p_reply is not null then
    insert into public.chat_messages (user_id, pet_id, role, kind, content, ai_generated, task_id)
      values (v_task.user_id, v_task.pet_id, 'pet', p_reply ->> 'kind', p_reply ->> 'content',
              coalesce((p_reply ->> 'ai_generated')::boolean, true), v_task.id)
      returning * into v_reply;
    perform public.chat_event(v_task.user_id, v_task.pet_id, v_reply.id);
  end if;

  for v_mem in select * from jsonb_array_elements(coalesce(p_memories, '[]')) loop
    -- Same capacity as user-created memories (app_memory_create): a full collection
    -- keeps the reply but does not store the memory, and says so in the result.
    -- Same per-user lock as app_memory_create: concurrent inserts cannot pass the cap.
    perform pg_advisory_xact_lock(hashtextextended('memories:' || v_task.user_id::text, 0));
    if (select count(*) from public.pet_memories where user_id = v_task.user_id) >= 2000 then
      v_full := true;
      continue;
    end if;
    insert into public.pet_memories (id, user_id, pet_id, kind, content, source, relevance, trust,
                                     sensitivity, origin_task_id, expires_at)
      values ((v_mem ->> 'id')::uuid, v_task.user_id, v_task.pet_id, v_mem ->> 'kind', v_mem ->> 'content',
              v_mem ->> 'source', (v_mem ->> 'relevance')::smallint, (v_mem ->> 'trust')::smallint,
              v_mem ->> 'sensitivity', v_task.id, (v_mem ->> 'expires_at')::timestamptz);
    insert into public.memory_history (memory_id, user_id, action, actor)
      values ((v_mem ->> 'id')::uuid, v_task.user_id, 'created', v_mem ->> 'source');
  end loop;

  for v_mem in select * from jsonb_array_elements(coalesce(p_memory_proposals, '[]')) loop
    insert into public.agent_tasks (user_id, pet_id, type, state, payload)
      values (v_task.user_id, v_task.pet_id, 'memory.save', 'waiting_for_approval',
              jsonb_build_object('kind', v_mem ->> 'kind', 'content', v_mem ->> 'content', 'parentTaskId', v_task.id))
      returning id into v_child;
    insert into public.agent_approvals (task_id, user_id, pet_id, action, summary, expires_at)
      values (v_child, v_task.user_id, v_task.pet_id, 'memory.save', left(v_mem ->> 'content', 500),
              now() + interval '7 days');
  end loop;

  update public.agent_tasks set state = 'completed',
         result = case when v_full then coalesce(p_result, '{}') || '{"skipped":"memory_full"}' else p_result end,
         error = null,
         lease_owner = null, lease_expires_at = null
    where id = v_task.id;
  return jsonb_build_object('completed', true, 'replyId', v_reply.id);
end $$;

-- ---------------------------------------------------------------- grants
-- ---------------------------------------------------------------- system kill switch: briefings
-- Daily briefings (schedule.run) are autonomous work too: the system-wide
-- `autonomous` switch cancels queued and running ones like proactive check-ins.
create or replace function public.app_set_system_kill_switch(p_scope text, p_enabled boolean, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.system_kill_switches (scope, enabled, reason, updated_at)
    values (p_scope, p_enabled, p_reason, now())
    on conflict (scope) do update set enabled = excluded.enabled, reason = excluded.reason, updated_at = now();
  insert into public.audit_logs (action, target_type, target_id, metadata)
    values ('system.kill_switch', 'system', p_scope, jsonb_build_object('enabled', p_enabled));
  -- Switching on stops work that was already claimed: the lease is gone, so the
  -- worker cannot complete the task or publish a reply afterwards.
  if p_enabled and p_scope = 'agent' then
    update public.agent_tasks set state = 'cancelled', error = 'kill switch', lease_owner = null,
        lease_expires_at = case when state = 'running' then lease_expires_at end
      where state in ('pending', 'running', 'waiting_for_approval');
    update public.agent_approvals set state = 'rejected', decided_at = now() where state = 'pending';
  elsif p_enabled and p_scope = 'autonomous' then
    update public.agent_tasks set state = 'cancelled', error = 'kill switch', lease_owner = null,
        lease_expires_at = case when state = 'running' then lease_expires_at end
      where type in ('proactive.checkin', 'schedule.run') and state in ('pending', 'running');
  end if;
end $$;

-- The user's own `kill_autonomous` stops queued and running briefings as well
-- (app_update_ai_settings cancels only proactive check-ins).
create function public.ai_settings_cancel_briefings() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.agent_tasks set state = 'cancelled', error = 'kill switch', lease_owner = null,
      lease_expires_at = case when state = 'running' then lease_expires_at end
    where user_id = new.user_id and type = 'schedule.run' and state in ('pending', 'running');
  return null;
end $$;
create trigger ai_settings_cancel_briefings
  after insert or update of kill_autonomous on public.ai_settings
  for each row when (new.kill_autonomous)
  execute function public.ai_settings_cancel_briefings();
revoke all on function public.ai_settings_cancel_briefings() from public, anon, authenticated;

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.is_time_zone(text)',
    'public.command_store(uuid, uuid, text, text, jsonb)',
    'public.first_pet(uuid)',
    'public.reminder_insert(uuid, uuid, text, timestamptz, text, text, text, uuid)',
    'public.schedule_next_run(text, text, smallint[], timestamptz)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  foreach f in array array[
    'public.app_skill_update(uuid, uuid, text, jsonb, jsonb)',
    'public.app_reminder_create(uuid, uuid, text, jsonb)',
    'public.app_reminder_cancel(uuid, uuid, text)',
    'public.app_deliver_due_reminders(integer)',
    'public.app_schedule_upsert(uuid, uuid, text, jsonb)',
    'public.app_fire_due_schedules(integer)',
    'public.app_oauth_state_create(uuid, text, text, text, text)',
    'public.app_oauth_state_take(uuid, text)',
    'public.app_integration_save(uuid, jsonb, jsonb)',
    'public.app_integration_remove(uuid, text)',
    'public.app_integration_credential(uuid, text)',
    'public.app_integration_touch(uuid, jsonb, text, boolean)',
    'public.app_skill_context(uuid, text)',
    'public.app_tool_reminder(uuid, text, text, jsonb)',
    'public.app_request_tool_approval(uuid, text, text, jsonb, text)',
    'public.app_tool_audit(uuid, text, text, jsonb)',
    'public.app_complete_task(uuid, text, jsonb, jsonb, jsonb, jsonb, jsonb)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
