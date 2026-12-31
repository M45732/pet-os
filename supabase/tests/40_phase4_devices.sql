-- RLS, command, heartbeat and realtime tests for 20261219120000_phase4_devices.sql with two
-- users (E, F). Run by scripts/db-test.sh. Ends with 'ALL PHASE 4 TESTS PASSED'.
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

create or replace function pg_temp.device(p_id text, p_platform text) returns jsonb language sql as $$
  select jsonb_build_object('id', p_id, 'platform', p_platform, 'name', 'Device ' || p_platform,
    'client_version', '0.1.0', 'protocol_version', 1,
    'capabilities', '["render.pet","sensor.device_activity"]'::jsonb,
    'permissions', '[{"permission":"render.pet","granted":true},{"permission":"sensor.device_activity","granted":false}]'::jsonb) $$;

create or replace function pg_temp.state(p_primary text, p_manual text, p_version int) returns jsonb language sql as $$
  select jsonb_build_object('primary_device_id', p_primary, 'manual_device_id', p_manual, 'reason', 'first_device',
    'since', '2026-12-19T10:00:00Z', 'version', p_version,
    'last_transition', jsonb_build_object('fromDeviceId', null, 'toDeviceId', p_primary,
                                          'at', '2026-12-19T10:00:00Z', 'reason', 'first_device')) $$;
grant execute on all functions in schema pg_temp to authenticated, anon, service_role;

set client_min_messages = notice;

insert into auth.users (id, email) values
  ('66666666-6666-4666-8666-666666666666', 'e@example.test'),
  ('77777777-7777-4777-8777-777777777777', 'f@example.test');
insert into auth.sessions (id, user_id) values
  ('5e550000-0000-4000-8000-0000000000e1', '66666666-6666-4666-8666-666666666666'),
  ('5e550000-0000-4000-8000-0000000000e2', '66666666-6666-4666-8666-666666666666'),
  ('5e550000-0000-4000-8000-0000000000e3', '66666666-6666-4666-8666-666666666666');
-- E and F get pets (phase 2 path).
select public.app_commit_pet_command('66666666-6666-4666-8666-666666666666', gen_random_uuid(), 'h', 'pet.create',
  'eeeeeeee-0000-4000-8000-00000000000e', null, '{"name":"Eve","species_id":"sprout"}', null,
  jsonb_build_object('rulesVersion', 1, 'simulatedUntil', '2026-12-19T10:00:00Z'), '[]', '[]', '[]');
select public.app_commit_pet_command('77777777-7777-4777-8777-777777777777', gen_random_uuid(), 'h', 'pet.create',
  'ffffffff-0000-4000-8000-00000000000f', null, '{"name":"Fay","species_id":"sprout"}', null,
  jsonb_build_object('rulesVersion', 1, 'simulatedUntil', '2026-12-19T10:00:00Z'), '[]', '[]', '[]');

-- ------------------------------------------------ device.register
select pg_temp.ok(
  (select (public.app_register_device('66666666-6666-4666-8666-666666666666', 'e0000000-0000-4000-8000-000000000001', 'hr1',
     pg_temp.device('e1000000-0000-4000-8000-0000000000a1', 'windows'), repeat('a', 64),
     '5e550000-0000-4000-8000-0000000000e1') -> 'device' ->> 'status') = 'active'),
  'E registers a Windows device');
select pg_temp.ok(
  (select (public.app_register_device('66666666-6666-4666-8666-666666666666', 'e0000000-0000-4000-8000-000000000001', 'hr1',
     pg_temp.device('e1000000-0000-4000-8000-0000000000a1', 'windows'), repeat('a', 64),
     '5e550000-0000-4000-8000-0000000000e1') ->> 'replayed')::boolean),
  'same key and body replays the registration');
select pg_temp.ok(
  (select not (public.app_register_device('66666666-6666-4666-8666-666666666666', 'e0000000-0000-4000-8000-000000000001', 'hr1',
     pg_temp.device('e1000000-0000-4000-8000-0000000000a1', 'windows'), repeat('a', 64), null) -> 'device' ? 'token_hash')),
  'responses never contain the token hash');
select pg_temp.expect_error($$select public.app_register_device('66666666-6666-4666-8666-666666666666',
  'e0000000-0000-4000-8000-000000000001', 'other', pg_temp.device(gen_random_uuid()::text, 'ios'), repeat('b', 64), null)$$,
  'P0409', 'same key with a different body conflicts');
