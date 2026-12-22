-- Social and physical-body tests for 20261220210000_phase10_social.sql with three users
-- (A, B, C). Run by scripts/db-test.sh. Ends with 'ALL PHASE 10 TESTS PASSED'.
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
      raise exception 'FAILED: % (expected % %, got %: %)', msg, p_code, coalesce(p_message, ''), sqlstate, sqlerrm;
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

-- Runs a social command with a fresh idempotency key.
create or replace function pg_temp.cmd(p_user uuid, p_command text, p_payload jsonb default '{}')
returns jsonb language sql as $$
  select public.app_social_command(p_user, gen_random_uuid(), 'h', p_command, p_payload);
$$;

grant execute on all functions in schema pg_temp to authenticated, anon, service_role;
set client_min_messages = notice;

insert into auth.users (id, email) values
  ('1a1a0000-0000-4000-8000-0000000000a1', 'a10@example.test'),
  ('1b1b0000-0000-4000-8000-0000000000b1', 'b10@example.test'),
  ('1c1c0000-0000-4000-8000-0000000000c1', 'c10@example.test');

-- Pets for A and B (hatched), C stays without a pet.
select public.app_commit_pet_command(u.id, gen_random_uuid(), 'h', 'pet.create', u.pet, null,
  jsonb_build_object('name', u.name, 'species_id', 'sprout'), null,
  jsonb_build_object('rulesVersion', 1, 'simulatedUntil', '2026-12-20T10:00:00Z'), '[]', '[]', '[]')
from (values ('1a1a0000-0000-4000-8000-0000000000a1'::uuid, '1a1aaaaa-0000-4000-8000-0000000000a1'::uuid, 'Ada'),
             ('1b1b0000-0000-4000-8000-0000000000b1'::uuid, '1b1baaaa-0000-4000-8000-0000000000b1'::uuid, 'Bo')) u(id, pet, name);
select public.app_commit_pet_command(u.id, gen_random_uuid(), 'h', 'pet.hatch', u.pet, 1, null,
  '{"stage":"baby","level":1,"hatched_at":"2026-12-10T10:00:00Z"}',
  jsonb_build_object('rulesVersion', 1, 'simulatedUntil', '2026-12-20T10:00:00Z'), '[]', '[]', '[]')
from (values ('1a1a0000-0000-4000-8000-0000000000a1'::uuid, '1a1aaaaa-0000-4000-8000-0000000000a1'::uuid),
             ('1b1b0000-0000-4000-8000-0000000000b1'::uuid, '1b1baaaa-0000-4000-8000-0000000000b1'::uuid)) u(id, pet);
insert into public.inventory_items (pet_id, user_id, item_id, source) values
  ('1a1aaaaa-0000-4000-8000-0000000000a1', '1a1a0000-0000-4000-8000-0000000000a1', 'scarf', 'adventure'),
  ('1a1aaaaa-0000-4000-8000-0000000000a1', '1a1a0000-0000-4000-8000-0000000000a1', 'beanie', 'adventure'),
  ('1b1baaaa-0000-4000-8000-0000000000b1', '1b1b0000-0000-4000-8000-0000000000b1', 'beanie', 'adventure');

-- ------------------------------------------------ opt-in and codes
select pg_temp.ok((public.app_social_overview('1a1a0000-0000-4000-8000-0000000000a1') -> 'profile') = 'null'::jsonb,
                  'social features are off by default');
select pg_temp.expect_error($$select pg_temp.cmd('1a1a0000-0000-4000-8000-0000000000a1', 'social.rotate_code')$$,
  'P0422', 'commands need social on', 'social_off');
select pg_temp.cmd(u, 'social.enable') from unnest(array['1a1a0000-0000-4000-8000-0000000000a1',
  '1b1b0000-0000-4000-8000-0000000000b1', '1c1c0000-0000-4000-8000-0000000000c1']::uuid[]) u;
