-- RLS, command and realtime tests for 20261214190000_phase2_pets.sql with two users (C, D).
-- Run by scripts/db-test.sh after 10_phase1_rls.sql. Ends with 'ALL PHASE 2 TESTS PASSED'.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

create or replace function pg_temp.ok(c boolean, msg text) returns void language plpgsql as $$
begin
  if c is not true then raise exception 'FAILED: %', msg; end if;
  raise notice 'ok: %', msg;
end $$;

create or replace function pg_temp.expect_error(p_sql text, p_code text, msg text) returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if sqlstate <> p_code then
      raise exception 'FAILED: % (expected %, got %: %)', msg, p_code, sqlstate, sqlerrm;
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

-- Life state JSON as the API sends it (shape of PetLifeState).
create or replace function pg_temp.state(p_mode text, p_until text) returns jsonb language sql as $$
  select jsonb_build_object(
    'rulesVersion', 1, 'mode', p_mode, 'activity', case when p_mode = 'egg' then 'egg' else 'idle' end,
    'activitySince', p_until, 'simulatedUntil', p_until, 'lastInteractionAt', null,
    'needs', jsonb_build_object('satiety', 80, 'energy', 80, 'joy', 80, 'curiosity', 80, 'social', 80, 'rest', 80),
    'cooldowns', jsonb_build_object('feed', null, 'play', null)) $$;
grant execute on all functions in schema pg_temp to authenticated, anon, service_role;

set client_min_messages = notice;

insert into auth.users (id, email) values
  ('44444444-4444-4444-8444-444444444444', 'c@example.test'),
  ('55555555-5555-4555-8555-555555555555', 'd@example.test');

-- ------------------------------------------------ create (service role path)
select pg_temp.ok(
  (select (public.app_commit_pet_command(
     '44444444-4444-4444-8444-444444444444', 'c0000000-0000-4000-8000-000000000001', 'hc1', 'pet.create',
     'cccccccc-0000-4000-8000-00000000000c', null, '{"name":"Pip","species_id":"sprout"}', null,
     pg_temp.state('egg', '2026-12-14T08:00:00Z'), '[]', '[]', '[{"type":"pet.created","payload":{}}]')
   -> 'pet' ->> 'state_version') = '1'),
  'C creates an egg at state version 1');
select pg_temp.ok(
  (select (public.app_commit_pet_command(
     '44444444-4444-4444-8444-444444444444', 'c0000000-0000-4000-8000-000000000001', 'hc1', 'pet.create',
     'cccccccc-0000-4000-8000-00000000000c', null, '{"name":"Pip","species_id":"sprout"}', null,
     pg_temp.state('egg', '2026-12-14T08:00:00Z'), '[]', '[]', '[{"type":"pet.created","payload":{}}]')
   ->> 'replayed')::boolean),
  'same key and body replays the create');
select pg_temp.expect_error($$select public.app_commit_pet_command(
  '44444444-4444-4444-8444-444444444444', 'c0000000-0000-4000-8000-000000000001', 'other', 'pet.create',
  'cccccccc-0000-4000-8000-00000000000c', null, '{"name":"Pip","species_id":"sprout"}', null,
  pg_temp.state('egg', '2026-12-14T08:00:00Z'), '[]', '[]', '[]')$$, 'P0409', 'same key with a different body conflicts');
select pg_temp.expect_error($$select public.app_commit_pet_command(
  '44444444-4444-4444-8444-444444444444', gen_random_uuid(), 'h', 'pet.create',
  gen_random_uuid(), null, '{"name":"Second","species_id":"sprout"}', null,
  pg_temp.state('egg', '2026-12-14T08:00:00Z'), '[]', '[]', '[]')$$, '23505', 'MVP allows one pet per user');
select pg_temp.expect_error($$select public.app_commit_pet_command(
  '55555555-5555-4555-8555-555555555555', gen_random_uuid(), 'h', 'pet.create',
  gen_random_uuid(), null, '{"name":"Rex","species_id":"dragon"}', null,
  pg_temp.state('egg', '2026-12-14T08:00:00Z'), '[]', '[]', '[]')$$, 'P0404', 'unknown species is rejected');
select pg_temp.expect_error($$select public.app_commit_pet_command(
  '55555555-5555-4555-8555-555555555555', gen_random_uuid(), 'h', 'pet.create',
  gen_random_uuid(), null, '{"name":"","species_id":"sprout"}', null,
  pg_temp.state('egg', '2026-12-14T08:00:00Z'), '[]', '[]', '[]')$$, '23514', 'empty pet name is rejected');
