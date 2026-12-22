-- Phase 10: social ecosystem (ADR 0024) and physical pet bodies (ADR 0025).
-- Social features are opt-in: a social_profiles row exists only while the user has
-- turned them on. Friends see a pet card only (name, species, stage, form, look,
-- level). Memories, chat, personality and agent context never cross between users
-- (plan section 21). Pets greet each other with preset greetings, no free text.
-- Writes go through app_social_command (service role); clients only read own rows.

-- ---------------------------------------------------------------- social profile
create table public.social_profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  friend_code text not null unique check (friend_code ~ '^[A-HJ-NP-Z2-9]{8}$'),
  created_at timestamptz not null default now(),
  code_rotated_at timestamptz not null default now()
);

-- Moderation state; kept when the user turns social features off and on again.
create table public.social_restrictions (
  user_id uuid primary key references auth.users (id) on delete cascade,
  name_hidden boolean not null default false,
  suspended_until timestamptz,
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------- friendships
-- One row per pair, user_a < user_b. Pending until the other person accepts.
create table public.friendships (
  user_a uuid not null references auth.users (id) on delete cascade,
  user_b uuid not null references auth.users (id) on delete cascade,
  requested_by uuid not null,
  status text not null check (status in ('pending', 'accepted')),
  created_at timestamptz not null default now(),
  accepted_at timestamptz,
  primary key (user_a, user_b),
  check (user_a < user_b),
  check (requested_by = user_a or requested_by = user_b),
  check ((status = 'accepted') = (accepted_at is not null))
);
create index friendships_user_b_idx on public.friendships (user_b);
create index friendships_requested_by_created_idx on public.friendships (requested_by, created_at);

create table public.user_blocks (
  user_id uuid not null references auth.users (id) on delete cascade,
  blocked_user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, blocked_user_id),
  check (user_id <> blocked_user_id)
);
create index user_blocks_blocked_idx on public.user_blocks (blocked_user_id);

-- ---------------------------------------------------------------- visits
-- A visit (or play date) of the visitor's pet at the host's home, with a preset
-- greeting and maybe a gift. Kept 90 days (docs/PRIVACY.md).
create table public.pet_visits (
  id uuid primary key default gen_random_uuid(),
  visitor_id uuid not null references auth.users (id) on delete cascade,
  host_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('visit', 'play')),
  greeting text not null check (greeting in ('wave', 'hug', 'dance', 'snack', 'song')),
  gift_item_id text references public.item_definitions (id),
  xp integer not null default 0 check (xp between 0 and 50),
  created_at timestamptz not null default now(),
  seen_at timestamptz,
  check (visitor_id <> host_id)
);
create index pet_visits_host_idx on public.pet_visits (host_id, created_at desc);
create index pet_visits_visitor_idx on public.pet_visits (visitor_id, created_at desc);

-- Friend-request attempts (found or not), for the daily cap against code guessing.
-- Kept 2 days; they outlive withdrawn requests and leaving social.
create table public.social_request_attempts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
create index social_request_attempts_user_idx on public.social_request_attempts (user_id, created_at desc);

-- Play-date XP names the friend, so the once-per-pair-and-day reward survives leaving
-- social (visits are deleted then). Cleared after the day (app_purge_social).
alter table public.pet_experience
  add column partner_id uuid references auth.users (id) on delete set null;
create index pet_experience_partner_idx on public.pet_experience (user_id, partner_id, created_at desc)
  where partner_id is not null;

-- ---------------------------------------------------------------- moderation
create table public.moderation_reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references auth.users (id) on delete cascade,
  reported_user_id uuid references auth.users (id) on delete set null,
  reason text not null check (reason in ('inappropriate_name', 'harassment', 'spam', 'other')),
  note text check (note is null or char_length(note) <= 500),
  -- What the reporter saw (pet name and species at report time), for the reviewer.
  snapshot jsonb not null default '{}'::jsonb check (jsonb_typeof(snapshot) = 'object'),
  -- Reporter and reported were friends (accepted) at report time; only these count
  -- toward hiding a name automatically (strangers with a pending request do not).
  from_friend boolean not null default false,
  status text not null default 'open' check (status in ('open', 'dismissed', 'actioned')),
  action text check (action is null or action in ('hide_name', 'suspend', 'clear')),
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  check ((status = 'open') = (resolved_at is null))
);
create index moderation_reports_open_idx on public.moderation_reports (created_at) where status = 'open';
create index moderation_reports_reported_idx on public.moderation_reports (reported_user_id);
create index moderation_reports_reporter_idx on public.moderation_reports (reporter_id, created_at);

-- Gifts land in the friend's inventory.
alter table public.inventory_items drop constraint inventory_items_source_check;
alter table public.inventory_items add constraint inventory_items_source_check
  check (source in ('starter', 'achievement', 'adventure', 'gift'));

-- Operator switch to pause every social write (reads keep working).
alter table public.system_kill_switches drop constraint system_kill_switches_scope_check;
alter table public.system_kill_switches add constraint system_kill_switches_scope_check
  check (scope in ('agent', 'autonomous', 'sensors', 'runner', 'social'));