select pg_temp.ok((select count(*) = 3 and bool_and(friend_code ~ '^[A-HJ-NP-Z2-9]{8}$')
                   from public.social_profiles where user_id::text like '1_1_0000%'), 'codes are generated');
select pg_temp.ok(length(public.social_new_code(10)) = 10, 'pairing-length codes');
do $$
declare v_old text; v_new text;
begin
  select friend_code into v_old from public.social_profiles where user_id = '1c1c0000-0000-4000-8000-0000000000c1';
  perform pg_temp.cmd('1c1c0000-0000-4000-8000-0000000000c1', 'social.rotate_code');
  select friend_code into v_new from public.social_profiles where user_id = '1c1c0000-0000-4000-8000-0000000000c1';
  perform pg_temp.ok(v_old <> v_new, 'a code can be rotated');
end $$;

-- ------------------------------------------------ friend requests
-- friend.request returns its refusals ({"refused": code}) so the counted attempt commits.
select pg_temp.ok(pg_temp.cmd('1a1a0000-0000-4000-8000-0000000000a1', 'friend.request', '{"code":"ZZZZZZZZ"}')
                  ->> 'refused' = 'code_not_found', 'unknown codes are refused');
select pg_temp.ok(pg_temp.cmd('1a1a0000-0000-4000-8000-0000000000a1', 'friend.request',
                    jsonb_build_object('code', (select friend_code from public.social_profiles
                                                where user_id = '1a1a0000-0000-4000-8000-0000000000a1')))
                  ->> 'refused' = 'code_not_found', 'the own code is refused like an unknown one');
select pg_temp.ok((select count(*) = 2 from public.social_request_attempts
                   where user_id = '1a1a0000-0000-4000-8000-0000000000a1'), 'refused attempts are counted and kept');
select pg_temp.cmd('1a1a0000-0000-4000-8000-0000000000a1', 'friend.request',
  jsonb_build_object('code', (select friend_code from public.social_profiles where user_id = '1b1b0000-0000-4000-8000-0000000000b1')));
select pg_temp.ok(pg_temp.cmd('1a1a0000-0000-4000-8000-0000000000a1', 'friend.request',
                    jsonb_build_object('code', (select friend_code from public.social_profiles
                                                where user_id = '1b1b0000-0000-4000-8000-0000000000b1')))
                  ->> 'refused' = 'request_pending', 'a second request is refused');
select pg_temp.ok((select jsonb_array_length(o -> 'incoming') = 1 and o -> 'incoming' -> 0 -> 'pet' ->> 'name' = 'Ada'
                   from public.app_social_overview('1b1b0000-0000-4000-8000-0000000000b1') o),
                  'the request shows the pet card of the sender');
select pg_temp.expect_error($$select pg_temp.cmd('1a1a0000-0000-4000-8000-0000000000a1', 'friend.accept', '{"user_id":"1b1b0000-0000-4000-8000-0000000000b1"}')$$,
  'P0422', 'the sender cannot accept the own request', 'no_request');
select pg_temp.expect_error($$select pg_temp.cmd('1a1a0000-0000-4000-8000-0000000000a1', 'pet.visit', '{"user_id":"1b1b0000-0000-4000-8000-0000000000b1","kind":"visit","greeting":"wave"}')$$,
  'P0422', 'no visits before the request is accepted', 'not_friends');
select pg_temp.cmd('1b1b0000-0000-4000-8000-0000000000b1', 'friend.accept', '{"user_id":"1a1a0000-0000-4000-8000-0000000000a1"}');
select pg_temp.ok((select status = 'accepted' from public.friendships
                   where user_a = '1a1a0000-0000-4000-8000-0000000000a1'), 'A and B are friends');
-- C asks A; A enters C's code: accepts.
select pg_temp.cmd('1c1c0000-0000-4000-8000-0000000000c1', 'friend.request',
  jsonb_build_object('code', (select friend_code from public.social_profiles where user_id = '1a1a0000-0000-4000-8000-0000000000a1')));