select public.app_commit_pet_command(
  '55555555-5555-4555-8555-555555555555', 'd0000000-0000-4000-8000-000000000001', 'hd1', 'pet.create',
  'dddddddd-0000-4000-8000-00000000000d', null, '{"name":"Dot","species_id":"sprout"}', null,
  pg_temp.state('egg', '2026-12-14T08:00:00Z'), '[]', '[]', '[{"type":"pet.created","payload":{}}]');

-- ------------------------------------------------ actions with optimistic concurrency
select pg_temp.ok(
  (select (public.app_commit_pet_command(
     '44444444-4444-4444-8444-444444444444', 'c0000000-0000-4000-8000-000000000002', 'hc2', 'pet.hatch',
     'cccccccc-0000-4000-8000-00000000000c', 1, null,
     '{"stage":"baby","level":1,"hatched_at":"2026-12-14T08:05:00Z","last_interaction_at":"2026-12-14T08:05:00Z"}',
     pg_temp.state('awake', '2026-12-14T08:00:00Z'),
     '[{"kind":"think","source":"simulated","started_at":"2026-12-14T07:00:00Z","ended_at":null}]',
     '[{"amount":10,"reason":"pet.hatch"}]',
     '[{"type":"pet.hatched","payload":{}}]')
   -> 'pet' ->> 'state_version') = '2'),
  'hatch bumps the state version');
select pg_temp.expect_error($$select public.app_commit_pet_command(
  '44444444-4444-4444-8444-444444444444', gen_random_uuid(), 'h', 'pet.feed',
  'cccccccc-0000-4000-8000-00000000000c', 1, null, '{}', pg_temp.state('awake', '2026-12-14T08:10:00Z'),
  '[]', '[]', '[]')$$, 'P0410', 'stale expected version is rejected');
select pg_temp.expect_error($$select public.app_commit_pet_command(
  '55555555-5555-4555-8555-555555555555', gen_random_uuid(), 'h', 'pet.feed',
  'cccccccc-0000-4000-8000-00000000000c', 2, null, '{}', pg_temp.state('awake', '2026-12-14T08:10:00Z'),
  '[]', '[]', '[]')$$, 'P0404', 'D cannot act on C''s pet');
select pg_temp.expect_error($$select public.app_commit_pet_command(
  '44444444-4444-4444-8444-444444444444', gen_random_uuid(), 'h', 'pet.feed',
  'cccccccc-0000-4000-8000-00000000000c', 2, null, '{"xp":9999}', pg_temp.state('awake', '2026-12-14T08:10:00Z'),
  '[]', '[]', '[]')$$, '22023', 'patch cannot set xp or other columns');
select pg_temp.expect_error($$select public.app_commit_pet_command(
  '44444444-4444-4444-8444-444444444444', gen_random_uuid(), 'h', 'pet.teleport',
  'cccccccc-0000-4000-8000-00000000000c', 2, null, '{}', pg_temp.state('awake', '2026-12-14T08:10:00Z'),
  '[]', '[]', '[]')$$, '22023', 'unknown command is rejected');
select pg_temp.expect_error($$select public.app_commit_pet_command(
  '44444444-4444-4444-8444-444444444444', gen_random_uuid(), 'h', 'pet.feed',
  'cccccccc-0000-4000-8000-00000000000c', 2, null, '{}', pg_temp.state('awake', '2026-12-14T08:10:00Z'),
  '[]', '[{"amount":5000,"reason":"cheat"}]', '[]')$$, '23514', 'XP per entry is bounded');
select public.app_commit_pet_command(
  '44444444-4444-4444-8444-444444444444', 'c0000000-0000-4000-8000-000000000003', 'hc3', 'pet.feed',
  'cccccccc-0000-4000-8000-00000000000c', 2, null, '{"last_interaction_at":"2026-12-14T08:10:00Z"}',
  pg_temp.state('awake', '2026-12-14T08:10:00Z'),
  '[{"kind":"think","source":"simulated","started_at":"2026-12-14T07:00:00Z","ended_at":"2026-12-14T08:10:00Z"},
    {"kind":"eat","source":"user","started_at":"2026-12-14T08:10:00Z","ended_at":null}]',
  '[{"amount":5,"reason":"pet.feed"}]',
  '[{"type":"pet.fed","payload":{}}]');

select pg_temp.ok((select xp = 15 and level = 1 and stage = 'baby' and state_version = 3
                   from public.pets where id = 'cccccccc-0000-4000-8000-00000000000c'), 'pet row sums XP and keeps patch');
select pg_temp.ok((select state_version = 3 and state ->> 'mode' = 'awake'
                   from public.pet_states where pet_id = 'cccccccc-0000-4000-8000-00000000000c'), 'snapshot follows the pet');
