-- Phase 2: first living pet. Species, pets, life-state snapshots, activities, experience
-- ledger, event outbox and realtime broadcast (ADR 0004, ADR 0010, docs/LIFE_ENGINE.md).
-- The API computes the new state with @pet-agent/core and commits it through
-- app_commit_pet_command (service role only); clients only read their own rows.

-- ---------------------------------------------------------------- species (catalogue)
create table public.pet_species (
  id text primary key check (id ~ '^[a-z][a-z0-9_]{1,30}$'),
  name_de text not null check (char_length(name_de) between 1 and 50),
  name_en text not null check (char_length(name_en) between 1 and 50),
  asset_version integer not null default 1 check (asset_version >= 1),
  enabled boolean not null default true,
  created_at timestamptz not null default now()
);
comment on table public.pet_species is 'Catalogue of species; assets live in assets/pets/<id>/.';
insert into public.pet_species (id, name_de, name_en) values ('sprout', 'Sprössling', 'Sprout');

-- ---------------------------------------------------------------- pets
create table public.pets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  species_id text not null references public.pet_species (id),
  name text not null check (char_length(name) between 1 and 30),
  stage text not null default 'egg' check (stage in ('egg', 'baby')),
  xp integer not null default 0 check (xp >= 0),
  level integer not null default 1 check (level >= 1),
  state_version bigint not null default 1 check (state_version >= 1),
  rules_version integer not null check (rules_version >= 1),
  hatched_at timestamptz,
  last_interaction_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- MVP: exactly one pet per user (plan section 6). Drop this index to allow more.