select pg_temp.cmd('1a1a0000-0000-4000-8000-0000000000a1', 'friend.request',
  jsonb_build_object('code', (select friend_code from public.social_profiles where user_id = '1c1c0000-0000-4000-8000-0000000000c1')));
select pg_temp.ok((select status = 'accepted' from public.friendships
                   where user_a = '1a1a0000-0000-4000-8000-0000000000a1' and user_b = '1c1c0000-0000-4000-8000-0000000000c1'),
                  'requests crossing each other become a friendship');
select pg_temp.ok((select (o -> 'friends' -> 0 -> 'pet') = 'null'::jsonb or (o -> 'friends' -> 1 -> 'pet') = 'null'::jsonb
                   from public.app_social_overview('1a1a0000-0000-4000-8000-0000000000a1') o),
                  'a friend without a pet has no card');

-- ------------------------------------------------ the pet card holds no private data
select pg_temp.ok((select (o -> 'friends' -> 0 -> 'pet') ?& array['name', 'speciesId', 'stage', 'form', 'appearance', 'level']
                   and not ((o -> 'friends' -> 0 -> 'pet') ?| array['xp', 'user_id', 'id', 'state'])
                   from public.app_social_overview('1b1b0000-0000-4000-8000-0000000000b1') o),
                  'the pet card has only name, species, stage, form, look and level');

-- ------------------------------------------------ visits, play dates, gifts
select pg_temp.expect_error($$select pg_temp.cmd('1a1a0000-0000-4000-8000-0000000000a1', 'pet.visit', '{"user_id":"1c1c0000-0000-4000-8000-0000000000c1","kind":"visit","greeting":"wave"}')$$,
  'P0422', 'a friend without a pet cannot be visited', 'friend_no_pet');
select pg_temp.cmd('1a1a0000-0000-4000-8000-0000000000a1', 'pet.visit',
  '{"user_id":"1b1b0000-0000-4000-8000-0000000000b1","kind":"play","greeting":"dance","gift_item_id":"scarf"}');
select pg_temp.ok((select xp = 15 from public.pets where id = '1a1aaaaa-0000-4000-8000-0000000000a1')
                  and (select xp = 15 from public.pets where id = '1b1baaaa-0000-4000-8000-0000000000b1'),
                  'a play date gives both pets XP');
select pg_temp.ok(exists (select 1 from public.inventory_items where pet_id = '1b1baaaa-0000-4000-8000-0000000000b1'
                          and item_id = 'scarf' and source = 'gift')
                  and not exists (select 1 from public.inventory_items where pet_id = '1a1aaaaa-0000-4000-8000-0000000000a1'
                                  and item_id = 'scarf'), 'the gift moves to the friend');
select pg_temp.ok((select count(*) = 1 from public.events where user_id = '1b1b0000-0000-4000-8000-0000000000b1'
                   and type = 'social.visit.received'), 'the host gets an event');
select pg_temp.expect_error($$select pg_temp.cmd('1b1b0000-0000-4000-8000-0000000000b1', 'pet.visit', '{"user_id":"1a1a0000-0000-4000-8000-0000000000a1","kind":"play","greeting":"wave"}')$$,
  'P0422', 'one play date per pair and day', 'already_played_today');
select pg_temp.expect_error($$select pg_temp.cmd('1a1a0000-0000-4000-8000-0000000000a1', 'pet.visit', '{"user_id":"1b1b0000-0000-4000-8000-0000000000b1","kind":"visit","greeting":"wave","gift_item_id":"beanie"}')$$,
  'P0422', 'no gift the friend already owns', 'already_owned');
select pg_temp.expect_error($$select pg_temp.cmd('1a1a0000-0000-4000-8000-0000000000a1', 'pet.visit', '{"user_id":"1b1b0000-0000-4000-8000-0000000000b1","kind":"visit","greeting":"wave","gift_item_id":"bow_tie"}')$$,
  'P0422', 'no gift the pet does not own', 'gift_not_owned');