-- ---------------------------------------------------------------- RLS
alter table public.social_profiles enable row level security;
alter table public.social_restrictions enable row level security;
alter table public.friendships enable row level security;
alter table public.user_blocks enable row level security;
alter table public.pet_visits enable row level security;
alter table public.moderation_reports enable row level security;
alter table public.social_request_attempts enable row level security;

revoke all on public.social_profiles, public.social_restrictions, public.friendships,
  public.user_blocks, public.pet_visits, public.moderation_reports, public.social_request_attempts
  from anon, authenticated;
grant select on public.social_profiles, public.social_restrictions, public.friendships,
  public.user_blocks, public.social_request_attempts to authenticated;
-- When the host read a visit is the host's activity: visitors never see it. Clients get
-- every other column and read seen_at through pet_visits_visible (host side only).
grant select (id, visitor_id, host_id, kind, greeting, gift_item_id, xp, created_at)
  on public.pet_visits to authenticated;
-- The reviewer's snapshot and the reported person's id stay with the operator.
grant select (id, reporter_id, reason, note, status, created_at, resolved_at)
  on public.moderation_reports to authenticated;

create policy social_profiles_select_own on public.social_profiles
  for select to authenticated using (user_id = (select auth.uid()));
create policy social_restrictions_select_own on public.social_restrictions
  for select to authenticated using (user_id = (select auth.uid()));
create policy friendships_select_own on public.friendships
  for select to authenticated using ((select auth.uid()) in (user_a, user_b));
create policy user_blocks_select_own on public.user_blocks
  for select to authenticated using (user_id = (select auth.uid()));
create policy pet_visits_select_own on public.pet_visits
  for select to authenticated using ((select auth.uid()) in (visitor_id, host_id));
create policy moderation_reports_select_own on public.moderation_reports
  for select to authenticated using (reporter_id = (select auth.uid()));

-- Own visits; seen_at only on visits the user received. Runs with the view owner's
-- rights (to read seen_at), so it filters by auth.uid() itself.
create view public.pet_visits_visible with (security_barrier) as
  select id, visitor_id, host_id, kind, greeting, gift_item_id, xp, created_at,
         case when host_id = (select auth.uid()) then seen_at end as seen_at
  from public.pet_visits
  where (select auth.uid()) in (visitor_id, host_id);
revoke all on public.pet_visits_visible from public, anon, authenticated;
grant select on public.pet_visits_visible to authenticated;
create policy social_request_attempts_select_own on public.social_request_attempts
  for select to authenticated using (user_id = (select auth.uid()));

-- ---------------------------------------------------------------- helpers
create function public.social_new_code(p_length integer) returns text
language sql volatile set search_path = '' as $$
  -- Bytes 0-5, 7 and 9-15 of a v4 UUID are random (6 and 8 carry version and variant).
  select string_agg(substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789',
           1 + (get_byte(b, (array[0, 1, 2, 3, 4, 5, 7, 9, 10, 11, 12, 13, 14, 15])[i]) % 32), 1), '' order by i)
  from (select decode(replace(gen_random_uuid()::text, '-', ''), 'hex') as b) r,
       generate_series(1, least(greatest(p_length, 1), 14)) i;
$$;

-- The pet card a friend sees. Null without a hatched pet.
create function public.social_pet_card(p_user_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'name', case when coalesce(r.name_hidden, false) then null else p.name end,
    'speciesId', p.species_id, 'stage', p.stage, 'form', p.form,
    'appearance', jsonb_build_object('head', p.appearance ->> 'head', 'neck', p.appearance ->> 'neck',
                                     'home', p.appearance ->> 'home'),
    'level', p.level)
  from public.pets p
  left join public.social_restrictions r on r.user_id = p.user_id
  where p.user_id = p_user_id and p.stage <> 'egg';
$$;

create function public.social_blocked(p_a uuid, p_b uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.user_blocks
                 where (user_id = p_a and blocked_user_id = p_b) or (user_id = p_b and blocked_user_id = p_a));
$$;

create function public.social_friend_status(p_a uuid, p_b uuid) returns text
language sql stable security definer set search_path = '' as $$
  select status from public.friendships
  where user_a = least(p_a, p_b) and user_b = greatest(p_a, p_b);
$$;