create unique index pets_one_per_user_idx on public.pets (user_id);
create index pets_species_id_idx on public.pets (species_id);
create trigger pets_set_updated_at before update on public.pets
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------- life-state snapshot
-- One row per pet: the state as of simulated_until; readers evaluate lazily from here.
create table public.pet_states (
  pet_id uuid primary key references public.pets (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  state_version bigint not null check (state_version >= 1),
  rules_version integer not null check (rules_version >= 1),
  state jsonb not null check (jsonb_typeof(state) = 'object'),
  simulated_until timestamptz not null,
  updated_at timestamptz not null default now()
);
create index pet_states_user_id_idx on public.pet_states (user_id);
create trigger pet_states_set_updated_at before update on public.pet_states
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------- activities
-- source 'simulated' = the pet's own virtual life, 'agent_action' = real agent work (phase 5).
create table public.pet_activities (
  id uuid primary key default gen_random_uuid(),
  pet_id uuid not null references public.pets (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind ~ '^[a-z_]{2,30}$'),
  source text not null check (source in ('simulated', 'user', 'agent_action')),
  started_at timestamptz not null,
  ended_at timestamptz check (ended_at is null or ended_at >= started_at),
  created_at timestamptz not null default now(),
  unique (pet_id, kind, started_at)
);
create index pet_activities_pet_id_started_at_idx on public.pet_activities (pet_id, started_at desc);
create index pet_activities_user_id_idx on public.pet_activities (user_id);

-- ---------------------------------------------------------------- experience ledger
-- XP is granted only by the server; pets.xp is the sum of this ledger.
create table public.pet_experience (
  id uuid primary key default gen_random_uuid(),
  pet_id uuid not null references public.pets (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  amount integer not null check (amount between 1 and 1000),
  reason text not null check (reason ~ '^[a-z][a-z0-9_.]{1,63}$'),
  created_at timestamptz not null default now()
);
create index pet_experience_pet_id_created_at_idx on public.pet_experience (pet_id, created_at desc);
create index pet_experience_user_id_idx on public.pet_experience (user_id);

-- ---------------------------------------------------------------- event outbox
-- Envelope: docs/EVENT_SYSTEM.md. Not partitioned yet (docs/DATABASE.md).
-- Retention by sensitivity (docs/PRIVACY.md): low 12 months, medium 90 days, high 30 days.
create table public.events (
  id uuid primary key default gen_random_uuid(),
  type text not null check (type ~ '^[a-z]+(\.[a-z_]+)+$'),
  schema_version integer not null default 1 check (schema_version >= 1),
  occurred_at timestamptz not null default now(),
  user_id uuid not null references auth.users (id) on delete cascade,
  pet_id uuid references public.pets (id) on delete cascade,
  device_id uuid,
  runtime_id uuid,
  source text not null check (source in ('server', 'worker', 'runner', 'client')),
  payload jsonb not null default '{}'::jsonb check (jsonb_typeof(payload) = 'object'),
  correlation_id uuid not null,
  idempotency_key text check (idempotency_key is null or char_length(idempotency_key) <= 200),
  sensitivity text not null default 'low' check (sensitivity in ('low', 'medium', 'high')),
  state_version bigint,
  processed_at timestamptz
);
create index events_user_id_occurred_at_idx on public.events (user_id, occurred_at desc);
create index events_pet_id_occurred_at_idx on public.events (pet_id, occurred_at desc);
create index events_occurred_at_idx on public.events (occurred_at);
create index events_unprocessed_idx on public.events (occurred_at) where processed_at is null;

create function public.event_expired(p_sensitivity text, p_occurred_at timestamptz) returns boolean
language sql stable set search_path = '' as $$
  select (p_sensitivity = 'low' and p_occurred_at < now() - interval '12 months')
         or (p_sensitivity = 'medium' and p_occurred_at < now() - interval '90 days')
         or (p_sensitivity = 'high' and p_occurred_at < now() - interval '30 days');
$$;

-- ---------------------------------------------------------------- realtime broadcast (ADR 0004)
-- Minimal hint on the private topic pet:<id>; clients refetch when state_version is newer.
create function public.broadcast_pet_event() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.pet_id is not null then
    perform realtime.send(
      jsonb_build_object('eventId', new.id, 'type', new.type, 'petId', new.pet_id,
                         'stateVersion', new.state_version),
      new.type,
      'pet:' || new.pet_id::text,
      true
    );
  end if;
  return null;
end $$;

create trigger events_broadcast after insert on public.events
  for each row execute function public.broadcast_pet_event();

-- Only the owner may join pet:<id>; nobody may send on it from a client.
create policy pet_topics_receive_own on realtime.messages
  for select to authenticated
  using (
    realtime.messages.extension = 'broadcast'
    and exists (
      select 1 from public.pets p
      where p.user_id = (select auth.uid())
        and 'pet:' || p.id::text = (select realtime.topic())
    )
  );

-- ---------------------------------------------------------------- RLS
alter table public.pet_species enable row level security;
alter table public.pets enable row level security;
alter table public.pet_states enable row level security;
alter table public.pet_activities enable row level security;
alter table public.pet_experience enable row level security;
alter table public.events enable row level security;

revoke all on public.pet_species, public.pets, public.pet_states, public.pet_activities,
  public.pet_experience, public.events from anon, authenticated;
grant select on public.pet_species, public.pets, public.pet_states, public.pet_activities,
  public.pet_experience, public.events to authenticated;

create policy pet_species_select_enabled on public.pet_species
  for select to authenticated using (enabled);
create policy pets_select_own on public.pets
  for select to authenticated using (user_id = (select auth.uid()));
create policy pet_states_select_own on public.pet_states
  for select to authenticated using (user_id = (select auth.uid()));
create policy pet_activities_select_own on public.pet_activities
  for select to authenticated using (user_id = (select auth.uid()));
create policy pet_experience_select_own on public.pet_experience
  for select to authenticated using (user_id = (select auth.uid()));
create policy events_select_own on public.events
  for select to authenticated using (user_id = (select auth.uid()));

-- ---------------------------------------------------------------- commands
-- Look up a stored command response before computing a new one (replays must not
-- re-run domain logic). Returns null when the key is unused; P0409 on a different request.
create function public.app_lookup_command(
  p_user_id uuid, p_idempotency_key uuid, p_request_hash text, p_command text
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_existing public.command_requests;
begin
  select * into v_existing from public.command_requests
    where user_id = p_user_id and idempotency_key = p_idempotency_key and expires_at > now();
  if not found then return null; end if;
  if v_existing.command <> p_command or v_existing.request_hash <> p_request_hash then
    raise exception 'idempotency key reused with a different request' using errcode = 'P0409';
  end if;
  return v_existing.response || jsonb_build_object('replayed', true);
end $$;

-- Commit a pet command computed by the API. Optimistic concurrency: p_expected_version
-- must match pets.state_version (P0410 otherwise; the API re-reads and retries).
-- p_create:    {"name", "species_id"} for pet.create, else null
-- p_pet_patch: subset of {"stage", "level", "hatched_at", "last_interaction_at"}
-- p_state:     life state JSON (packages/protocol PetLifeState)
-- p_activities: [{"kind", "source", "started_at", "ended_at"}]
-- p_xp:        [{"amount", "reason"}]
-- p_events:    [{"type", "payload"}]
create function public.app_commit_pet_command(
  p_user_id uuid,
  p_idempotency_key uuid,
  p_request_hash text,
  p_command text,
  p_pet_id uuid,
  p_expected_version bigint,
  p_create jsonb,
  p_pet_patch jsonb,
  p_state jsonb,
  p_activities jsonb,
  p_xp jsonb,
  p_events jsonb
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_existing public.command_requests;
  v_pet public.pets;
  v_state public.pet_states;
  v_version bigint;
  v_xp integer;
  v_response jsonb;
begin
  if p_user_id is null or p_idempotency_key is null or p_request_hash is null or p_pet_id is null
     or p_state is null or jsonb_typeof(p_state) <> 'object' then
    raise exception 'missing argument' using errcode = '22004';
  end if;
  if p_command not in ('pet.create', 'pet.hatch', 'pet.feed', 'pet.play', 'pet.sleep', 'pet.wake') then
    raise exception 'unknown command' using errcode = '22023';
  end if;
  if jsonb_typeof(coalesce(p_activities, '[]')) <> 'array' or jsonb_typeof(coalesce(p_xp, '[]')) <> 'array'
     or jsonb_typeof(coalesce(p_events, '[]')) <> 'array'
     or exists (select 1 from jsonb_object_keys(coalesce(p_pet_patch, '{}')) k
                where k not in ('stage', 'level', 'hatched_at', 'last_interaction_at')) then
    raise exception 'invalid payload' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text || p_idempotency_key::text, 0));

  -- Retention without a scheduler (docs/PRIVACY.md), bounded per call.
  delete from public.command_requests where user_id = p_user_id and expires_at <= now();
  delete from public.events
    where id in (select id from public.events where public.event_expired(sensitivity, occurred_at) limit 100);

  select * into v_existing from public.command_requests
    where user_id = p_user_id and idempotency_key = p_idempotency_key and expires_at > now();
  if found then
    if v_existing.command <> p_command or v_existing.request_hash <> p_request_hash then
      raise exception 'idempotency key reused with a different request' using errcode = 'P0409';
    end if;
    return v_existing.response || jsonb_build_object('replayed', true);
  end if;

  if p_command = 'pet.create' then
    if p_create is null then raise exception 'missing create payload' using errcode = '22004'; end if;
    if not exists (select 1 from public.pet_species s where s.id = p_create ->> 'species_id' and s.enabled) then
      raise exception 'unknown species' using errcode = 'P0404';
    end if;
    insert into public.pets (id, user_id, species_id, name, rules_version)
      values (p_pet_id, p_user_id, p_create ->> 'species_id', p_create ->> 'name',
              (p_state ->> 'rulesVersion')::integer)
      returning * into v_pet;
    insert into public.pet_states (pet_id, user_id, state_version, rules_version, state, simulated_until)
      values (v_pet.id, p_user_id, v_pet.state_version, v_pet.rules_version, p_state,
              (p_state ->> 'simulatedUntil')::timestamptz)
      returning * into v_state;
    insert into public.audit_logs (user_id, action, target_type, target_id)
      values (p_user_id, 'pet.create', 'pet', v_pet.id::text);
  else
    select * into v_pet from public.pets where id = p_pet_id and user_id = p_user_id for update;
    if not found then
      raise exception 'pet not found' using errcode = 'P0404';
    end if;
    if v_pet.state_version <> p_expected_version then
      raise exception 'stale state version' using errcode = 'P0410';
    end if;
    v_version := v_pet.state_version + 1;
    select coalesce(sum((x ->> 'amount')::integer), 0) into v_xp from jsonb_array_elements(coalesce(p_xp, '[]')) x;
    update public.pets set
      state_version = v_version,
      rules_version = (p_state ->> 'rulesVersion')::integer,
      xp = xp + v_xp,
      stage = case when p_pet_patch ? 'stage' then p_pet_patch ->> 'stage' else stage end,
      level = case when p_pet_patch ? 'level' then (p_pet_patch ->> 'level')::integer else level end,
      hatched_at = case when p_pet_patch ? 'hatched_at' then (p_pet_patch ->> 'hatched_at')::timestamptz else hatched_at end,
      last_interaction_at = case when p_pet_patch ? 'last_interaction_at'
                                 then (p_pet_patch ->> 'last_interaction_at')::timestamptz else last_interaction_at end
    where id = p_pet_id
    returning * into v_pet;
    update public.pet_states set
      state_version = v_version,
      rules_version = v_pet.rules_version,
      state = p_state,
      simulated_until = (p_state ->> 'simulatedUntil')::timestamptz
    where pet_id = p_pet_id
    returning * into v_state;
  end if;

  insert into public.pet_activities (pet_id, user_id, kind, source, started_at, ended_at)
    select v_pet.id, p_user_id, a ->> 'kind', a ->> 'source', (a ->> 'started_at')::timestamptz,
           (a ->> 'ended_at')::timestamptz
    from jsonb_array_elements(coalesce(p_activities, '[]')) a
  on conflict (pet_id, kind, started_at)
    do update set ended_at = coalesce(excluded.ended_at, public.pet_activities.ended_at);
  delete from public.pet_activities
    where pet_id = v_pet.id and started_at < now() - interval '12 months';

  insert into public.pet_experience (pet_id, user_id, amount, reason)
    select v_pet.id, p_user_id, (x ->> 'amount')::integer, x ->> 'reason'
    from jsonb_array_elements(coalesce(p_xp, '[]')) x;

  insert into public.events (type, user_id, pet_id, source, payload, correlation_id,
                             idempotency_key, sensitivity, state_version)
    select e ->> 'type', p_user_id, v_pet.id, 'server', coalesce(e -> 'payload', '{}'),
           p_idempotency_key, p_idempotency_key::text, 'low', v_pet.state_version
    from jsonb_array_elements(coalesce(p_events, '[]')) e;

  v_response := jsonb_build_object('pet', to_jsonb(v_pet), 'state', to_jsonb(v_state), 'replayed', false);
  insert into public.command_requests (user_id, idempotency_key, command, request_hash, response)
    values (p_user_id, p_idempotency_key, p_command, p_request_hash, v_response);
  return v_response;
end $$;

create function public.app_purge_old_events() returns integer
language sql security definer set search_path = '' as $$
  with d as (delete from public.events where public.event_expired(sensitivity, occurred_at) returning 1)
  select count(*)::integer from d;
$$;

revoke all on function public.broadcast_pet_event() from public, anon, authenticated;
revoke all on function public.app_lookup_command(uuid, uuid, text, text) from public, anon, authenticated;
revoke all on function public.app_commit_pet_command(uuid, uuid, text, text, uuid, bigint, jsonb, jsonb, jsonb, jsonb, jsonb, jsonb)
  from public, anon, authenticated;
revoke all on function public.app_purge_old_events() from public, anon, authenticated;
revoke all on function public.event_expired(text, timestamptz) from public, anon, authenticated;
grant execute on function public.app_lookup_command(uuid, uuid, text, text) to service_role;
grant execute on function public.app_commit_pet_command(uuid, uuid, text, text, uuid, bigint, jsonb, jsonb, jsonb, jsonb, jsonb, jsonb)
  to service_role;
grant execute on function public.app_purge_old_events() to service_role;