update public.inventory_items set slot = 'head' where pet_id = '1b1baaaa-0000-4000-8000-0000000000b1' and item_id = 'beanie';
select pg_temp.expect_error($$select pg_temp.cmd('1b1b0000-0000-4000-8000-0000000000b1', 'pet.visit', '{"user_id":"1a1a0000-0000-4000-8000-0000000000a1","kind":"visit","greeting":"hug","gift_item_id":"beanie"}')$$,
  'P0422', 'worn items cannot be given', 'gift_equipped');
select pg_temp.expect_error($$select pg_temp.cmd('1b1b0000-0000-4000-8000-0000000000b1', 'pet.visit',
  '{"user_id":"1a1a0000-0000-4000-8000-0000000000a1","kind":"visit","greeting":"hug","expected_version":1}')$$,
  'P0422', 'a visit checked on an older pet version is refused', 'state_changed');
select pg_temp.cmd('1b1b0000-0000-4000-8000-0000000000b1', 'pet.visit',
  '{"user_id":"1a1a0000-0000-4000-8000-0000000000a1","kind":"visit","greeting":"hug"}');
select pg_temp.ok((select (o ->> 'unseen')::int = 1 and jsonb_array_length(o -> 'visits') = 2
                          and o -> 'playedToday' = '["1b1b0000-0000-4000-8000-0000000000b1"]'::jsonb
                   from public.app_social_overview('1a1a0000-0000-4000-8000-0000000000a1') o),
                  'overview lists visits, unseen count and today''s play dates');
select pg_temp.ok((select (o ->> 'unseen')::int = 0 from public.app_social_overview('1a1a0000-0000-4000-8000-0000000000a1') o),
                  'reading marks visits seen');
-- Idempotent replay.
select public.app_social_command('1b1b0000-0000-4000-8000-0000000000b1', '1b100000-0000-4000-8000-000000000001', 'hv',
  'pet.visit', '{"user_id":"1a1a0000-0000-4000-8000-0000000000a1","kind":"visit","greeting":"song"}');
select pg_temp.ok((public.app_social_command('1b1b0000-0000-4000-8000-0000000000b1', '1b100000-0000-4000-8000-000000000001', 'hv',
  'pet.visit', '{"user_id":"1a1a0000-0000-4000-8000-0000000000a1","kind":"visit","greeting":"song"}') ->> 'replayed') = 'true'
  and (select count(*) = 1 from public.pet_visits where greeting = 'song'), 'a retried visit is replayed, not repeated');

-- ------------------------------------------------ RLS: two-user isolation
select pg_temp.as_user('1c1c0000-0000-4000-8000-0000000000c1');
select pg_temp.ok((select count(*) = 0 from public.pet_visits), 'C sees no visits between A and B');
select pg_temp.ok((select count(*) = 1 from public.social_profiles), 'C sees only the own profile');
select pg_temp.ok((select count(*) = 1 from public.friendships), 'C sees only the own friendship');
select pg_temp.ok((select count(*) = 0 from public.social_request_attempts where user_id <> '1c1c0000-0000-4000-8000-0000000000c1'),
                  'C sees no one else''s request attempts');
select pg_temp.expect_error($$delete from public.social_request_attempts$$, '42501', 'clients cannot clear request attempts');
select pg_temp.ok((select count(*) = 0 from public.pets where user_id <> '1c1c0000-0000-4000-8000-0000000000c1'),
                  'friends cannot read each other''s pets directly');
select pg_temp.expect_error($$insert into public.pet_visits (visitor_id, host_id, kind, greeting)
  values ('1c1c0000-0000-4000-8000-0000000000c1', '1a1a0000-0000-4000-8000-0000000000a1', 'visit', 'wave')$$,
  '42501', 'clients cannot write visits');
select pg_temp.expect_error($$update public.social_profiles set friend_code = 'AAAAAAAA'$$, '42501', 'clients cannot change codes');
select pg_temp.expect_error($$select public.app_social_command('1c1c0000-0000-4000-8000-0000000000c1', gen_random_uuid(), 'h', 'social.enable', '{}')$$,
  '42501', 'clients cannot call the command function');