-- People the user has a reason to know: friends, requests, visits in the last 90 days.
create function public.social_related(p_a uuid, p_b uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.social_friend_status(p_a, p_b) is not null
      or exists (select 1 from public.pet_visits
                 where (visitor_id = p_a and host_id = p_b) or (visitor_id = p_b and host_id = p_a));
$$;

-- ---------------------------------------------------------------- overview
-- Everything the friends page shows. Marks received visits as seen and applies the
-- 90-day retention of the user's visits.
create function public.app_social_overview(p_user_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_profile public.social_profiles;
  v_restr public.social_restrictions;
  v_unseen integer;
  v_result jsonb;
begin
  if p_user_id is null then raise exception 'missing argument' using errcode = '22004'; end if;
  delete from public.pet_visits
    where (visitor_id = p_user_id or host_id = p_user_id) and created_at < now() - interval '90 days';
  select * into v_profile from public.social_profiles where user_id = p_user_id;
  select * into v_restr from public.social_restrictions where user_id = p_user_id;
  select count(*) into v_unseen from public.pet_visits where host_id = p_user_id and seen_at is null;

  with rel as (
    select case when f.user_a = p_user_id then f.user_b else f.user_a end as other,
           f.status, f.requested_by, f.created_at, f.accepted_at
    from public.friendships f where p_user_id in (f.user_a, f.user_b)
  )
  select jsonb_build_object(
    'profile', case when v_profile.user_id is null then null
                    else jsonb_build_object('friendCode', v_profile.friend_code, 'enabledAt', v_profile.created_at) end,
    'restrictions', jsonb_build_object('nameHidden', coalesce(v_restr.name_hidden, false),
                                       'suspendedUntil', case when v_restr.suspended_until > now()
                                                              then v_restr.suspended_until end),
    'paused', exists (select 1 from public.system_kill_switches where scope = 'social' and enabled),
    'friends', coalesce((select jsonb_agg(jsonb_build_object('userId', other, 'since', accepted_at,
                                  'pet', public.social_pet_card(other)) order by accepted_at)
                         from rel where status = 'accepted'), '[]'::jsonb),
    'incoming', coalesce((select jsonb_agg(jsonb_build_object('userId', other, 'since', created_at,
                                   'pet', public.social_pet_card(other)) order by created_at)
                          from rel where status = 'pending' and requested_by <> p_user_id), '[]'::jsonb),
    'outgoing', coalesce((select jsonb_agg(jsonb_build_object('userId', other, 'since', created_at,
                                   'pet', public.social_pet_card(other)) order by created_at)
                          from rel where status = 'pending' and requested_by = p_user_id), '[]'::jsonb),
    'blocked', coalesce((select jsonb_agg(jsonb_build_object('userId', b.blocked_user_id, 'since', b.created_at)
                                          order by b.created_at)
                         from public.user_blocks b where b.user_id = p_user_id), '[]'::jsonb),
    'visits', coalesce((select jsonb_agg(v.j order by v.created_at desc) from (
        select pv.created_at, jsonb_build_object(
          'id', pv.id,
          'direction', case when pv.visitor_id = p_user_id then 'sent' else 'received' end,
          'userId', o.other,
          'pet', case when (select status from rel where rel.other = o.other) = 'accepted'
                      then public.social_pet_card(o.other) end,
          'kind', pv.kind, 'greeting', pv.greeting, 'giftItemId', pv.gift_item_id, 'xp', pv.xp,
          'createdAt', pv.created_at,
          'seen', pv.visitor_id = p_user_id or pv.seen_at is not null) as j
        from public.pet_visits pv
        cross join lateral (select case when pv.visitor_id = p_user_id then pv.host_id
                                        else pv.visitor_id end as other) o
        where (pv.visitor_id = p_user_id or pv.host_id = p_user_id)
          and not public.social_blocked(p_user_id, o.other)
        order by pv.created_at desc limit 30) v), '[]'::jsonb),
    'unseen', v_unseen,
    'playedToday', coalesce((select jsonb_agg(distinct case when visitor_id = p_user_id then host_id else visitor_id end)
                             from public.pet_visits
                             where kind = 'play' and p_user_id in (visitor_id, host_id)
                               and created_at >= date_trunc('day', now() at time zone 'utc') at time zone 'utc'),
                            '[]'::jsonb)
  ) into v_result;

  update public.pet_visits set seen_at = now() where host_id = p_user_id and seen_at is null;
  return v_result;
end $$;

-- progress_bump for visits: play XP goes into the ledger with the friend in the same
-- insert (the daily play cap reads it), then the version bump as usual.
create function public.social_bump(p_user_id uuid, p_pet_id uuid, p_xp integer, p_partner uuid)
returns public.pets
language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(p_xp, 0) > 0 then
    insert into public.pet_experience (pet_id, user_id, amount, reason, partner_id)
      values (p_pet_id, p_user_id, p_xp, 'social.play', p_partner);
    update public.pets set xp = xp + p_xp where id = p_pet_id and user_id = p_user_id;
  end if;
  -- Level and state_version from the new XP; no second ledger row (XP 0).
  return public.progress_bump(p_user_id, p_pet_id, 0, null);
end $$;

-- Accepted friendships of a user (the 200 limit).
create function public.social_friend_count(p_user_id uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  select count(*) from public.friendships where p_user_id in (user_a, user_b) and status = 'accepted';
$$;

-- Serialises every acceptance touching either user's friend count (the limit is per
-- user, the pair lock is not enough). Sorted, so two acceptances cannot deadlock.
create function public.social_lock_friend_counts(p_a uuid, p_b uuid) returns void
language sql security definer set search_path = '' as $$
  select pg_advisory_xact_lock(hashtextextended('social-friends:' || u::text, 0))
  from unnest(array[least(p_a, p_b), greatest(p_a, p_b)]) u order by u;
$$;

-- ---------------------------------------------------------------- commands
-- Refusals: P0422 with the SocialRefusal code as message (progress_refuse).
create function public.app_social_command(
  p_user_id uuid, p_idempotency_key uuid, p_request_hash text, p_command text, p_payload jsonb
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_existing public.command_requests;
  v_other uuid;
  v_target public.social_profiles;
  v_status text;
  v_restr public.social_restrictions;
  v_pet public.pets;
  v_host_pet public.pets;
  v_item public.inventory_items;
  v_visit public.pet_visits;
  v_xp integer := 0;
  v_level integer;
  v_code text;
  v_refusal text;
  v_result jsonb := '{}'::jsonb;
begin
  if p_user_id is null or p_idempotency_key is null or p_request_hash is null
     or p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'missing argument' using errcode = '22004';
  end if;
  if p_command not in ('social.enable', 'social.disable', 'social.rotate_code', 'friend.request',
                       'friend.accept', 'friend.decline', 'friend.remove', 'user.block', 'user.unblock',
                       'user.report', 'pet.visit') then
    raise exception 'unknown command' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text || p_idempotency_key::text, 0));
  delete from public.command_requests where user_id = p_user_id and expires_at <= now();
  select * into v_existing from public.command_requests
    where user_id = p_user_id and idempotency_key = p_idempotency_key and expires_at > now();
  if found then
    if v_existing.command <> p_command or v_existing.request_hash <> p_request_hash then
      raise exception 'idempotency key reused with a different request' using errcode = 'P0409';
    end if;
    return v_existing.response || jsonb_build_object('replayed', true);
  end if;

  -- Leaving (exclusive) waits for every command that involves the user (shared), so
  -- no request, acceptance or visit can land after the cleanup of social.disable.
  if p_command = 'social.disable' then
    perform pg_advisory_xact_lock(hashtextextended('social-user:' || p_user_id::text, 0));
  else
    perform pg_advisory_xact_lock_shared(hashtextextended('social-user:' || p_user_id::text, 0));
  end if;

  -- Leaving, blocking and reporting always work; everything else needs social on,
  -- no suspension and no operator pause.
  if p_command not in ('social.disable', 'user.block', 'user.unblock', 'user.report') then
    if exists (select 1 from public.system_kill_switches where scope = 'social' and enabled) then
      perform public.progress_refuse('social_paused');
    end if;
    select * into v_restr from public.social_restrictions where user_id = p_user_id;
    if v_restr.suspended_until > now() then perform public.progress_refuse('suspended'); end if;
    if p_command <> 'social.enable'
       and not exists (select 1 from public.social_profiles where user_id = p_user_id) then
      perform public.progress_refuse('social_off');
    end if;
  end if;

  if p_payload ? 'user_id' then
    v_other := (p_payload ->> 'user_id')::uuid;
    if v_other = p_user_id then perform public.progress_refuse('not_found'); end if;
    perform pg_advisory_xact_lock_shared(hashtextextended('social-user:' || v_other::text, 0));
    -- Serialise commands on the same pair (requests crossing each other, gifts).
    perform pg_advisory_xact_lock(hashtextextended('social:' || least(p_user_id, v_other)::text
                                                   || greatest(p_user_id, v_other)::text, 0));
    v_status := public.social_friend_status(p_user_id, v_other);
  end if;

  if p_command = 'social.enable' then
    -- Two enables at once (other keys): the second finds the profile and does nothing.
    -- Only a clash on the random code is retried.
    perform pg_advisory_xact_lock(hashtextextended('social-enable:' || p_user_id::text, 0));
    if not exists (select 1 from public.social_profiles where user_id = p_user_id) then
      loop
        v_code := public.social_new_code(8);
        begin
          insert into public.social_profiles (user_id, friend_code) values (p_user_id, v_code)
            on conflict (user_id) do nothing;
          exit;
        exception when unique_violation then null;
        end;
      end loop;
      insert into public.audit_logs (user_id, action, target_type, target_id)
        values (p_user_id, 'social.enable', 'user', p_user_id::text);
    end if;

  elsif p_command = 'social.disable' then
    -- Leaving removes friendships, requests and visit history; blocks and reports stay.
    delete from public.friendships where p_user_id in (user_a, user_b);
    delete from public.pet_visits where p_user_id in (visitor_id, host_id);
    delete from public.social_profiles where user_id = p_user_id;
    insert into public.audit_logs (user_id, action, target_type, target_id)
      values (p_user_id, 'social.disable', 'user', p_user_id::text);

  elsif p_command = 'social.rotate_code' then
    loop
      v_code := public.social_new_code(8);
      begin
        update public.social_profiles set friend_code = v_code, code_rotated_at = now()
          where user_id = p_user_id;
        exit;
      exception when unique_violation then null;
      end;
    end loop;

  elsif p_command = 'friend.request' then
    -- Every attempt counts, found or not, and the count is kept: refusals below are
    -- returned (not raised) so the attempt row commits. Not stored for replay either.
    perform pg_advisory_xact_lock(hashtextextended('social-request:' || p_user_id::text, 0));
    if (select count(*) from public.social_request_attempts
        where user_id = p_user_id and created_at > now() - interval '1 day') >= 20 then
      perform public.progress_refuse('too_many_requests');
    end if;
    insert into public.social_request_attempts (user_id) values (p_user_id);
    begin
      select * into v_target from public.social_profiles where friend_code = p_payload ->> 'code';
      -- Same answer for unknown, own, blocked and suspended (no probing).
      if not found or v_target.user_id = p_user_id or public.social_blocked(p_user_id, v_target.user_id)
         or exists (select 1 from public.social_restrictions
                    where user_id = v_target.user_id and suspended_until > now()) then
        perform public.progress_refuse('code_not_found');
      end if;
      v_other := v_target.user_id;
      perform pg_advisory_xact_lock_shared(hashtextextended('social-user:' || v_other::text, 0));
      perform pg_advisory_xact_lock(hashtextextended('social:' || least(p_user_id, v_other)::text
                                                     || greatest(p_user_id, v_other)::text, 0));
      -- They may have left, rotated the code, blocked or been suspended while we waited.
      if not exists (select 1 from public.social_profiles
                     where user_id = v_other and friend_code = p_payload ->> 'code')
         or public.social_blocked(p_user_id, v_other)
         or exists (select 1 from public.social_restrictions
                    where user_id = v_other and suspended_until > now()) then
        perform public.progress_refuse('code_not_found');
      end if;
      v_status := public.social_friend_status(p_user_id, v_other);
      if v_status = 'accepted' then perform public.progress_refuse('already_friends'); end if;
      if v_status = 'pending' then
        if (select requested_by from public.friendships
            where user_a = least(p_user_id, v_other) and user_b = greatest(p_user_id, v_other)) = p_user_id then
          perform public.progress_refuse('request_pending');
        end if;
        -- They asked first: entering their code accepts (both stay within the limit).
        perform public.social_lock_friend_counts(p_user_id, v_other);
        if public.social_friend_count(p_user_id) >= 200 or public.social_friend_count(v_other) >= 200 then
          perform public.progress_refuse('friend_limit');
        end if;
        update public.friendships set status = 'accepted', accepted_at = now()
          where user_a = least(p_user_id, v_other) and user_b = greatest(p_user_id, v_other);
      else
        if (select count(*) from public.friendships where requested_by = p_user_id and status = 'pending') >= 50 then
          perform public.progress_refuse('too_many_requests');
        end if;
        if public.social_friend_count(p_user_id) >= 200 or public.social_friend_count(v_other) >= 200 then
          perform public.progress_refuse('friend_limit');
        end if;
        insert into public.friendships (user_a, user_b, requested_by, status)
          values (least(p_user_id, v_other), greatest(p_user_id, v_other), p_user_id, 'pending');
      end if;
      v_result := jsonb_build_object('userId', v_other);
    exception when sqlstate 'P0422' then
      v_refusal := sqlerrm;
    end;
    if v_refusal is not null then
      return jsonb_build_object('refused', v_refusal);
    end if;

  elsif p_command = 'friend.accept' then
    if v_status is distinct from 'pending' or (select requested_by from public.friendships
        where user_a = least(p_user_id, v_other) and user_b = greatest(p_user_id, v_other)) = p_user_id then
      perform public.progress_refuse('no_request');
    end if;
    -- Both sides: the sender may have reached the limit since asking.
    perform public.social_lock_friend_counts(p_user_id, v_other);
    if public.social_friend_count(p_user_id) >= 200 or public.social_friend_count(v_other) >= 200 then
      perform public.progress_refuse('friend_limit');
    end if;
    update public.friendships set status = 'accepted', accepted_at = now()
      where user_a = least(p_user_id, v_other) and user_b = greatest(p_user_id, v_other);

  elsif p_command = 'friend.decline' then
    if v_status is distinct from 'pending' then perform public.progress_refuse('no_request'); end if;
    delete from public.friendships
      where user_a = least(p_user_id, v_other) and user_b = greatest(p_user_id, v_other);

  elsif p_command = 'friend.remove' then
    if v_status is distinct from 'accepted' then perform public.progress_refuse('not_friends'); end if;
    delete from public.friendships
      where user_a = least(p_user_id, v_other) and user_b = greatest(p_user_id, v_other);

  elsif p_command = 'user.block' then
    if not public.social_related(p_user_id, v_other) then perform public.progress_refuse('not_found'); end if;
    insert into public.user_blocks (user_id, blocked_user_id) values (p_user_id, v_other)
      on conflict do nothing;
    delete from public.friendships
      where user_a = least(p_user_id, v_other) and user_b = greatest(p_user_id, v_other);
    insert into public.audit_logs (user_id, action, target_type, target_id)
      values (p_user_id, 'social.block', 'user', v_other::text);

  elsif p_command = 'user.unblock' then
    delete from public.user_blocks where user_id = p_user_id and blocked_user_id = v_other;
    if not found then perform public.progress_refuse('not_found'); end if;

  elsif p_command = 'user.report' then
    if not public.social_related(p_user_id, v_other)
       and not exists (select 1 from public.user_blocks where user_id = p_user_id and blocked_user_id = v_other) then
      perform public.progress_refuse('not_found');
    end if;
    -- One lock per reporter: concurrent reports count each other (10 a day).
    perform pg_advisory_xact_lock(hashtextextended('social-reporter:' || p_user_id::text, 0));
    if (select count(*) from public.moderation_reports
        where reporter_id = p_user_id and created_at > now() - interval '1 day') >= 10 then
      perform public.progress_refuse('too_many_reports');
    end if;
    -- One lock per reported person: concurrent reporters count each other (3-reporter rule).
    perform pg_advisory_xact_lock(hashtextextended('social-reports:' || v_other::text, 0));
    insert into public.moderation_reports (reporter_id, reported_user_id, reason, note, snapshot, from_friend)
      values (p_user_id, v_other, p_payload ->> 'reason', nullif(p_payload ->> 'note', ''),
              coalesce((select jsonb_build_object('petName', p.name, 'speciesId', p.species_id)
                        from public.pets p where p.user_id = v_other), '{}'::jsonb),
              v_status is not distinct from 'accepted');
    -- Several friends object to a name: hide it until a person reviews the reports.
    -- Only reports from accepted friends count, so strangers who sent a request (and
    -- blocked) cannot hide a name; their reports still reach the reviewer.
    if p_payload ->> 'reason' = 'inappropriate_name'
       and (select count(distinct reporter_id) from public.moderation_reports
            where reported_user_id = v_other and reason = 'inappropriate_name' and status = 'open'
              and from_friend) >= 3 then
      insert into public.social_restrictions (user_id, name_hidden) values (v_other, true)
        on conflict (user_id) do update set name_hidden = true, updated_at = now();
    end if;
    insert into public.audit_logs (user_id, action, target_type, target_id, metadata)
      values (p_user_id, 'social.report', 'user', v_other::text,
              jsonb_build_object('reason', p_payload ->> 'reason'));

  else -- pet.visit
    if v_status is distinct from 'accepted' or public.social_blocked(p_user_id, v_other) then
      perform public.progress_refuse('not_friends');
    end if;
    if not exists (select 1 from public.social_profiles where user_id = v_other) then
      perform public.progress_refuse('not_friends');
    end if;
    -- Both pets locked in user-id order, whoever visits whom (no deadlock in a visit cycle).
    perform 1 from public.pets where user_id in (p_user_id, v_other) order by user_id for update;
    select * into v_pet from public.pets where user_id = p_user_id;
    if not found or v_pet.stage = 'egg' then perform public.progress_refuse('no_pet'); end if;
    -- The API checked sleep and adventures on this version of the visitor's pet.
    if (p_payload ->> 'expected_version') is not null
       and v_pet.state_version <> (p_payload ->> 'expected_version')::bigint then
      perform public.progress_refuse('state_changed');
    end if;
    select * into v_host_pet from public.pets where user_id = v_other;
    if not found or v_host_pet.stage = 'egg' then perform public.progress_refuse('friend_no_pet'); end if;
    if exists (select 1 from public.adventures
               where pet_id = v_pet.id and claimed_at is null and ends_at > now()) then
      perform public.progress_refuse('pet_away');
    end if;
    if (select count(*) from public.pet_visits
        where visitor_id = p_user_id and created_at > now() - interval '1 day') >= 30 then
      perform public.progress_refuse('too_many_visits');
    end if;
    if p_payload ->> 'kind' = 'play' then
      -- The XP ledger, not the visits: those are deleted when either friend leaves social.
      if exists (select 1 from public.pet_experience
                 where reason = 'social.play'
                   and ((user_id = p_user_id and partner_id = v_other) or (user_id = v_other and partner_id = p_user_id))
                   and created_at >= date_trunc('day', now() at time zone 'utc') at time zone 'utc') then
        perform public.progress_refuse('already_played_today');
      end if;
      v_xp := 15;
    end if;
    if p_payload ->> 'gift_item_id' is not null then
      select * into v_item from public.inventory_items
        where pet_id = v_pet.id and item_id = p_payload ->> 'gift_item_id' for update;
      if not found then perform public.progress_refuse('gift_not_owned'); end if;
      if v_item.slot is not null then perform public.progress_refuse('gift_equipped'); end if;
      if exists (select 1 from public.inventory_items
                 where pet_id = v_host_pet.id and item_id = v_item.item_id) then
        perform public.progress_refuse('already_owned');
      end if;
      delete from public.inventory_items where id = v_item.id;
      insert into public.inventory_items (pet_id, user_id, item_id, source)
        values (v_host_pet.id, v_other, v_item.item_id, 'gift');
    end if;
    insert into public.pet_visits (visitor_id, host_id, kind, greeting, gift_item_id, xp)
      values (p_user_id, v_other, p_payload ->> 'kind', p_payload ->> 'greeting',
              p_payload ->> 'gift_item_id', v_xp)
      returning * into v_visit;
    -- Play dates: both pets learn something. Item changes bump the version too.
    v_level := v_pet.level;
    v_pet := public.social_bump(p_user_id, v_pet.id, v_xp, v_other);
    perform public.progress_event(p_user_id, v_pet, 'social.visit.sent',
      jsonb_build_object('visitId', v_visit.id, 'kind', v_visit.kind), p_idempotency_key);
    if v_pet.level > v_level then
      perform public.progress_event(p_user_id, v_pet, 'pet.level.up',
        jsonb_build_object('level', v_pet.level), p_idempotency_key);
    end if;
    v_level := v_host_pet.level;
    v_host_pet := public.social_bump(v_other, v_host_pet.id, v_xp, p_user_id);
    perform public.progress_event(v_other, v_host_pet, 'social.visit.received',
      jsonb_build_object('visitId', v_visit.id, 'kind', v_visit.kind), gen_random_uuid());
    if v_host_pet.level > v_level then
      perform public.progress_event(v_other, v_host_pet, 'pet.level.up',
        jsonb_build_object('level', v_host_pet.level), gen_random_uuid());
    end if;
    v_result := jsonb_build_object('visitId', v_visit.id, 'xp', v_xp);
  end if;

  return public.command_store(p_user_id, p_idempotency_key, p_command, p_request_hash,
    jsonb_build_object('result', v_result, 'replayed', false));
end $$;

-- ---------------------------------------------------------------- operator moderation
-- Called by the operator (service role, e.g. SQL editor or an admin tool), docs/MODERATION.md.
create function public.app_moderation_queue(p_limit integer default 50) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', r.id, 'reportedUserId', r.reported_user_id, 'reason', r.reason, 'note', r.note,
    'snapshot', r.snapshot, 'createdAt', r.created_at, 'fromFriend', r.from_friend,
    'openReportsAgainstUser', (select count(*) from public.moderation_reports o
                               where o.reported_user_id = r.reported_user_id and o.status = 'open'),
    'restrictions', (select to_jsonb(x) - 'user_id' from public.social_restrictions x
                     where x.user_id = r.reported_user_id)) order by r.created_at), '[]'::jsonb)
  from (select * from public.moderation_reports where status = 'open'
        order by created_at limit least(greatest(coalesce(p_limit, 50), 1), 500)) r;
