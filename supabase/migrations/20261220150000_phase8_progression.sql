-- Phase 8: evolution and content (ADR 0021, ADR 0022, docs/EVOLUTION.md).
-- Life stages child/adult with an adult form, two more species, an item catalogue,
-- inventory (worn accessories, home theme, placed decorations), adventures and
-- achievements. Everything is earned by playing; nothing is sold here and no paid
-- random draws exist (plan section 20). Writes go through app_* functions called
-- by the API with the service role (ADR 0010); clients only read their own rows.

-- ---------------------------------------------------------------- pets: stages, form, appearance
alter table public.pets drop constraint pets_stage_check;
alter table public.pets add constraint pets_stage_check
  check (stage in ('egg', 'baby', 'child', 'adult'));
alter table public.pets add column form text check (form is null or form in ('bright', 'wild'));
alter table public.pets add constraint pets_form_only_adult check (form is null or stage = 'adult');
-- Denormalised copy of the worn items (inventory_items.slot head/neck/home), so every
-- client gets it with the pet view and realtime refresh. Kept in step by app_progress_command.
alter table public.pets add column appearance jsonb not null default '{}'::jsonb
  check (jsonb_typeof(appearance) = 'object');
-- Lifetime count of started adventures: seeds the outcome, independent of the
-- 12-month retention of adventure rows.
alter table public.pets add column adventures_started integer not null default 0
  check (adventures_started >= 0);

insert into public.pet_species (id, name_de, name_en) values
  ('pebble', 'Kieselchen', 'Pebble'),
  ('puff', 'Wölkchen', 'Puff');

-- ---------------------------------------------------------------- item catalogue
create table public.item_definitions (
  id text primary key check (id ~ '^[a-z][a-z0-9_]{1,40}$'),
  kind text not null check (kind in ('accessory', 'decoration', 'home')),
  slot text check ((kind = 'accessory') = (slot is not null) and (slot is null or slot in ('head', 'neck'))),
  rarity text not null check (rarity in ('common', 'uncommon', 'rare')),
  enabled boolean not null default true,
  created_at timestamptz not null default now()
);
comment on table public.item_definitions is
  'Catalogue (packages/protocol ITEM_CATALOGUE); art in assets/items. Names come from i18n.';
insert into public.item_definitions (id, kind, slot, rarity) values
  ('party_hat', 'accessory', 'head', 'common'),
  ('beanie', 'accessory', 'head', 'common'),
  ('flower_crown', 'accessory', 'head', 'uncommon'),
  ('scarf', 'accessory', 'neck', 'common'),
  ('bell_collar', 'accessory', 'neck', 'uncommon'),
  ('bow_tie', 'accessory', 'neck', 'rare'),
  ('home_nest', 'home', null, 'common'),
  ('home_burrow', 'home', null, 'uncommon'),
  ('home_treehouse', 'home', null, 'rare'),
  ('home_cloud', 'home', null, 'rare'),
  ('deco_lamp', 'decoration', null, 'common'),
  ('deco_plant', 'decoration', null, 'common'),
  ('deco_rug', 'decoration', null, 'common'),
  ('deco_books', 'decoration', null, 'uncommon'),
  ('deco_ball', 'decoration', null, 'common'),
  ('deco_picture', 'decoration', null, 'uncommon');