select pg_temp.expect_error($$select snapshot from public.moderation_reports$$, '42501', 'clients cannot read report snapshots');
reset role;
select pg_temp.as_user('1b1b0000-0000-4000-8000-0000000000b1');
select pg_temp.ok((select count(*) = 3 from public.pet_visits), 'B sees the visits B took part in');
select pg_temp.expect_error($$select seen_at from public.pet_visits$$, '42501', 'clients cannot read seen_at directly');
select pg_temp.ok((select bool_and(seen_at is null) from public.pet_visits_visible
                   where visitor_id = '1b1b0000-0000-4000-8000-0000000000b1'),
                  'a visitor never sees when the host read the visit');
select pg_temp.ok((select count(*) = 3 from public.pet_visits_visible), 'the view shows the same own visits');
reset role;
select pg_temp.as_user('1a1a0000-0000-4000-8000-0000000000a1');
select pg_temp.ok((select count(*) >= 3 from public.social_request_attempts), 'A sees the own request attempts');
reset role;

-- ------------------------------------------------ block, report, moderation
select pg_temp.expect_error($$select pg_temp.cmd('1c1c0000-0000-4000-8000-0000000000c1', 'user.block', '{"user_id":"1b1b0000-0000-4000-8000-0000000000b1"}')$$,
  'P0422', 'strangers cannot be blocked (no id probing)', 'not_found');
select pg_temp.cmd('1c1c0000-0000-4000-8000-0000000000c1', 'user.report',
  '{"user_id":"1a1a0000-0000-4000-8000-0000000000a1","reason":"inappropriate_name","note":"rude"}');
select pg_temp.cmd('1b1b0000-0000-4000-8000-0000000000b1', 'user.report',
  '{"user_id":"1a1a0000-0000-4000-8000-0000000000a1","reason":"inappropriate_name"}');
select pg_temp.ok((select snapshot ->> 'petName' = 'Ada' from public.moderation_reports limit 1),
                  'the report keeps what the reporter saw');
select pg_temp.ok(not coalesce((select name_hidden from public.social_restrictions
                                where user_id = '1a1a0000-0000-4000-8000-0000000000a1'), false),
                  'two reports do not hide the name yet');
select pg_temp.cmd('1c1c0000-0000-4000-8000-0000000000c1', 'user.block', '{"user_id":"1a1a0000-0000-4000-8000-0000000000a1"}');
select pg_temp.ok(public.social_friend_status('1a1a0000-0000-4000-8000-0000000000a1', '1c1c0000-0000-4000-8000-0000000000c1') is null,
                  'blocking ends the friendship');
select pg_temp.ok(pg_temp.cmd('1a1a0000-0000-4000-8000-0000000000a1', 'friend.request',
                    jsonb_build_object('code', (select friend_code from public.social_profiles
                                                where user_id = '1c1c0000-0000-4000-8000-0000000000c1')))
                  ->> 'refused' = 'code_not_found', 'a blocked person''s code looks unknown');
select pg_temp.ok(jsonb_array_length(public.app_moderation_queue(10)) = 2, 'the operator sees open reports');
select public.app_moderation_resolve((select id from public.moderation_reports order by created_at limit 1), 'hide_name');
select pg_temp.ok((select (o -> 'friends' -> 0 -> 'pet' -> 'name') = 'null'::jsonb
                   from public.app_social_overview('1b1b0000-0000-4000-8000-0000000000b1') o)
                  and (select count(*) = 0 from public.moderation_reports where status = 'open'),
                  'hiding a name resolves every open report against the user and hides the name from friends');
select public.app_moderation_resolve((select id from public.moderation_reports order by created_at limit 1), 'suspend', 7);
select pg_temp.expect_error($$select pg_temp.cmd('1a1a0000-0000-4000-8000-0000000000a1', 'pet.visit', '{"user_id":"1b1b0000-0000-4000-8000-0000000000b1","kind":"visit","greeting":"wave"}')$$,
  'P0422', 'suspended users cannot visit', 'suspended');