select pg_temp.ok((select ended_at = '2026-12-14T08:10:00Z' from public.pet_activities
                   where pet_id = 'cccccccc-0000-4000-8000-00000000000c' and kind = 'think'), 'open episode is closed by upsert');
select pg_temp.ok((select count(*) = 2 from public.pet_activities where pet_id = 'cccccccc-0000-4000-8000-00000000000c'), 'no duplicate episodes');
select pg_temp.ok((select count(*) = 2 and sum(amount) = 15 from public.pet_experience
                   where pet_id = 'cccccccc-0000-4000-8000-00000000000c'), 'XP ledger');
select pg_temp.ok((select state_version = 3 and correlation_id = 'c0000000-0000-4000-8000-000000000003'
                   from public.events where type = 'pet.fed'), 'events carry version and correlation id');
select pg_temp.ok((select count(*) = 1 from public.audit_logs where action = 'pet.create'
                   and user_id = '44444444-4444-4444-8444-444444444444'), 'pet creation is audited');

-- lookup before compute
select pg_temp.ok((select public.app_lookup_command('44444444-4444-4444-8444-444444444444',
                   'c0000000-0000-4000-8000-000000000099', 'x', 'pet.feed') is null), 'unused key: no stored response');
select pg_temp.ok((select (public.app_lookup_command('44444444-4444-4444-8444-444444444444',
                   'c0000000-0000-4000-8000-000000000003', 'hc3', 'pet.feed') ->> 'replayed')::boolean), 'used key: stored response');
select pg_temp.expect_error($$select public.app_lookup_command('44444444-4444-4444-8444-444444444444',
  'c0000000-0000-4000-8000-000000000003', 'hc3', 'pet.play')$$, 'P0409', 'used key with another command conflicts');

-- realtime broadcast
select pg_temp.ok((select count(*) = 3 from realtime.messages
                   where topic = 'pet:cccccccc-0000-4000-8000-00000000000c' and extension = 'broadcast'),
                  'every pet event is broadcast on pet:<id>');
select pg_temp.ok((select payload ->> 'stateVersion' = '3' and not (payload ? 'payload')
                   from realtime.messages where event = 'pet.fed'), 'broadcast carries only a minimal hint');

-- ------------------------------------------------ RLS as C
select pg_temp.as_user('44444444-4444-4444-8444-444444444444');
select pg_temp.ok((select count(*) >= 1 from public.pet_species where id = 'sprout'), 'C sees the species catalogue');
select pg_temp.ok((select count(*) = 1 and bool_and(user_id = '44444444-4444-4444-8444-444444444444') from public.pets), 'C sees only own pet');
select pg_temp.ok((select count(*) = 1 from public.pet_states), 'C sees only own snapshot');
select pg_temp.ok((select bool_and(user_id = '44444444-4444-4444-8444-444444444444') from public.pet_activities), 'C sees only own activities');
select pg_temp.ok((select bool_and(user_id = '44444444-4444-4444-8444-444444444444') from public.pet_experience), 'C sees only own XP');
select pg_temp.ok((select count(*) >= 3 and bool_and(user_id = '44444444-4444-4444-8444-444444444444') from public.events), 'C sees only own events');
select pg_temp.ok((select count(*) = 0 from public.pets where id = 'dddddddd-0000-4000-8000-00000000000d'), 'C cannot read D''s pet by id');
select pg_temp.expect_error($$update public.pets set xp = 9999$$, '42501', 'C cannot write pets directly');
select pg_temp.expect_error($$update public.pet_states set state = '{}'$$, '42501', 'C cannot write snapshots directly');
select pg_temp.expect_error($$insert into public.pet_experience (pet_id, user_id, amount, reason) values
  ('cccccccc-0000-4000-8000-00000000000c', '44444444-4444-4444-8444-444444444444', 100, 'cheat')$$, '42501', 'C cannot grant XP');
select pg_temp.expect_error($$insert into public.events (type, user_id, source, correlation_id) values
  ('pet.fed', '44444444-4444-4444-8444-444444444444', 'client', gen_random_uuid())$$, '42501', 'C cannot forge events');
select pg_temp.expect_error($$select public.app_commit_pet_command('44444444-4444-4444-8444-444444444444', gen_random_uuid(), 'h',
  'pet.feed', 'cccccccc-0000-4000-8000-00000000000c', 3, null, '{}', '{}', '[]', '[]', '[]')$$, '42501', 'C cannot call the commit function');