select public.app_register_device('66666666-6666-4666-8666-666666666666', 'e0000000-0000-4000-8000-000000000002', 'hr2',
  pg_temp.device('e1000000-0000-4000-8000-0000000000a2', 'ios'), repeat('b', 64), '5e550000-0000-4000-8000-0000000000e2');
select public.app_register_device('77777777-7777-4777-8777-777777777777', 'f0000000-0000-4000-8000-000000000001', 'hf1',
  pg_temp.device('f1000000-0000-4000-8000-0000000000b1', 'android'), repeat('c', 64), null);
select pg_temp.expect_error($$select public.app_register_device('77777777-7777-4777-8777-777777777777', gen_random_uuid(), 'h',
  pg_temp.device(gen_random_uuid()::text, 'toaster'), repeat('d', 64), null)$$, '23514', 'unknown platform is rejected');
select pg_temp.expect_error($$select public.app_register_device('77777777-7777-4777-8777-777777777777', gen_random_uuid(), 'h',
  pg_temp.device(gen_random_uuid()::text, 'web'), 'not-a-hash', null)$$, '23514', 'token hash must be sha256 hex');
select pg_temp.ok((select count(*) = 2 from public.device_capabilities where device_id = 'e1000000-0000-4000-8000-0000000000a1'),
  'capabilities are stored');
select pg_temp.ok((select not granted from public.device_permissions
                   where device_id = 'e1000000-0000-4000-8000-0000000000a1' and permission = 'sensor.device_activity'),
  'sensor permission starts off');
-- device limit
do $$ begin
  for i in 1..19 loop
    perform public.app_register_device('77777777-7777-4777-8777-777777777777', gen_random_uuid(), 'h' || i,
      pg_temp.device(gen_random_uuid()::text, 'web'), repeat('e', 64), null);
  end loop;
end $$;
select pg_temp.expect_error($$select public.app_register_device('77777777-7777-4777-8777-777777777777', gen_random_uuid(), 'h',
  pg_temp.device(gen_random_uuid()::text, 'web'), repeat('e', 64), null)$$, 'P0429', 'at most 20 devices per user');
delete from public.devices where user_id = '77777777-7777-4777-8777-777777777777' and platform = 'web';

-- ------------------------------------------------ heartbeat
select pg_temp.ok(
  (select jsonb_array_length(public.app_device_heartbeat('66666666-6666-4666-8666-666666666666',
     'e1000000-0000-4000-8000-0000000000a1', repeat('a', 64), 1, true, true, null) -> 'devices') = 2),
  'heartbeat returns the user''s devices only');
select pg_temp.ok((select last_seen_at is not null and foreground and last_activity_at is not null and last_seq = 1
                   from public.devices where id = 'e1000000-0000-4000-8000-0000000000a1'), 'heartbeat updates the device');
select pg_temp.expect_error($$select public.app_device_heartbeat('66666666-6666-4666-8666-666666666666',
  'e1000000-0000-4000-8000-0000000000a1', repeat('a', 64), 1, true, true, null)$$, 'P0412', 'replayed heartbeat is rejected');
select pg_temp.expect_error($$select public.app_device_heartbeat('66666666-6666-4666-8666-666666666666',
  'e1000000-0000-4000-8000-0000000000a1', repeat('f', 64), 2, true, true, null)$$, 'P0403', 'wrong token is rejected');
select pg_temp.expect_error($$select public.app_device_heartbeat('77777777-7777-4777-8777-777777777777',
  'e1000000-0000-4000-8000-0000000000a1', repeat('a', 64), 5, true, true, null)$$, 'P0403', 'F cannot beat for E''s device');
select pg_temp.ok(
  (select (public.app_device_heartbeat('66666666-6666-4666-8666-666666666666', 'e1000000-0000-4000-8000-0000000000a2',
     repeat('b', 64), 1, false, false, '0.2.0') ->> 'pet_id') = 'eeeeeeee-0000-4000-8000-00000000000e'),
  'snapshot names the user''s pet');
select pg_temp.ok((select last_activity_at is null and client_version = '0.2.0' from public.devices
                   where id = 'e1000000-0000-4000-8000-0000000000a2'), 'inactive beat leaves activity untouched');
-- The client measured the interaction 90 s ago: activity is dated back, not stamped now.
select public.app_device_heartbeat('66666666-6666-4666-8666-666666666666', 'e1000000-0000-4000-8000-0000000000a2',
  repeat('b', 64), 2, false, true, null, null, 90000);