select pg_temp.cmd('1a1a0000-0000-4000-8000-0000000000a1', 'social.disable');
select pg_temp.expect_error($$select pg_temp.cmd('1a1a0000-0000-4000-8000-0000000000a1', 'social.enable')$$,
  'P0422', 'leaving does not end a suspension', 'suspended');
select pg_temp.ok((select suspended_until > now() from public.social_restrictions
                   where user_id = '1a1a0000-0000-4000-8000-0000000000a1'),
                  'the suspension is kept after leaving');
select public.app_moderation_resolve((select id from public.moderation_reports order by created_at limit 1), 'clear');
select pg_temp.ok((select suspended_until is null and not name_hidden from public.social_restrictions
                   where user_id = '1a1a0000-0000-4000-8000-0000000000a1'), 'clear lifts the restrictions');
select pg_temp.ok((select count(*) = 0 from public.friendships where '1a1a0000-0000-4000-8000-0000000000a1' in (user_a, user_b))
                  and (select count(*) = 0 from public.pet_visits where '1a1a0000-0000-4000-8000-0000000000a1' in (visitor_id, host_id)),
                  'leaving removes friendships and visits');

-- Operator pause.
insert into public.system_kill_switches (scope, enabled) values ('social', true)
  on conflict (scope) do update set enabled = true;
select pg_temp.expect_error($$select pg_temp.cmd('1b1b0000-0000-4000-8000-0000000000b1', 'social.rotate_code')$$,
  'P0422', 'the operator can pause social writes', 'social_paused');
select pg_temp.ok((public.app_social_overview('1b1b0000-0000-4000-8000-0000000000b1') ->> 'paused') = 'true',
                  'reads show the pause');
update public.system_kill_switches set enabled = false where scope = 'social';

-- Retention.
update public.moderation_reports set resolved_at = now() - interval '13 months', created_at = now() - interval '14 months';
select pg_temp.ok((public.app_purge_social() ->> 'reports')::int >= 2, 'resolved reports are purged after 12 months');

-- ------------------------------------------------ caps that survive leaving
-- Enabling twice keeps the first code (no retry loop on the own profile).
select pg_temp.cmd('1b1b0000-0000-4000-8000-0000000000b1', 'social.enable');
select pg_temp.ok((select count(*) = 1 from public.social_profiles where user_id = '1b1b0000-0000-4000-8000-0000000000b1'),
                  'enabling again changes nothing');
-- The play reward: B leaves and comes back, befriends A again, and still cannot replay today.
select public.app_moderation_resolve(id, 'clear') from public.moderation_reports where status = 'open';
update public.social_restrictions set suspended_until = null where user_id = '1a1a0000-0000-4000-8000-0000000000a1';
select pg_temp.cmd('1a1a0000-0000-4000-8000-0000000000a1', 'social.enable');
select pg_temp.cmd('1b1b0000-0000-4000-8000-0000000000b1', 'social.disable');
select pg_temp.cmd('1b1b0000-0000-4000-8000-0000000000b1', 'social.enable');
select pg_temp.cmd('1b1b0000-0000-4000-8000-0000000000b1', 'friend.request',
  jsonb_build_object('code', (select friend_code from public.social_profiles where user_id = '1a1a0000-0000-4000-8000-0000000000a1')));
select pg_temp.cmd('1a1a0000-0000-4000-8000-0000000000a1', 'friend.accept', '{"user_id":"1b1b0000-0000-4000-8000-0000000000b1"}');
select pg_temp.expect_error($$select pg_temp.cmd('1b1b0000-0000-4000-8000-0000000000b1', 'pet.visit', '{"user_id":"1a1a0000-0000-4000-8000-0000000000a1","kind":"play","greeting":"wave"}')$$,
  'P0422', 'leaving social does not reset the daily play reward', 'already_played_today');
-- Request attempts: withdrawn or unknown, 20 a day.
insert into public.social_request_attempts (user_id, created_at)
  select '1c1c0000-0000-4000-8000-0000000000c1', now() - interval '1 hour' from generate_series(1, 20);