-- ---------------------------------------------------------------- inventory
-- One row per owned item and pet (a collection: no stacks, no trading yet).
create table public.inventory_items (
  id uuid primary key default gen_random_uuid(),
  pet_id uuid not null references public.pets (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  item_id text not null references public.item_definitions (id),
  source text not null check (source in ('starter', 'achievement', 'adventure')),
  slot text check (slot is null or slot in ('head', 'neck', 'home', 'deco_1', 'deco_2', 'deco_3',
                                             'deco_4', 'deco_5', 'deco_6')),
  acquired_at timestamptz not null default now(),
  unique (pet_id, item_id)
);
create unique index inventory_items_slot_idx on public.inventory_items (pet_id, slot) where slot is not null;
create index inventory_items_user_id_idx on public.inventory_items (user_id);

-- ---------------------------------------------------------------- adventures
-- The outcome is fixed at the start by the API (seeded, packages/core planAdventure)
-- and only shown when the pet is back.
create table public.adventures (
  id uuid primary key default gen_random_uuid(),
  pet_id uuid not null references public.pets (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  adventure_id text not null check (adventure_id ~ '^[a-z][a-z0-9_]{1,40}$'),
  started_at timestamptz not null,
  ends_at timestamptz not null check (ends_at > started_at and ends_at <= started_at + interval '1 day'),
  outcome jsonb not null check (jsonb_typeof(outcome) = 'object'),
  claimed_at timestamptz check (claimed_at is null or claimed_at >= ends_at)
);
-- At most one adventure per pet that is not collected yet.
create unique index adventures_open_idx on public.adventures (pet_id) where claimed_at is null;
create index adventures_pet_started_idx on public.adventures (pet_id, started_at desc);
create index adventures_user_id_idx on public.adventures (user_id);

-- ---------------------------------------------------------------- achievements
create table public.achievements (
  pet_id uuid not null references public.pets (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  achievement_id text not null check (achievement_id ~ '^[a-z][a-z0-9_]{1,40}$'),
  unlocked_at timestamptz not null default now(),
  primary key (pet_id, achievement_id)
);
create index achievements_user_id_idx on public.achievements (user_id);

-- ---------------------------------------------------------------- RLS
alter table public.item_definitions enable row level security;
alter table public.inventory_items enable row level security;
alter table public.adventures enable row level security;
alter table public.achievements enable row level security;

revoke all on public.item_definitions, public.inventory_items, public.adventures,
  public.achievements from anon, authenticated;
grant select on public.item_definitions, public.inventory_items, public.achievements
  to authenticated;
-- The outcome is fixed at the start but stays hidden until the pet is back (ADR 0021):
-- clients get every column except it, and read it through adventures_visible.
grant select (id, pet_id, user_id, adventure_id, started_at, ends_at, claimed_at)
  on public.adventures to authenticated;

create policy item_definitions_select_enabled on public.item_definitions
  for select to authenticated using (enabled);
create policy inventory_items_select_own on public.inventory_items
  for select to authenticated using (user_id = (select auth.uid()));
create policy adventures_select_own on public.adventures
  for select to authenticated using (user_id = (select auth.uid()));
create policy achievements_select_own on public.achievements
  for select to authenticated using (user_id = (select auth.uid()));

-- Own adventures with the outcome only once the pet is back. Runs with the view
-- owner's rights (to read the outcome column), so it filters by auth.uid() itself.
create view public.adventures_visible with (security_barrier) as
  select id, pet_id, user_id, adventure_id, started_at, ends_at, claimed_at,
         case when ends_at <= now() then outcome end as outcome
  from public.adventures
  where user_id = (select auth.uid());
revoke all on public.adventures_visible from public, anon, authenticated;
grant select on public.adventures_visible to authenticated;

-- ---------------------------------------------------------------- helpers
-- Mirrors packages/core levelForXp (level n needs 25 * (n - 1)^2 XP); tested in 90_phase8.
create function public.level_for_xp(p_xp integer) returns integer
language sql immutable set search_path = '' as $$
  select floor(sqrt(greatest(p_xp, 0) / 25.0))::integer + 1;
$$;

-- Raises a domain refusal the API maps to 409 with this code (ProgressRefusal).
create function public.progress_refuse(p_code text) returns void
language plpgsql set search_path = '' as $$
begin
  raise exception '%', p_code using errcode = 'P0422';
end $$;

-- Grants XP (ledger + pets.xp/level) and bumps the pet's state version, so every client
-- refreshes. Returns the updated pet row. Caller holds the pet row lock.
create function public.progress_bump(
  p_user_id uuid, p_pet_id uuid, p_xp integer, p_reason text
) returns public.pets
language plpgsql security definer set search_path = '' as $$
declare
  v public.pets;
begin
  if coalesce(p_xp, 0) > 0 then
    insert into public.pet_experience (pet_id, user_id, amount, reason)
      values (p_pet_id, p_user_id, p_xp, p_reason);
  end if;
  update public.pets set
    xp = xp + coalesce(p_xp, 0),
    level = public.level_for_xp(xp + coalesce(p_xp, 0)),
    state_version = state_version + 1
  where id = p_pet_id and user_id = p_user_id
  returning * into v;
  update public.pet_states set state_version = v.state_version where pet_id = p_pet_id;
  return v;
end $$;

create function public.progress_event(
  p_user_id uuid, p_pet public.pets, p_type text, p_payload jsonb, p_key uuid
) returns void
language sql security definer set search_path = '' as $$
  insert into public.events (type, user_id, pet_id, source, payload, correlation_id,
                             idempotency_key, sensitivity, state_version)
    values (p_type, p_user_id, p_pet.id, 'server', coalesce(p_payload, '{}'), p_key,
            p_key::text, 'low', p_pet.state_version);
$$;

-- ---------------------------------------------------------------- pet commands: evolve
-- Same as phase 2, plus command 'pet.evolve' and patch key 'form'.
create or replace function public.app_commit_pet_command(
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
  if p_command not in ('pet.create', 'pet.hatch', 'pet.feed', 'pet.play', 'pet.sleep', 'pet.wake',
                       'pet.evolve') then
    raise exception 'unknown command' using errcode = '22023';
  end if;
  if jsonb_typeof(coalesce(p_activities, '[]')) <> 'array' or jsonb_typeof(coalesce(p_xp, '[]')) <> 'array'
     or jsonb_typeof(coalesce(p_events, '[]')) <> 'array'
     or exists (select 1 from jsonb_object_keys(coalesce(p_pet_patch, '{}')) k
                where k not in ('stage', 'form', 'level', 'hatched_at', 'last_interaction_at')) then
    raise exception 'invalid payload' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text || p_idempotency_key::text, 0));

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
    if p_command = 'pet.evolve' and exists (
         select 1 from public.adventures a
         where a.pet_id = p_pet_id and a.claimed_at is null and a.ends_at > now()) then
      perform public.progress_refuse('on_adventure');
    end if;
    v_version := v_pet.state_version + 1;
    select coalesce(sum((x ->> 'amount')::integer), 0) into v_xp from jsonb_array_elements(coalesce(p_xp, '[]')) x;
    update public.pets set
      state_version = v_version,
      rules_version = (p_state ->> 'rulesVersion')::integer,
      xp = xp + v_xp,
      stage = case when p_pet_patch ? 'stage' then p_pet_patch ->> 'stage' else stage end,
      form = case when p_pet_patch ? 'form' then p_pet_patch ->> 'form' else form end,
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

-- ---------------------------------------------------------------- progress commands
-- p_command 'item.equip':      {"item_id", "slot"|null}
--           'adventure.start': {"adventure_id", "started_at", "ends_at", "outcome"}
--           'adventure.claim': {}
-- Refusals: P0422 with the ProgressRefusal code as message.
create function public.app_progress_command(
  p_user_id uuid, p_idempotency_key uuid, p_request_hash text, p_command text, p_pet_id uuid,
  p_payload jsonb
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_existing public.command_requests;
  v_pet public.pets;
  v_def public.item_definitions;
  v_item public.inventory_items;
  v_adv public.adventures;
  v_slot text;
  v_level_before integer;
  v_key text;
  v_result jsonb := '{}'::jsonb;
  v_response jsonb;
begin
  if p_user_id is null or p_idempotency_key is null or p_request_hash is null or p_pet_id is null
     or p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'missing argument' using errcode = '22004';
  end if;
  if p_command not in ('item.equip', 'adventure.start', 'adventure.claim') then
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

  select * into v_pet from public.pets where id = p_pet_id and user_id = p_user_id for update;
  if not found then raise exception 'pet not found' using errcode = 'P0404'; end if;

  if p_command = 'item.equip' then
    v_slot := p_payload ->> 'slot';
    select * into v_item from public.inventory_items
      where pet_id = p_pet_id and item_id = p_payload ->> 'item_id' for update;
    if not found then perform public.progress_refuse('not_owned'); end if;
    select * into v_def from public.item_definitions where id = v_item.item_id;
    if v_slot is not null and not (
         (v_def.kind = 'accessory' and v_slot = v_def.slot)
      or (v_def.kind = 'home' and v_slot = 'home')
      or (v_def.kind = 'decoration' and v_slot in ('deco_1', 'deco_2', 'deco_3', 'deco_4', 'deco_5', 'deco_6'))) then
      perform public.progress_refuse('wrong_slot');
    end if;
    -- Whatever sat in the target slot goes back into the bag.
    if v_slot is not null then
      update public.inventory_items set slot = null
        where pet_id = p_pet_id and slot = v_slot and id <> v_item.id;
    end if;
    update public.inventory_items set slot = v_slot where id = v_item.id returning * into v_item;
    if v_def.kind in ('accessory', 'home') then
      v_key := case when v_def.kind = 'home' then 'home' else v_def.slot end;
      update public.pets set appearance =
        case when v_slot is not null then appearance || jsonb_build_object(v_key, v_item.item_id)
             when appearance ->> v_key = v_item.item_id then appearance - v_key
             else appearance end
      where id = p_pet_id;
    end if;
    -- Every change (decorations too) gets a new state version, so clients can order views.
    v_pet := public.progress_bump(p_user_id, p_pet_id, 0, null);
    perform public.progress_event(p_user_id, v_pet, 'pet.appearance.changed',
      jsonb_build_object('itemId', v_item.item_id, 'slot', v_slot), p_idempotency_key);
    v_result := jsonb_build_object('item', to_jsonb(v_item) - 'user_id');

  elsif p_command = 'adventure.start' then
    if v_pet.stage = 'egg' then perform public.progress_refuse('not_hatched'); end if;
    if exists (select 1 from public.adventures where pet_id = p_pet_id and claimed_at is null) then
      perform public.progress_refuse('already_away');
    end if;
    -- The API checked eligibility (asleep, tired) and planned the outcome on this
    -- version; anything committed since then makes it re-check.
    if p_payload ? 'expected_version'
       and (p_payload ->> 'expected_version')::bigint is distinct from v_pet.state_version then
      perform public.progress_refuse('state_changed');
    end if;
    if jsonb_typeof(p_payload -> 'outcome') <> 'object' then
      raise exception 'invalid payload' using errcode = '22023';
    end if;
    insert into public.adventures (pet_id, user_id, adventure_id, started_at, ends_at, outcome)
      values (p_pet_id, p_user_id, p_payload ->> 'adventure_id',
              (p_payload ->> 'started_at')::timestamptz, (p_payload ->> 'ends_at')::timestamptz,
              p_payload -> 'outcome')
      returning * into v_adv;
    update public.pets set adventures_started = adventures_started + 1 where id = p_pet_id;
    -- New state version, so open clients refresh and show the adventure.
    v_pet := public.progress_bump(p_user_id, p_pet_id, 0, null);
    perform public.progress_event(p_user_id, v_pet, 'pet.adventure.started',
      jsonb_build_object('adventureId', v_adv.adventure_id, 'endsAt', v_adv.ends_at), p_idempotency_key);
    v_result := jsonb_build_object('adventure', to_jsonb(v_adv) - 'user_id');

  else -- adventure.claim
    select * into v_adv from public.adventures
      where pet_id = p_pet_id and claimed_at is null for update;
    if not found then perform public.progress_refuse('nothing_to_claim'); end if;
    if v_adv.ends_at > now() then perform public.progress_refuse('not_back_yet'); end if;
    update public.adventures set claimed_at = now() where id = v_adv.id returning * into v_adv;
    if v_adv.outcome ->> 'itemId' is not null then
      insert into public.inventory_items (pet_id, user_id, item_id, source)
        select p_pet_id, p_user_id, d.id, 'adventure'
        from public.item_definitions d where d.id = v_adv.outcome ->> 'itemId'
      on conflict (pet_id, item_id) do nothing;
    end if;
    v_level_before := v_pet.level;
    v_pet := public.progress_bump(p_user_id, p_pet_id,
      least(greatest(coalesce((v_adv.outcome ->> 'xp')::integer, 0), 0), 1000), 'adventure.' || v_adv.adventure_id);
    perform public.progress_event(p_user_id, v_pet, 'pet.adventure.returned',
      jsonb_build_object('adventureId', v_adv.adventure_id), p_idempotency_key);
    if v_pet.level > v_level_before then
      perform public.progress_event(p_user_id, v_pet, 'pet.level.up',
        jsonb_build_object('level', v_pet.level), p_idempotency_key);
    end if;
    -- Retention: collected adventures are kept for 12 months (docs/PRIVACY.md).
    delete from public.adventures
      where pet_id = p_pet_id and claimed_at is not null and claimed_at < now() - interval '12 months';
    v_result := jsonb_build_object('adventure', to_jsonb(v_adv) - 'user_id');
  end if;

  v_response := jsonb_build_object('pet', to_jsonb(v_pet),
    'state', (select to_jsonb(s) from public.pet_states s where s.pet_id = p_pet_id),
    'result', v_result, 'replayed', false);
  return public.command_store(p_user_id, p_idempotency_key, p_command, p_request_hash, v_response);
end $$;

-- ---------------------------------------------------------------- achievements
-- p_unlocks: [{"id", "reward"|null}] reached according to packages/core (the API checks
-- the facts). Idempotent: already unlocked ids are skipped. Returns the newly unlocked ids.
-- Anything new (achievement and reward) gets one new pet state version, so clients can
-- order their progress views (§5.3).
create function public.app_unlock_achievements(p_user_id uuid, p_pet_id uuid, p_unlocks jsonb)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_pet public.pets;
  v_new jsonb := '[]'::jsonb;
  u jsonb;
begin
  if p_user_id is null or p_pet_id is null or jsonb_typeof(coalesce(p_unlocks, 'null')) <> 'array'
     or jsonb_array_length(p_unlocks) > 50 then
    raise exception 'invalid argument' using errcode = '22023';
  end if;
  select * into v_pet from public.pets where id = p_pet_id and user_id = p_user_id for update;
  if not found then raise exception 'pet not found' using errcode = 'P0404'; end if;
  for u in select * from jsonb_array_elements(p_unlocks) loop
    insert into public.achievements (pet_id, user_id, achievement_id)
      values (p_pet_id, p_user_id, u ->> 'id')
    on conflict (pet_id, achievement_id) do nothing;
    if found then
      v_new := v_new || jsonb_build_array(u ->> 'id');
      if u ->> 'reward' is not null then
        insert into public.inventory_items (pet_id, user_id, item_id, source)
          select p_pet_id, p_user_id, d.id, 'achievement'
          from public.item_definitions d where d.id = u ->> 'reward'
        on conflict (pet_id, item_id) do nothing;
      end if;
    end if;
  end loop;
  if jsonb_array_length(v_new) > 0 then
    v_pet := public.progress_bump(p_user_id, p_pet_id, 0, null);
    perform public.progress_event(p_user_id, v_pet, 'pet.achievement.unlocked',
        jsonb_build_object('achievementId', a), gen_random_uuid())
      from jsonb_array_elements_text(v_new) a;
  end if;
  return v_new;
end $$;

-- Facts for achievements (packages/core ProgressFacts), counted on the server.
create function public.app_progress_stats(p_user_id uuid, p_pet_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'feeds', (select count(*) from public.pet_activities
              where pet_id = p_pet_id and user_id = p_user_id and kind = 'eat' and source = 'user'),
    'plays', (select count(*) from public.pet_activities
              where pet_id = p_pet_id and user_id = p_user_id and kind = 'play' and source = 'user'),
    'adventures', (select count(*) from public.adventures
                   where pet_id = p_pet_id and user_id = p_user_id and claimed_at is not null),
    'adventures_started', (select adventures_started from public.pets
                           where id = p_pet_id and user_id = p_user_id),
    'items', (select count(*) from public.inventory_items where pet_id = p_pet_id and user_id = p_user_id),
    'decorations_placed', (select count(*) from public.inventory_items
                           where pet_id = p_pet_id and user_id = p_user_id and slot like 'deco\_%')
  );
$$;

-- ---------------------------------------------------------------- grants
revoke all on function public.level_for_xp(integer) from public, anon, authenticated;
revoke all on function public.progress_refuse(text) from public, anon, authenticated;
revoke all on function public.progress_bump(uuid, uuid, integer, text) from public, anon, authenticated;
revoke all on function public.progress_event(uuid, public.pets, text, jsonb, uuid) from public, anon, authenticated;
revoke all on function public.app_progress_command(uuid, uuid, text, text, uuid, jsonb) from public, anon, authenticated;
revoke all on function public.app_unlock_achievements(uuid, uuid, jsonb) from public, anon, authenticated;
revoke all on function public.app_progress_stats(uuid, uuid) from public, anon, authenticated;
grant execute on function public.app_progress_command(uuid, uuid, text, text, uuid, jsonb) to service_role;
grant execute on function public.app_unlock_achievements(uuid, uuid, jsonb) to service_role;
grant execute on function public.app_progress_stats(uuid, uuid) to service_role;
