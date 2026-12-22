-- Evolution, inventory, adventure and achievement tests for 20261220150000_phase8_progression.sql
-- with two users (P, Q). Run by scripts/db-test.sh. Ends with 'ALL PHASE 8 TESTS PASSED'.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

create or replace function pg_temp.ok(c boolean, msg text) returns void language plpgsql as $$
begin
  if c is not true then raise exception 'FAILED: %', msg; end if;
  raise notice 'ok: %', msg;
end $$;

create or replace function pg_temp.expect_error(p_sql text, p_code text, msg text, p_message text default null)
returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if sqlstate <> p_code or (p_message is not null and sqlerrm <> p_message) then
      raise exception 'FAILED: % (expected % %, got %: %)', msg, p_code, p_message, sqlstate, sqlerrm;
    end if;
    raise notice 'ok: %', msg;
    return;
  end;
  raise exception 'FAILED: % (expected error %)', msg, p_code;
end $$;

create or replace function pg_temp.as_user(p_id uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', p_id::text, false);
  perform set_config('request.jwt.claim.role', 'authenticated', false);
  execute 'set role authenticated';
end $$;

-- Short names for the two pets.
create or replace function pg_temp.equip(p_item text, p_slot text, p_key uuid default gen_random_uuid())
returns jsonb language sql as $$
  select public.app_progress_command('e8e80000-0000-4000-8000-00000000000e', p_key, 'h-' || p_key::text,
    'item.equip', 'e8e8aaaa-0000-4000-8000-00000000000e',
    jsonb_build_object('item_id', p_item, 'slot', p_slot));
$$;

grant execute on all functions in schema pg_temp to authenticated, anon, service_role;

set client_min_messages = notice;

insert into auth.users (id, email) values
  ('e8e80000-0000-4000-8000-00000000000e', 'p@example.test'),
  ('f8f80000-0000-4000-8000-00000000000f', 'q@example.test');
select public.app_commit_pet_command('e8e80000-0000-4000-8000-00000000000e', gen_random_uuid(), 'h', 'pet.create',
  'e8e8aaaa-0000-4000-8000-00000000000e', null, '{"name":"Pia","species_id":"pebble"}', null,
  jsonb_build_object('rulesVersion', 1, 'simulatedUntil', '2026-12-20T10:00:00Z'), '[]', '[]', '[]');
select public.app_commit_pet_command('f8f80000-0000-4000-8000-00000000000f', gen_random_uuid(), 'h', 'pet.create',
  'f8f8aaaa-0000-4000-8000-00000000000f', null, '{"name":"Quu","species_id":"puff"}', null,
  jsonb_build_object('rulesVersion', 1, 'simulatedUntil', '2026-12-20T10:00:00Z'), '[]', '[]', '[]');

-- ------------------------------------------------ catalogue, species, level helper
select pg_temp.ok((select count(*) = 3 from public.pet_species where id in ('sprout', 'pebble', 'puff')),
                  'three species are seeded');
select pg_temp.ok((select count(*) = 16 from public.item_definitions), 'sixteen catalogue items are seeded');
select pg_temp.ok(public.level_for_xp(0) = 1 and public.level_for_xp(24) = 1 and public.level_for_xp(25) = 2
                  and public.level_for_xp(99) = 2 and public.level_for_xp(100) = 3 and public.level_for_xp(225) = 4,
                  'level_for_xp matches the core curve');

-- ------------------------------------------------ stages and form
select pg_temp.expect_error($$update public.pets set stage = 'elder' where id = 'e8e8aaaa-0000-4000-8000-00000000000e'$$,
  '23514', 'unknown stages are rejected');
select pg_temp.expect_error($$update public.pets set form = 'bright' where id = 'e8e8aaaa-0000-4000-8000-00000000000e'$$,
  '23514', 'only adults have a form');
select public.app_commit_pet_command('e8e80000-0000-4000-8000-00000000000e', 'e8000000-0000-4000-8000-000000000001', 'hatch',
  'pet.hatch', 'e8e8aaaa-0000-4000-8000-00000000000e', 1, null,
  '{"stage":"baby","level":1,"hatched_at":"2026-12-10T10:00:00Z"}',
  jsonb_build_object('rulesVersion', 1, 'simulatedUntil', '2026-12-20T10:00:00Z'), '[]',
  '[{"amount":10,"reason":"pet.hatch"}]', '[{"type":"pet.hatched","payload":{}}]');
select public.app_commit_pet_command('e8e80000-0000-4000-8000-00000000000e', 'e8000000-0000-4000-8000-000000000002', 'ev1',
  'pet.evolve', 'e8e8aaaa-0000-4000-8000-00000000000e', 2, null, '{"stage":"child","level":2}',
  jsonb_build_object('rulesVersion', 1, 'simulatedUntil', '2026-12-20T10:00:00Z'), '[]',
  '[{"amount":20,"reason":"pet.evolve"}]', '[{"type":"pet.evolved","payload":{"stage":"child"}}]');
select public.app_commit_pet_command('e8e80000-0000-4000-8000-00000000000e', 'e8000000-0000-4000-8000-000000000003', 'ev2',
  'pet.evolve', 'e8e8aaaa-0000-4000-8000-00000000000e', 3, null, '{"stage":"adult","form":"wild","level":3}',
  jsonb_build_object('rulesVersion', 1, 'simulatedUntil', '2026-12-20T10:00:00Z'), '[]',
  '[{"amount":40,"reason":"pet.evolve"}]', '[{"type":"pet.evolved","payload":{"stage":"adult","form":"wild"}}]');
select pg_temp.ok((select stage = 'adult' and form = 'wild' and xp = 70 and state_version = 4
                   from public.pets where id = 'e8e8aaaa-0000-4000-8000-00000000000e'),
                  'pet.evolve stores stage, form and XP');
select pg_temp.ok((select count(*) = 2 from public.events where pet_id = 'e8e8aaaa-0000-4000-8000-00000000000e'
                   and type = 'pet.evolved'), 'evolutions are events');

-- ------------------------------------------------ achievements grant rewards once
select pg_temp.ok(public.app_unlock_achievements('e8e80000-0000-4000-8000-00000000000e',
  'e8e8aaaa-0000-4000-8000-00000000000e',
  '[{"id":"first_steps","reward":"home_nest"},{"id":"growing_up","reward":"party_hat"},{"id":"good_appetite","reward":null}]')
  = '["first_steps","growing_up","good_appetite"]', 'achievements unlock');
select pg_temp.ok(public.app_unlock_achievements('e8e80000-0000-4000-8000-00000000000e',
  'e8e8aaaa-0000-4000-8000-00000000000e', '[{"id":"first_steps","reward":"home_nest"}]') = '[]',
  'unlocking again changes nothing');
select pg_temp.ok((select state_version = 5 from public.pets where id = 'e8e8aaaa-0000-4000-8000-00000000000e'),
                  'new achievements bump the state version once, repeats do not');
select pg_temp.ok((select count(*) = 3 from public.events where pet_id = 'e8e8aaaa-0000-4000-8000-00000000000e'
                   and type = 'pet.achievement.unlocked' and state_version = 5), 'one event per achievement');
select pg_temp.ok((select count(*) = 2 from public.inventory_items where pet_id = 'e8e8aaaa-0000-4000-8000-00000000000e'
                   and source = 'achievement'), 'rewards land in the inventory once');
select pg_temp.expect_error($$select public.app_unlock_achievements('e8e80000-0000-4000-8000-00000000000e',
  'f8f8aaaa-0000-4000-8000-00000000000f', '[{"id":"first_steps","reward":"home_nest"}]')$$, 'P0404',
  'nobody unlocks achievements for a foreign pet');

-- ------------------------------------------------ equip
select pg_temp.equip('party_hat', 'head', 'e8000000-0000-4000-8000-000000000010');
select pg_temp.ok((select appearance = '{"head":"party_hat"}' and state_version = 6
                   from public.pets where id = 'e8e8aaaa-0000-4000-8000-00000000000e'),
                  'wearing a hat updates the appearance and the state version');
select pg_temp.ok((pg_temp.equip('party_hat', 'head', 'e8000000-0000-4000-8000-000000000010') ->> 'replayed')::boolean,
                  'item.equip replays');
select pg_temp.expect_error($$select pg_temp.equip('party_hat', 'neck')$$, 'P0422', 'hats do not go on the neck', 'wrong_slot');
select pg_temp.expect_error($$select pg_temp.equip('bow_tie', 'neck')$$, 'P0422', 'unowned items cannot be worn', 'not_owned');
select pg_temp.expect_error($$select pg_temp.equip('home_nest', 'deco_1')$$, 'P0422', 'a home is not a decoration', 'wrong_slot');
select pg_temp.equip('home_nest', 'home');
select pg_temp.ok((select appearance = '{"head":"party_hat","home":"home_nest"}'
                   from public.pets where id = 'e8e8aaaa-0000-4000-8000-00000000000e'), 'home theme is part of the appearance');
select pg_temp.equip('party_hat', null);
select pg_temp.ok((select appearance = '{"home":"home_nest"}' from public.pets
                   where id = 'e8e8aaaa-0000-4000-8000-00000000000e'), 'taking the hat off clears it');

-- ------------------------------------------------ adventures
select pg_temp.expect_error($$select public.app_progress_command('e8e80000-0000-4000-8000-00000000000e', gen_random_uuid(),
  'c', 'adventure.claim', 'e8e8aaaa-0000-4000-8000-00000000000e', '{}')$$, 'P0422', 'nothing to claim', 'nothing_to_claim');
select pg_temp.expect_error($$select public.app_progress_command('e8e80000-0000-4000-8000-00000000000e', gen_random_uuid(),
  'a0', 'adventure.start', 'e8e8aaaa-0000-4000-8000-00000000000e',
  jsonb_build_object('adventure_id', 'creek', 'started_at', now(), 'ends_at', now() + interval '2 hours',
    'outcome', '{"xp":35}'::jsonb, 'expected_version', 7))$$, 'P0422',
  'a start planned on an older pet state is refused', 'state_changed');
select public.app_progress_command('e8e80000-0000-4000-8000-00000000000e', 'e8000000-0000-4000-8000-000000000020', 'a1',
  'adventure.start', 'e8e8aaaa-0000-4000-8000-00000000000e',
  jsonb_build_object('adventure_id', 'creek', 'started_at', now(), 'ends_at', now() + interval '2 hours',
    'outcome', '{"xp":35,"itemId":"deco_lamp","duplicate":false,"story":"frog_choir"}'::jsonb,
    'expected_version', 8));
select pg_temp.ok((select state_version = 9 and adventures_started = 1 from public.pets
                   where id = 'e8e8aaaa-0000-4000-8000-00000000000e'),
                  'starting an adventure bumps the state version and the lifetime counter');
select pg_temp.ok((select state_version = 9 from public.pet_states
                   where pet_id = 'e8e8aaaa-0000-4000-8000-00000000000e'), 'pet state version follows');
select pg_temp.expect_error($$select public.app_progress_command('e8e80000-0000-4000-8000-00000000000e', gen_random_uuid(),
  's', 'adventure.start', 'e8e8aaaa-0000-4000-8000-00000000000e',
  jsonb_build_object('adventure_id', 'creek', 'started_at', now(), 'ends_at', now() + interval '1 hour',
    'outcome', '{}'::jsonb))$$, 'P0422', 'one adventure at a time', 'already_away');
select pg_temp.expect_error($$select public.app_progress_command('e8e80000-0000-4000-8000-00000000000e', gen_random_uuid(),
  'c', 'adventure.claim', 'e8e8aaaa-0000-4000-8000-00000000000e', '{}')$$, 'P0422', 'not back yet', 'not_back_yet');
select pg_temp.expect_error($$select public.app_commit_pet_command('e8e80000-0000-4000-8000-00000000000e', gen_random_uuid(),
  'ev', 'pet.evolve', 'e8e8aaaa-0000-4000-8000-00000000000e', 9, null, '{"stage":"adult"}',
  jsonb_build_object('rulesVersion', 1, 'simulatedUntil', '2026-12-20T10:00:00Z'), '[]', '[]', '[]')$$,
  'P0422', 'no growing up while away', 'on_adventure');
-- Let time pass: move the adventure into the past.
update public.adventures set started_at = now() - interval '3 hours', ends_at = now() - interval '1 hour'
  where pet_id = 'e8e8aaaa-0000-4000-8000-00000000000e';
select public.app_progress_command('e8e80000-0000-4000-8000-00000000000e', 'e8000000-0000-4000-8000-000000000021', 'c1',
  'adventure.claim', 'e8e8aaaa-0000-4000-8000-00000000000e', '{}');
select pg_temp.ok((select xp = 105 and level = 3 from public.pets where id = 'e8e8aaaa-0000-4000-8000-00000000000e'),
                  'claiming grants the XP and recomputes the level');
select pg_temp.ok((select source = 'adventure' from public.inventory_items
                   where pet_id = 'e8e8aaaa-0000-4000-8000-00000000000e' and item_id = 'deco_lamp'), 'the find is in the bag');
select pg_temp.ok((public.app_progress_command('e8e80000-0000-4000-8000-00000000000e', 'e8000000-0000-4000-8000-000000000021',
  'c1', 'adventure.claim', 'e8e8aaaa-0000-4000-8000-00000000000e', '{}') ->> 'replayed')::boolean,
  'a retried claim replays instead of paying twice');
select pg_temp.ok((select count(*) = 1 from public.pet_experience where pet_id = 'e8e8aaaa-0000-4000-8000-00000000000e'
                   and reason = 'adventure.creek'), 'XP is booked once');
select pg_temp.equip('deco_lamp', 'deco_2');
select pg_temp.ok((select state_version = 11 from public.pets where id = 'e8e8aaaa-0000-4000-8000-00000000000e'),
                  'placing a decoration bumps the state version too');
select pg_temp.ok((public.app_progress_stats('e8e80000-0000-4000-8000-00000000000e', 'e8e8aaaa-0000-4000-8000-00000000000e')
                   = '{"feeds":0,"plays":0,"adventures":1,"adventures_started":1,"items":3,"decorations_placed":1}'::jsonb),
                  'stats count adventures, items and placed decorations');
select pg_temp.equip('deco_lamp', 'deco_2');
select pg_temp.expect_error($$select public.app_progress_command('e8e80000-0000-4000-8000-00000000000e', gen_random_uuid(),
  'x', 'item.equip', 'f8f8aaaa-0000-4000-8000-00000000000f', '{"item_id":"deco_lamp","slot":"deco_1"}')$$, 'P0404',
  'P cannot equip on Q''s pet');

-- A second adventure that is still running (its outcome must stay hidden).
select public.app_progress_command('e8e80000-0000-4000-8000-00000000000e', 'e8000000-0000-4000-8000-000000000022', 'a2',
  'adventure.start', 'e8e8aaaa-0000-4000-8000-00000000000e',
  jsonb_build_object('adventure_id', 'meadow_walk', 'started_at', now(), 'ends_at', now() + interval '30 minutes',
    'outcome', '{"xp":12,"itemId":null,"duplicate":false,"story":"kite"}'::jsonb));

-- ------------------------------------------------ RLS
select pg_temp.as_user('f8f80000-0000-4000-8000-00000000000f');
select pg_temp.ok((select count(*) = 0 from public.adventures_visible), 'Q sees none of P''s adventures in the view');
select pg_temp.ok((select count(*) = 0 from public.inventory_items), 'Q sees none of P''s items');
select pg_temp.ok((select count(*) = 0 from public.adventures), 'Q sees none of P''s adventures');
select pg_temp.ok((select count(*) = 0 from public.achievements), 'Q sees none of P''s achievements');
select pg_temp.ok((select count(*) = 16 from public.item_definitions), 'everyone reads the catalogue');
reset role;
select pg_temp.as_user('e8e80000-0000-4000-8000-00000000000e');
select pg_temp.ok((select count(*) = 3 from public.inventory_items), 'P sees own items');
select pg_temp.ok((select count(*) = 2 from public.adventures), 'P sees own adventures');
select pg_temp.expect_error($$select outcome from public.adventures$$, '42501', 'clients cannot read raw outcomes');
select pg_temp.ok((select outcome is null from public.adventures_visible where adventure_id = 'meadow_walk'),
                  'the outcome of a running adventure stays hidden');
select pg_temp.ok((select outcome ->> 'story' = 'frog_choir' from public.adventures_visible where adventure_id = 'creek'),
                  'the outcome shows once the pet is back');
select pg_temp.expect_error($$update public.inventory_items set slot = 'head'$$, '42501', 'clients cannot move items');
select pg_temp.expect_error($$insert into public.inventory_items (pet_id, user_id, item_id, source)
  values ('e8e8aaaa-0000-4000-8000-00000000000e', 'e8e80000-0000-4000-8000-00000000000e', 'bow_tie', 'adventure')$$,
  '42501', 'clients cannot grant themselves items');
select pg_temp.expect_error($$insert into public.achievements (pet_id, user_id, achievement_id)
  values ('e8e8aaaa-0000-4000-8000-00000000000e', 'e8e80000-0000-4000-8000-00000000000e', 'collector')$$,
  '42501', 'clients cannot unlock achievements');
select pg_temp.expect_error($$update public.adventures set ends_at = now()$$, '42501', 'clients cannot shorten adventures');
select pg_temp.expect_error($$select public.app_progress_command('e8e80000-0000-4000-8000-00000000000e', gen_random_uuid(),
  'x', 'adventure.claim', 'e8e8aaaa-0000-4000-8000-00000000000e', '{}')$$, '42501', 'clients cannot call progress commands');
select pg_temp.expect_error($$insert into public.item_definitions (id, kind, rarity) values ('gold', 'decoration', 'rare')$$,
  '42501', 'clients cannot add catalogue items');
reset role;

-- ------------------------------------------------ deletion
delete from auth.users where id = 'e8e80000-0000-4000-8000-00000000000e';
select pg_temp.ok((select (select count(*) from public.inventory_items where user_id = 'e8e80000-0000-4000-8000-00000000000e')
                        + (select count(*) from public.adventures where user_id = 'e8e80000-0000-4000-8000-00000000000e')
                        + (select count(*) from public.achievements where user_id = 'e8e80000-0000-4000-8000-00000000000e')
                   = 0), 'deletion cascades to every phase 8 table');
select pg_temp.ok((select count(*) = 16 from public.item_definitions), 'the catalogue stays');

do $$ begin raise notice 'ALL PHASE 8 TESTS PASSED'; end $$;