select pg_temp.expect_error($$select pg_temp.cmd('1c1c0000-0000-4000-8000-0000000000c1', 'friend.request', '{"code":"ZZZZZZZZ"}')$$,
  'P0422', 'the 21st attempt of the day is refused', 'too_many_requests');
update public.social_request_attempts set created_at = now() - interval '3 days';
update public.pet_experience set created_at = now() - interval '3 days' where partner_id is not null;
select public.app_purge_social();
select pg_temp.ok(not exists (select 1 from public.social_request_attempts)
                  and not exists (select 1 from public.pet_experience where partner_id is not null),
                  'attempts and play partners are purged after 2 days');

-- ------------------------------------------------ the friend limit holds on acceptance
insert into auth.users (id, email) values
  ('1e1e0000-0000-4000-8000-0000000000e1', 'e10@example.test'),
  ('1f1f0000-0000-4000-8000-0000000000f1', 'f10@example.test');
select pg_temp.cmd(u, 'social.enable') from unnest(array['1e1e0000-0000-4000-8000-0000000000e1',
  '1f1f0000-0000-4000-8000-0000000000f1']::uuid[]) u;
select pg_temp.cmd('1e1e0000-0000-4000-8000-0000000000e1', 'friend.request',
  jsonb_build_object('code', (select friend_code from public.social_profiles where user_id = '1f1f0000-0000-4000-8000-0000000000f1')));
-- E reaches 200 friends after asking F.
with u as (insert into auth.users (id, email)
           select gen_random_uuid(), 'lim' || i || '@example.test' from generate_series(1, 200) i returning id)
insert into public.friendships (user_a, user_b, requested_by, status, accepted_at)
  select least(u.id, '1e1e0000-0000-4000-8000-0000000000e1'::uuid), greatest(u.id, '1e1e0000-0000-4000-8000-0000000000e1'::uuid),
         u.id, 'accepted', now() from u;
select pg_temp.expect_error($$select pg_temp.cmd('1f1f0000-0000-4000-8000-0000000000f1', 'friend.accept', '{"user_id":"1e1e0000-0000-4000-8000-0000000000e1"}')$$,
  'P0422', 'accepting checks the sender''s limit too', 'friend_limit');
select pg_temp.ok(pg_temp.cmd('1f1f0000-0000-4000-8000-0000000000f1', 'friend.request',
                    jsonb_build_object('code', (select friend_code from public.social_profiles
                                                where user_id = '1e1e0000-0000-4000-8000-0000000000e1')))
                  ->> 'refused' = 'friend_limit', 'entering the code of a full sender is refused too');
-- Automatic name hiding counts friends only: F (pending request, then blocked) does not.
select pg_temp.cmd('1f1f0000-0000-4000-8000-0000000000f1', 'user.block', '{"user_id":"1e1e0000-0000-4000-8000-0000000000e1"}');
select pg_temp.cmd('1f1f0000-0000-4000-8000-0000000000f1', 'user.report',
  '{"user_id":"1e1e0000-0000-4000-8000-0000000000e1","reason":"inappropriate_name"}');
select pg_temp.ok((select not from_friend from public.moderation_reports
                   where reporter_id = '1f1f0000-0000-4000-8000-0000000000f1'), 'a stranger''s report is marked as such');
select pg_temp.cmd(u.id, 'user.report', '{"user_id":"1e1e0000-0000-4000-8000-0000000000e1","reason":"inappropriate_name"}')
  from (select id from auth.users where email like 'lim%@example.test' order by email limit 2) u;
select pg_temp.ok(not coalesce((select name_hidden from public.social_restrictions
                                where user_id = '1e1e0000-0000-4000-8000-0000000000e1'), false),
                  'two friends and a stranger do not hide a name');
select pg_temp.cmd(u.id, 'user.report', '{"user_id":"1e1e0000-0000-4000-8000-0000000000e1","reason":"inappropriate_name"}')
  from (select id from auth.users where email like 'lim%@example.test' order by email offset 2 limit 1) u;
