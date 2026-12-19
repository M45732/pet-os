-- Capability sync tests for 20261220090000_phase6_mobile.sql with two users (K, L).
-- Run by scripts/db-test.sh. Ends with 'ALL PHASE 6 TESTS PASSED'.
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

create or replace function pg_temp.perm(p_device uuid, p_name text) returns boolean language sql as $$
  select granted from public.device_permissions where device_id = p_device and permission = p_name $$;
grant execute on all functions in schema pg_temp to authenticated, anon, service_role;

set client_min_messages = notice;

insert into auth.users (id, email) values
  ('33330000-0000-4000-8000-00000000000c', 'k@example.test'),
  ('44440000-0000-4000-8000-00000000000d', 'l@example.test');

select public.app_register_device('33330000-0000-4000-8000-00000000000c', gen_random_uuid(), 'r1',
  jsonb_build_object('id', 'c6000000-0000-4000-8000-0000000000c1', 'platform', 'android', 'name', 'Phone',
    'client_version', '0.1.0', 'protocol_version', 1,
    'capabilities', '["render.pet","sensor.device_activity"]'::jsonb,
    'permissions', '[{"permission":"render.pet","granted":true},{"permission":"sensor.device_activity","granted":false}]'::jsonb),
  repeat('c', 64), null);
select public.app_register_device('44440000-0000-4000-8000-00000000000d', gen_random_uuid(), 'r2',
  jsonb_build_object('id', 'd6000000-0000-4000-8000-0000000000d1', 'platform', 'ios', 'name', 'Phone',
    'client_version', '0.1.0', 'protocol_version', 1,
    'capabilities', '["render.pet"]'::jsonb,
    'permissions', '[{"permission":"render.pet","granted":true}]'::jsonb),
  repeat('d', 64), null);

-- ------------------------------------------------ heartbeat without capabilities changes nothing
select public.app_device_heartbeat('33330000-0000-4000-8000-00000000000c', 'c6000000-0000-4000-8000-0000000000c1',
  repeat('c', 64), 1, true, true, null);
select pg_temp.ok((select count(*) = 2 from public.device_capabilities
                   where device_id = 'c6000000-0000-4000-8000-0000000000c1'), 'old clients keep their capabilities');

-- ------------------------------------------------ the user turns the activity sensor on
update public.device_permissions set granted = true
  where device_id = 'c6000000-0000-4000-8000-0000000000c1' and permission = 'sensor.device_activity';

-- ------------------------------------------------ an app update reports widgets and the overlay
select public.app_device_heartbeat('33330000-0000-4000-8000-00000000000c', 'c6000000-0000-4000-8000-0000000000c1',
  repeat('c', 64), 2, true, true, '0.2.0', null, null,
  '["render.pet","render.widget","render.overlay","sensor.device_activity"]'::jsonb, '["render.pet","render.widget"]'::jsonb);
select pg_temp.ok((select count(*) = 4 from public.device_capabilities
                   where device_id = 'c6000000-0000-4000-8000-0000000000c1'), 'new capabilities are stored');
select pg_temp.ok(pg_temp.perm('c6000000-0000-4000-8000-0000000000c1', 'render.widget'), 'default capability is granted');
select pg_temp.ok(not pg_temp.perm('c6000000-0000-4000-8000-0000000000c1', 'render.overlay'), 'overlay starts off');
select pg_temp.ok(pg_temp.perm('c6000000-0000-4000-8000-0000000000c1', 'sensor.device_activity'),
  'a user choice is never changed by a heartbeat');
select pg_temp.ok((select client_version = '0.2.0' from public.devices
                   where id = 'c6000000-0000-4000-8000-0000000000c1'), 'client version follows the app');

-- ------------------------------------------------ the overlay is gone after a downgrade
select public.app_device_heartbeat('33330000-0000-4000-8000-00000000000c', 'c6000000-0000-4000-8000-0000000000c1',
  repeat('c', 64), 3, true, true, null, null, null,
  '["render.pet","render.widget","sensor.device_activity"]'::jsonb, '[]'::jsonb);
select pg_temp.ok((select count(*) = 0 from public.device_capabilities
                   where device_id = 'c6000000-0000-4000-8000-0000000000c1' and capability = 'render.overlay'),
  'unreported capability is removed');
select pg_temp.ok(pg_temp.perm('c6000000-0000-4000-8000-0000000000c1', 'render.overlay') = false,
  'permission row stays as the user''s choice');

-- ------------------------------------------------ invalid input
select pg_temp.expect_error($$select public.app_device_heartbeat('33330000-0000-4000-8000-00000000000c',
  'c6000000-0000-4000-8000-0000000000c1', repeat('c', 64), 4, true, true, null, null, null, '{"a":1}'::jsonb, '[]'::jsonb)$$,
  '22023', 'capabilities must be an array');
select pg_temp.expect_error($$select public.app_device_heartbeat('33330000-0000-4000-8000-00000000000c',
  'c6000000-0000-4000-8000-0000000000c1', repeat('c', 64), 4, true, true, null, null, null,
  (select jsonb_agg('render.x' || i) from generate_series(1, 33) i), '[]'::jsonb)$$,
  '22023', 'at most 32 capabilities');
select pg_temp.expect_error($$select public.app_device_heartbeat('33330000-0000-4000-8000-00000000000c',
  'c6000000-0000-4000-8000-0000000000c1', repeat('c', 64), 4, true, true, null, null, null, '["Bad Name"]'::jsonb, '[]'::jsonb)$$,
  '23514', 'capability names are checked');
select pg_temp.expect_error($$select public.app_device_heartbeat('44440000-0000-4000-8000-00000000000d',
  'c6000000-0000-4000-8000-0000000000c1', repeat('c', 64), 9, true, true, null, null, null, '["render.overlay"]'::jsonb, '[]'::jsonb)$$,
  'P0403', 'L cannot sync capabilities of K''s device');
select pg_temp.ok((select count(*) = 3 from public.device_capabilities
                   where device_id = 'c6000000-0000-4000-8000-0000000000c1'), 'failed calls change nothing');

-- ------------------------------------------------ RLS: still read-only and per user
select pg_temp.as_user('44440000-0000-4000-8000-00000000000d');
select pg_temp.ok((select count(*) = 0 from public.device_capabilities
                   where device_id = 'c6000000-0000-4000-8000-0000000000c1'), 'L does not see K''s capabilities');
select pg_temp.expect_error($$select public.app_device_heartbeat('44440000-0000-4000-8000-00000000000d',
  'd6000000-0000-4000-8000-0000000000d1', repeat('d', 64), 1, true, true, null, null, null, '["render.widget"]'::jsonb,
  '["render.widget"]'::jsonb)$$, '42501', 'clients cannot call the heartbeat function');
reset role;

-- ------------------------------------------------ deletion
delete from auth.users where id = '33330000-0000-4000-8000-00000000000c';
select pg_temp.ok((select count(*) = 0 from public.device_capabilities
                   where user_id = '33330000-0000-4000-8000-00000000000c'), 'deletion cascades to capabilities');

do $$ begin raise notice 'ALL PHASE 6 TESTS PASSED'; end $$;