select pg_temp.expect_error($$select public.app_lookup_command('44444444-4444-4444-8444-444444444444', gen_random_uuid(), 'h', 'pet.feed')$$,
  '42501', 'C cannot call the lookup function');

-- realtime authorization: joining a topic is allowed only for own pets
select set_config('realtime.topic', 'pet:cccccccc-0000-4000-8000-00000000000c', false);
select pg_temp.ok((select count(*) > 0 from realtime.messages), 'C may receive on own pet topic');
select set_config('realtime.topic', 'pet:dddddddd-0000-4000-8000-00000000000d', false);
select pg_temp.ok((select count(*) = 0 from realtime.messages), 'C may not receive on D''s pet topic');
select set_config('realtime.topic', 'room:lobby', false);
select pg_temp.ok((select count(*) = 0 from realtime.messages), 'C may not receive on other topics');
select pg_temp.expect_error($$insert into realtime.messages (topic, extension, event) values
  ('pet:cccccccc-0000-4000-8000-00000000000c', 'broadcast', 'pet.fed')$$, '42501', 'C cannot send on a pet topic');

-- ------------------------------------------------ RLS as D
reset role;
select pg_temp.as_user('55555555-5555-4555-8555-555555555555');
select pg_temp.ok((select count(*) = 1 and bool_and(name = 'Dot') from public.pets), 'D sees only own pet');
select pg_temp.ok((select count(*) = 0 from public.pet_activities), 'D sees none of C''s activities');
select pg_temp.ok((select count(*) = 0 from public.pet_experience), 'D sees none of C''s XP');
select pg_temp.ok((select bool_and(user_id = '55555555-5555-4555-8555-555555555555') from public.events), 'D sees only own events');
reset role;

-- ------------------------------------------------ retention by sensitivity
insert into public.events (type, user_id, pet_id, source, correlation_id, sensitivity, occurred_at) values
  ('pet.fed', '55555555-5555-4555-8555-555555555555', 'dddddddd-0000-4000-8000-00000000000d', 'server', gen_random_uuid(), 'low', now() - interval '13 months'),
  ('pet.fed', '55555555-5555-4555-8555-555555555555', 'dddddddd-0000-4000-8000-00000000000d', 'server', gen_random_uuid(), 'medium', now() - interval '100 days'),
  ('pet.fed', '55555555-5555-4555-8555-555555555555', 'dddddddd-0000-4000-8000-00000000000d', 'server', gen_random_uuid(), 'low', now() - interval '100 days');
select public.app_commit_pet_command(
  '55555555-5555-4555-8555-555555555555', 'd0000000-0000-4000-8000-000000000002', 'hd2', 'pet.hatch',
  'dddddddd-0000-4000-8000-00000000000d', 1, null, '{"stage":"baby"}', pg_temp.state('awake', '2026-12-14T08:00:00Z'),
  '[]', '[{"amount":10,"reason":"pet.hatch"}]', '[{"type":"pet.hatched","payload":{}}]');
select pg_temp.ok((select count(*) = 0 from public.events where occurred_at < now() - interval '12 months'), 'commands purge expired low events');
select pg_temp.ok((select count(*) = 0 from public.events where sensitivity = 'medium' and occurred_at < now() - interval '90 days'), 'commands purge expired medium events');
select pg_temp.ok((select count(*) = 1 from public.events where occurred_at < now() - interval '90 days'), 'low events younger than 12 months are kept');
select pg_temp.ok((select public.app_purge_old_events() = 0), 'purge function finds nothing left');

-- ------------------------------------------------ account deletion
delete from auth.users where id = '44444444-4444-4444-8444-444444444444';
select pg_temp.ok((select count(*) = 0 from public.pets where user_id = '44444444-4444-4444-8444-444444444444'), 'deletion cascades to pets');
select pg_temp.ok((select count(*) = 0 from public.pet_states where user_id = '44444444-4444-4444-8444-444444444444'), 'deletion cascades to snapshots');
select pg_temp.ok((select count(*) = 0 from public.pet_activities where user_id = '44444444-4444-4444-8444-444444444444'), 'deletion cascades to activities');
select pg_temp.ok((select count(*) = 0 from public.pet_experience where user_id = '44444444-4444-4444-8444-444444444444'), 'deletion cascades to XP');
select pg_temp.ok((select count(*) = 0 from public.events where user_id = '44444444-4444-4444-8444-444444444444'), 'deletion cascades to events');
select pg_temp.ok((select count(*) = 1 from public.pets where user_id = '55555555-5555-4555-8555-555555555555'), 'D is unaffected');

select 'ALL PHASE 2 TESTS PASSED' as result;
\echo ALL PHASE 2 TESTS PASSED