select pg_temp.ok((select name_hidden from public.social_restrictions where user_id = '1e1e0000-0000-4000-8000-0000000000e1'),
                  'three friends hide the name');
delete from auth.users where email like 'lim%@example.test';

-- ------------------------------------------------ physical bodies (ADR 0025)
select public.app_create_device_pairing_code('1b1b0000-0000-4000-8000-0000000000b1', repeat('ab', 32), now() + interval '10 minutes');
select pg_temp.expect_error($$select public.app_create_device_pairing_code('1b1b0000-0000-4000-8000-0000000000b1', repeat('cd', 32), now() + interval '1 hour')$$,
  '22023', 'pairing codes live at most 15 minutes');
select pg_temp.expect_error($$select public.app_device_pair(repeat('ab', 32), '{"id":"1b1bd000-0000-4000-8000-000000000001","platform":"web","name":"x","client_version":"1","protocol_version":1}', repeat('ef', 32))$$,
  '22023', 'pairing registers embedded devices only');
select pg_temp.ok((select (r ->> 'user_id')::uuid = '1b1b0000-0000-4000-8000-0000000000b1'
                   from public.app_device_pair(repeat('ab', 32),
                     '{"id":"1b1bd000-0000-4000-8000-000000000001","platform":"embedded","name":"Shelf body","client_version":"0.1.0","protocol_version":1,"capabilities":["render.pet"],"permissions":[{"permission":"render.pet","granted":true}]}',
                     repeat('ef', 32)) r), 'a body pairs with a code');
select pg_temp.expect_error($$select public.app_device_pair(repeat('ab', 32), '{"id":"1b1bd000-0000-4000-8000-000000000002","platform":"embedded","name":"x","client_version":"1","protocol_version":1}', repeat('ef', 32))$$,
  'P0404', 'a pairing code works once');
select pg_temp.ok(public.app_device_owner('1b1bd000-0000-4000-8000-000000000001', repeat('ef', 32)) = '1b1b0000-0000-4000-8000-0000000000b1',
                  'the device token identifies the owner');
select pg_temp.expect_error($$select public.app_device_owner('1b1bd000-0000-4000-8000-000000000001', repeat('00', 32))$$,
  'P0403', 'a wrong token is refused');
select pg_temp.as_user('1b1b0000-0000-4000-8000-0000000000b1');
select pg_temp.expect_error($$select * from public.device_pairing_codes$$, '42501', 'clients cannot read pairing codes');
select pg_temp.expect_error($$select public.app_device_owner('1b1bd000-0000-4000-8000-000000000001', repeat('ef', 32))$$,
  '42501', 'clients cannot call device auth');
reset role;

-- ------------------------------------------------ deletion
delete from auth.users where id in ('1a1a0000-0000-4000-8000-0000000000a1', '1b1b0000-0000-4000-8000-0000000000b1',
                                    '1c1c0000-0000-4000-8000-0000000000c1', '1e1e0000-0000-4000-8000-0000000000e1',
                                    '1f1f0000-0000-4000-8000-0000000000f1');
select pg_temp.ok((select count(*) = 0 from public.social_profiles where user_id::text like '1_1_0000%')
                  and (select count(*) = 0 from public.friendships where user_a::text like '1_1_0000%')
                  and (select count(*) = 0 from public.user_blocks where user_id::text like '1_1_0000%')
                  and (select count(*) = 0 from public.pet_visits where visitor_id::text like '1_1_0000%')
                  and (select count(*) = 0 from public.social_restrictions where user_id::text like '1_1_0000%')
                  and (select count(*) = 0 from public.device_pairing_codes where user_id::text like '1_1_0000%')
                  and (select count(*) = 0 from public.social_request_attempts where user_id::text like '1_1_0000%'),
                  'account deletion removes all social data and pairing codes');

do $$ begin raise notice 'ALL PHASE 10 TESTS PASSED'; end $$;