select pg_temp.ok((select last_activity_at between now() - interval '91 seconds' and now() - interval '89 seconds'
                   from public.devices where id = 'e1000000-0000-4000-8000-0000000000a2'),
  'activity is dated back by activeAgoMs');
-- An older report never moves activity backwards; ages beyond the window are clamped.
select public.app_device_heartbeat('66666666-6666-4666-8666-666666666666', 'e1000000-0000-4000-8000-0000000000a2',
  repeat('b', 64), 3, false, true, null, null, 999999);
select pg_temp.ok((select last_activity_at between now() - interval '91 seconds' and now() - interval '89 seconds'
                   from public.devices where id = 'e1000000-0000-4000-8000-0000000000a2'),
  'older activity reports do not move it backwards');
-- Signed out and in again on the phone: same device token, new auth session e3.
select public.app_device_heartbeat('66666666-6666-4666-8666-666666666666', 'e1000000-0000-4000-8000-0000000000a2',
  repeat('b', 64), 4, false, false, null, '5e550000-0000-4000-8000-0000000000e3');
select pg_temp.ok((select auth_session_id = '5e550000-0000-4000-8000-0000000000e3' from public.devices
                   where id = 'e1000000-0000-4000-8000-0000000000a2'), 'heartbeat records the current auth session');
select public.app_device_heartbeat('66666666-6666-4666-8666-666666666666', 'e1000000-0000-4000-8000-0000000000a2',
  repeat('b', 64), 5, false, false, null);
select pg_temp.ok((select auth_session_id = '5e550000-0000-4000-8000-0000000000e3' from public.devices
                   where id = 'e1000000-0000-4000-8000-0000000000a2'), 'a beat without session keeps the recorded one');

-- ------------------------------------------------ presence commit
select pg_temp.ok(
  (select (public.app_commit_presence('66666666-6666-4666-8666-666666666666', 'eeeeeeee-0000-4000-8000-00000000000e', 0,
     pg_temp.state('e1000000-0000-4000-8000-0000000000a1', null, 1), null, null) -> 'presence' ->> 'version') = '1'),
  'first presence commit');
select pg_temp.expect_error($$select public.app_commit_presence('66666666-6666-4666-8666-666666666666',
  'eeeeeeee-0000-4000-8000-00000000000e', 0, pg_temp.state('e1000000-0000-4000-8000-0000000000a2', null, 1), null, null)$$,
  'P0410', 'stale presence version is rejected');
select pg_temp.expect_error($$select public.app_commit_presence('66666666-6666-4666-8666-666666666666',
  'eeeeeeee-0000-4000-8000-00000000000e', 1, pg_temp.state('e1000000-0000-4000-8000-0000000000a2', null, 5), null, null)$$,
  '22023', 'version must advance by one');
select pg_temp.expect_error($$select public.app_commit_presence('66666666-6666-4666-8666-666666666666',
  'eeeeeeee-0000-4000-8000-00000000000e', 1, pg_temp.state('f1000000-0000-4000-8000-0000000000b1', null, 2), null, null)$$,
  'P0404', 'cannot make another user''s device primary');
select pg_temp.expect_error($$select public.app_commit_presence('77777777-7777-4777-8777-777777777777',
  'eeeeeeee-0000-4000-8000-00000000000e', 0, pg_temp.state(null, null, 1), null, null)$$,
  'P0404', 'cannot commit presence for another user''s pet');
select pg_temp.ok(
  (select (public.app_commit_presence('66666666-6666-4666-8666-666666666666', 'eeeeeeee-0000-4000-8000-00000000000e', 1,
     pg_temp.state('e1000000-0000-4000-8000-0000000000a2', 'e1000000-0000-4000-8000-0000000000a2', 2),
     'e0000000-0000-4000-8000-000000000003', 'hs1') -> 'presence' ->> 'manual_device_id') = 'e1000000-0000-4000-8000-0000000000a2'),
  'manual select commits');
select pg_temp.ok(
  (select (public.app_commit_presence('66666666-6666-4666-8666-666666666666', 'eeeeeeee-0000-4000-8000-00000000000e', 1,
     pg_temp.state('e1000000-0000-4000-8000-0000000000a2', 'e1000000-0000-4000-8000-0000000000a2', 2),
     'e0000000-0000-4000-8000-000000000003', 'hs1') ->> 'replayed')::boolean),
  'manual select replays with the same key');
select pg_temp.ok((select count(*) = 2 from public.events where type = 'device.presence.changed'
                   and pet_id = 'eeeeeeee-0000-4000-8000-00000000000e'), 'each presence change is an event');