$$;

-- p_decision: dismiss | hide_name | suspend (p_days 1..365) | clear (lift name hiding and suspension).
-- Resolves every open report against the same user.
create function public.app_moderation_resolve(p_report_id uuid, p_decision text, p_days integer default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_report public.moderation_reports;
  v_count integer;
begin
  if p_report_id is null or p_decision not in ('dismiss', 'hide_name', 'suspend', 'clear') then
    raise exception 'invalid argument' using errcode = '22023';
  end if;
  if p_decision = 'suspend' and (p_days is null or p_days not between 1 and 365) then
    raise exception 'invalid days' using errcode = '22023';
  end if;
  select * into v_report from public.moderation_reports where id = p_report_id for update;
  if not found then raise exception 'report not found' using errcode = 'P0404'; end if;
  if v_report.reported_user_id is not null and p_decision <> 'dismiss' then
    insert into public.social_restrictions (user_id) values (v_report.reported_user_id)
      on conflict (user_id) do nothing;
    update public.social_restrictions set
      name_hidden = case p_decision when 'hide_name' then true when 'clear' then false else name_hidden end,
      suspended_until = case p_decision when 'suspend' then now() + make_interval(days => p_days)
                                        when 'clear' then null else suspended_until end,
      updated_at = now()
    where user_id = v_report.reported_user_id;
    if p_decision = 'suspend' then
      -- A suspended person loses pending requests (friendships stay for after the suspension).
      delete from public.friendships
        where v_report.reported_user_id in (user_a, user_b) and status = 'pending';
    end if;
  end if;
  update public.moderation_reports set
    status = case when p_decision = 'dismiss' then 'dismissed' else 'actioned' end,
    action = case when p_decision = 'dismiss' then null else p_decision end,
    resolved_at = now()
  where status = 'open'
    and (id = p_report_id or (v_report.reported_user_id is not null
                              and reported_user_id = v_report.reported_user_id));
  get diagnostics v_count = row_count;
  if v_report.reported_user_id is not null then
    insert into public.audit_logs (user_id, action, target_type, target_id, metadata)
      values (v_report.reported_user_id, 'moderation.' || p_decision, 'user',
              v_report.reported_user_id::text, jsonb_build_object('reports', v_count));
  end if;
  return jsonb_build_object('resolved', v_count);
end $$;

-- Retention: visits 90 days, resolved reports 12 months (docs/PRIVACY.md). Daily cron.
create function public.app_purge_social() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_visits integer;
  v_reports integer;
begin
  delete from public.pet_visits where created_at < now() - interval '90 days';
  get diagnostics v_visits = row_count;
  delete from public.moderation_reports where resolved_at < now() - interval '12 months';
  get diagnostics v_reports = row_count;
  delete from public.social_request_attempts where created_at < now() - interval '2 days';
  -- The friend link on play XP is only needed for today's cap.
  update public.pet_experience set partner_id = null
    where partner_id is not null and created_at < now() - interval '2 days';
  return jsonb_build_object('visits', v_visits, 'reports', v_reports);
end $$;

-- ================================================================ physical bodies (ADR 0025)
alter table public.devices drop constraint devices_platform_check;
alter table public.devices add constraint devices_platform_check
  check (platform in ('web', 'windows', 'macos', 'linux', 'ios', 'android', 'embedded'));

create table public.device_pairing_codes (
  code_hash text primary key check (code_hash ~ '^[0-9a-f]{64}$'),
  user_id uuid not null references auth.users (id) on delete cascade,
  expires_at timestamptz not null,
  used_at timestamptz,
  device_id uuid references public.devices (id) on delete set null,
  created_at timestamptz not null default now()
);
create index device_pairing_codes_user_id_idx on public.device_pairing_codes (user_id);
alter table public.device_pairing_codes enable row level security;
revoke all on public.device_pairing_codes from anon, authenticated;
-- device_pairing_codes: no client access (hash only, 10 minutes).

create function public.app_create_device_pairing_code(
  p_user_id uuid, p_code_hash text, p_expires_at timestamptz
) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if p_user_id is null or p_code_hash is null or p_expires_at is null then
    raise exception 'missing argument' using errcode = '22004';
  end if;
  if p_expires_at > now() + interval '15 minutes' then
    raise exception 'expiry too far' using errcode = '22023';
  end if;
  delete from public.device_pairing_codes where expires_at < now() - interval '1 day';
  if (select count(*) from public.device_pairing_codes
       where user_id = p_user_id and used_at is null and expires_at > now()) >= 5 then
    raise exception 'too many open pairing codes' using errcode = 'P0429';
  end if;
  insert into public.device_pairing_codes (code_hash, user_id, expires_at)
    values (p_code_hash, p_user_id, p_expires_at);
  return jsonb_build_object('expiresAt', p_expires_at);
end $$;

-- Single use: registers the device for the code's owner (same checks as app_register_device).
-- p_device as in app_register_device; platform must be 'embedded'.
create function public.app_device_pair(p_code_hash text, p_device jsonb, p_token_hash text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_code public.device_pairing_codes;
  v_result jsonb;
begin
  if p_code_hash is null or p_device is null or p_token_hash is null then
    raise exception 'missing argument' using errcode = '22004';
  end if;
  if p_device ->> 'platform' is distinct from 'embedded' then
    raise exception 'pairing is for embedded devices' using errcode = '22023';
  end if;
  select * into v_code from public.device_pairing_codes where code_hash = p_code_hash for update;
  -- Same answer for unknown, used and expired codes.
  if not found or v_code.used_at is not null or v_code.expires_at <= now() then
    raise exception 'invalid pairing code' using errcode = 'P0404';
  end if;
  v_result := public.app_register_device(v_code.user_id, gen_random_uuid(), p_code_hash,
                                         p_device, p_token_hash, null);
  update public.device_pairing_codes set used_at = now(), device_id = (p_device ->> 'id')::uuid
    where code_hash = p_code_hash;
  return v_result || jsonb_build_object('user_id', v_code.user_id);
end $$;

-- Device-token authentication for embedded devices (no user session): the owner, or P0403.
create function public.app_device_owner(p_device_id uuid, p_token_hash text) returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare
  v public.devices;
begin
  select * into v from public.devices where id = p_device_id;
  if not found or v.token_hash <> p_token_hash or v.platform <> 'embedded' then
    raise exception 'device not authorised' using errcode = 'P0403';
  end if;
  return v.user_id;
end $$;

-- ---------------------------------------------------------------- grants
revoke all on function public.social_new_code(integer) from public, anon, authenticated;
revoke all on function public.social_pet_card(uuid) from public, anon, authenticated;
revoke all on function public.social_blocked(uuid, uuid) from public, anon, authenticated;
revoke all on function public.social_friend_status(uuid, uuid) from public, anon, authenticated;
revoke all on function public.social_related(uuid, uuid) from public, anon, authenticated;
revoke all on function public.app_social_overview(uuid) from public, anon, authenticated;
revoke all on function public.app_social_command(uuid, uuid, text, text, jsonb) from public, anon, authenticated;
revoke all on function public.app_moderation_queue(integer) from public, anon, authenticated;
revoke all on function public.app_moderation_resolve(uuid, text, integer) from public, anon, authenticated;
revoke all on function public.app_purge_social() from public, anon, authenticated;
revoke all on function public.social_friend_count(uuid) from public, anon, authenticated;
revoke all on function public.social_bump(uuid, uuid, integer, uuid) from public, anon, authenticated;
revoke all on function public.social_lock_friend_counts(uuid, uuid) from public, anon, authenticated;
revoke all on function public.app_create_device_pairing_code(uuid, text, timestamptz) from public, anon, authenticated;
revoke all on function public.app_device_pair(text, jsonb, text) from public, anon, authenticated;
revoke all on function public.app_device_owner(uuid, text) from public, anon, authenticated;
grant execute on function public.app_social_overview(uuid) to service_role;
grant execute on function public.app_social_command(uuid, uuid, text, text, jsonb) to service_role;
grant execute on function public.app_moderation_queue(integer) to service_role;
grant execute on function public.app_moderation_resolve(uuid, text, integer) to service_role;
grant execute on function public.app_purge_social() to service_role;
grant execute on function public.app_create_device_pairing_code(uuid, text, timestamptz) to service_role;
grant execute on function public.app_device_pair(text, jsonb, text) to service_role;
grant execute on function public.app_device_owner(uuid, text) to service_role;