select pg_temp.ok((select (payload ->> 'presenceVersion') = '2' and (payload ->> 'stateVersion') = '0'
                   from realtime.messages where topic = 'pet:eeeeeeee-0000-4000-8000-00000000000e'
                   and event = 'device.presence.changed' order by id desc limit 1),
  'presence change is broadcast with presenceVersion');

-- ------------------------------------------------ device.update
select pg_temp.ok(
  (select (public.app_update_device('66666666-6666-4666-8666-666666666666', 'e0000000-0000-4000-8000-000000000004', 'hu1',
     'e1000000-0000-4000-8000-0000000000a1', '{"name":"Desk","priority":80}',
     '[{"permission":"sensor.device_activity","granted":true}]') -> 'device' ->> 'name') = 'Desk'),
  'rename, priority and permission update');
select pg_temp.ok((select granted from public.device_permissions where device_id = 'e1000000-0000-4000-8000-0000000000a1'
                   and permission = 'sensor.device_activity'), 'permission granted');
select pg_temp.expect_error($$select public.app_update_device('66666666-6666-4666-8666-666666666666', gen_random_uuid(), 'h',
  'e1000000-0000-4000-8000-0000000000a1', '{}', '[{"permission":"input.voice","granted":true}]')$$, '22023',
  'permission without reported capability is rejected');
select pg_temp.expect_error($$select public.app_update_device('66666666-6666-4666-8666-666666666666', gen_random_uuid(), 'h',
  'e1000000-0000-4000-8000-0000000000a1', '{"token_hash":"x"}', '[]')$$, '22023', 'patch cannot touch the token');
select pg_temp.expect_error($$select public.app_update_device('77777777-7777-4777-8777-777777777777', gen_random_uuid(), 'h',
  'e1000000-0000-4000-8000-0000000000a1', '{"status":"disabled"}', '[]')$$, 'P0404', 'F cannot update E''s device');

-- ------------------------------------------------ RLS as E
select pg_temp.as_user('66666666-6666-4666-8666-666666666666');
select pg_temp.ok((select count(*) = 2 and bool_and(user_id = '66666666-6666-4666-8666-666666666666') from public.devices),
  'E sees only own devices');
select pg_temp.expect_error($$select token_hash from public.devices$$, '42501', 'E cannot read token hashes');
select pg_temp.expect_error($$select auth_session_id from public.devices$$, '42501', 'E cannot read session ids');
select pg_temp.ok((select bool_and(user_id = '66666666-6666-4666-8666-666666666666') from public.device_capabilities),
  'E sees only own capabilities');
select pg_temp.ok((select bool_and(user_id = '66666666-6666-4666-8666-666666666666') from public.device_permissions),
  'E sees only own permissions');
select pg_temp.ok((select count(*) = 1 from public.presence_sessions), 'E sees own presence');
select pg_temp.expect_error($$update public.devices set status = 'disabled'$$, '42501', 'E cannot write devices directly');
select pg_temp.expect_error($$update public.device_permissions set granted = true$$, '42501', 'E cannot grant permissions directly');
select pg_temp.expect_error($$update public.presence_sessions set primary_device_id = null$$, '42501', 'E cannot move the pet directly');
select pg_temp.expect_error($$select public.app_device_heartbeat('66666666-6666-4666-8666-666666666666',
  'e1000000-0000-4000-8000-0000000000a1', repeat('a', 64), 9, true, true, null)$$, '42501', 'E cannot call the heartbeat function');
select pg_temp.expect_error($$select public.presence_snapshot('77777777-7777-4777-8777-777777777777')$$, '42501',
  'E cannot read snapshots of others');
reset role;
select pg_temp.as_user('77777777-7777-4777-8777-777777777777');
select pg_temp.ok((select count(*) = 1 from public.devices), 'F sees only own device');
select pg_temp.ok((select count(*) = 0 from public.presence_sessions), 'F sees no presence of E');
select pg_temp.ok((select count(*) = 0 from public.device_permissions where user_id <> '77777777-7777-4777-8777-777777777777'),
  'F sees none of E''s permissions');
reset role;

-- ------------------------------------------------ sign-in code eligibility (ADR 0030)
insert into auth.sessions (id, user_id) values
  ('5e550000-0000-4000-8000-0000000000f1', '77777777-7777-4777-8777-777777777777');
select public.app_register_device('77777777-7777-4777-8777-777777777777', gen_random_uuid(), 'hc',
  pg_temp.device('f1000000-0000-4000-8000-0000000000c1', 'web'), repeat('c', 64), '5e550000-0000-4000-8000-0000000000f1');
select pg_temp.ok(public.app_can_create_sign_in_code('77777777-7777-4777-8777-777777777777',
  '5e550000-0000-4000-8000-0000000000f1'), 'a web session may create a sign-in code');
select pg_temp.ok(not public.app_can_create_sign_in_code('66666666-6666-4666-8666-666666666666',
  '5e550000-0000-4000-8000-0000000000e3'), 'the session of a paired app may not');
select pg_temp.ok(not public.app_can_create_sign_in_code('66666666-6666-4666-8666-666666666666', null),
  'a request without a session may not');
select pg_temp.as_user('66666666-6666-4666-8666-666666666666');
select pg_temp.expect_error($$select public.app_can_create_sign_in_code('66666666-6666-4666-8666-666666666666',
  '5e550000-0000-4000-8000-0000000000e1')$$, '42501', 'clients cannot call the eligibility check');
reset role;
delete from public.devices where id = 'f1000000-0000-4000-8000-0000000000c1';

-- ------------------------------------------------ device.revoke (unpair)
select pg_temp.expect_error($$select public.app_revoke_device('77777777-7777-4777-8777-777777777777', gen_random_uuid(), 'h',
  'e1000000-0000-4000-8000-0000000000a2')$$, 'P0404', 'F cannot unpair E''s device');
select pg_temp.ok(
  (select (public.app_revoke_device('66666666-6666-4666-8666-666666666666', 'e0000000-0000-4000-8000-000000000005', 'hv1',
     'e1000000-0000-4000-8000-0000000000a2') ->> 'revoked')::boolean),
  'E unpairs the phone');
select pg_temp.ok((select (public.app_revoke_device('66666666-6666-4666-8666-666666666666', 'e0000000-0000-4000-8000-000000000005', 'hv1',
     'e1000000-0000-4000-8000-0000000000a2') ->> 'replayed')::boolean), 'unpair replays');
select pg_temp.ok((select count(*) = 0 from auth.sessions where id = '5e550000-0000-4000-8000-0000000000e3'),
  'unpair deletes the auth session the device uses now');
select pg_temp.ok(not public.app_can_create_sign_in_code('66666666-6666-4666-8666-666666666666',
  '5e550000-0000-4000-8000-0000000000e3'), 'an unpaired app cannot create a sign-in code with its old token');
select pg_temp.ok((select count(*) = 1 from auth.sessions where id = '5e550000-0000-4000-8000-0000000000e1'),
  'other sessions stay');
select pg_temp.ok((select count(*) = 0 from public.device_permissions where device_id = 'e1000000-0000-4000-8000-0000000000a2'),
  'unpair removes permissions');
select pg_temp.ok((select primary_device_id is null and manual_device_id is null from public.presence_sessions
                   where pet_id = 'eeeeeeee-0000-4000-8000-00000000000e'), 'unpair clears presence references');
select pg_temp.expect_error($$select public.app_device_heartbeat('66666666-6666-4666-8666-666666666666',
  'e1000000-0000-4000-8000-0000000000a2', repeat('b', 64), 99, true, true, null)$$, 'P0403', 'unpaired device can no longer beat');
select pg_temp.ok((select count(*) = 1 from public.audit_logs where action = 'device.revoke'
                   and target_id = 'e1000000-0000-4000-8000-0000000000a2'), 'unpair is audited');

-- ------------------------------------------------ account deletion
delete from auth.users where id = '66666666-6666-4666-8666-666666666666';
select pg_temp.ok((select count(*) = 0 from public.devices where user_id = '66666666-6666-4666-8666-666666666666'), 'deletion cascades to devices');
select pg_temp.ok((select count(*) = 0 from public.device_capabilities where user_id = '66666666-6666-4666-8666-666666666666'), 'deletion cascades to capabilities');
select pg_temp.ok((select count(*) = 0 from public.device_permissions where user_id = '66666666-6666-4666-8666-666666666666'), 'deletion cascades to permissions');
select pg_temp.ok((select count(*) = 0 from public.presence_sessions where user_id = '66666666-6666-4666-8666-666666666666'), 'deletion cascades to presence');
select pg_temp.ok((select count(*) = 1 from public.devices where user_id = '77777777-7777-4777-8777-777777777777'), 'F is unaffected');

select 'ALL PHASE 4 TESTS PASSED' as result;
\echo ALL PHASE 4 TESTS PASSED
