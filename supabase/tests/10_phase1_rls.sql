-- RLS and command tests for 20261214120000_phase1_foundation.sql with two users.
-- Run by scripts/db-test.sh. Ends with 'ALL PHASE 1 TESTS PASSED'.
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

-- Act as a user: role + JWT claim (what PostgREST does).
create or replace function pg_temp.as_user(p_id uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', p_id::text, false);
  perform set_config('request.jwt.claim.role', 'authenticated', false);
  execute 'set role authenticated';
end $$;
grant execute on all functions in schema pg_temp to authenticated, anon, service_role;

set client_min_messages = notice;

-- Fixtures: two users via the sign-up trigger.
insert into auth.users (id, email, raw_user_meta_data) values
  ('11111111-1111-4111-8111-111111111111', 'a@example.test', '{"locale":"de"}'),
  ('22222222-2222-4222-8222-222222222222', 'b@example.test', '{"locale":"xx"}');

select pg_temp.ok((select count(*) = 2 from public.profiles), 'sign-up trigger creates profiles');
select pg_temp.ok((select locale = 'de' from public.profiles where id = '11111111-1111-4111-8111-111111111111'), 'locale from metadata');
select pg_temp.ok((select locale = 'en' from public.profiles where id = '22222222-2222-4222-8222-222222222222'), 'unsupported locale falls back to en');
select pg_temp.ok((select count(*) = 2 from public.audit_logs where action = 'account.create'), 'sign-up is audited');

insert into public.privacy_preferences (user_id, purpose, granted) values
  ('11111111-1111-4111-8111-111111111111', 'analytics', false),
  ('22222222-2222-4222-8222-222222222222', 'analytics', true);

-- ------------------------------------------------ user A
select pg_temp.as_user('11111111-1111-4111-8111-111111111111');
select pg_temp.ok((select count(*) = 1 from public.profiles), 'A sees exactly one profile');
select pg_temp.ok((select id = '11111111-1111-4111-8111-111111111111' from public.profiles), 'A sees only own profile');
select pg_temp.ok((select count(*) = 1 from public.privacy_preferences), 'A sees only own privacy preferences');
select pg_temp.ok((select bool_and(user_id = '11111111-1111-4111-8111-111111111111') from public.audit_logs), 'A sees only own audit logs');
select pg_temp.ok((select count(*) = 0 from public.profiles where id = '22222222-2222-4222-8222-222222222222'), 'A cannot read B by id');

-- No direct writes (ADR 0010): permission denied (42501).
select pg_temp.expect_error($$update public.profiles set display_name = 'x' where id = '11111111-1111-4111-8111-111111111111'$$, '42501', 'A cannot update own profile directly');
select pg_temp.expect_error($$update public.profiles set display_name = 'x' where id = '22222222-2222-4222-8222-222222222222'$$, '42501', 'A cannot update B profile');
select pg_temp.expect_error($$insert into public.profiles (id) values ('33333333-3333-4333-8333-333333333333')$$, '42501', 'A cannot insert profiles');
select pg_temp.expect_error($$delete from public.profiles$$, '42501', 'A cannot delete profiles');
select pg_temp.expect_error($$insert into public.audit_logs (user_id, action) values ('11111111-1111-4111-8111-111111111111', 'fake.entry')$$, '42501', 'A cannot forge audit logs');
select pg_temp.expect_error($$update public.privacy_preferences set granted = true$$, '42501', 'A cannot change privacy preferences directly');
select pg_temp.expect_error($$select * from public.command_requests$$, '42501', 'A cannot read command requests');
select pg_temp.expect_error($$select public.app_update_profile('11111111-1111-4111-8111-111111111111', gen_random_uuid(), 'h', '{"display_name":"x"}')$$, '42501', 'A cannot call the command function');
select pg_temp.expect_error($$select public.app_record_audit('11111111-1111-4111-8111-111111111111', 'x.y', null, null, null)$$, '42501', 'A cannot call app_record_audit');
reset role;

-- ------------------------------------------------ user B
select pg_temp.as_user('22222222-2222-4222-8222-222222222222');
select pg_temp.ok((select count(*) = 1 from public.profiles where id = '22222222-2222-4222-8222-222222222222'), 'B sees own profile');
select pg_temp.ok((select count(*) = 0 from public.privacy_preferences where user_id = '11111111-1111-4111-8111-111111111111'), 'B cannot read A preferences');
select pg_temp.ok((select count(*) = 0 from public.audit_logs where user_id = '11111111-1111-4111-8111-111111111111'), 'B cannot read A audit logs');
reset role;

-- ------------------------------------------------ anon
set role anon;
select pg_temp.expect_error($$select * from public.profiles$$, '42501', 'anon cannot read profiles');
reset role;

-- ------------------------------------------------ service role command path
set role service_role;
select pg_temp.ok(
  (select (public.app_update_profile('11111111-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'hash1',
     '{"display_name":"Ada","birth_year":1990}') -> 'profile' ->> 'display_name') = 'Ada'),
  'command updates profile');
select pg_temp.ok(
  (select (public.app_update_profile('11111111-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'hash1',
     '{"display_name":"Ada","birth_year":1990}') ->> 'replayed')::boolean),
  'same key and body is replayed');
select pg_temp.expect_error($$select public.app_update_profile('11111111-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'hash2', '{"display_name":"Eve"}')$$, 'P0409', 'same key with different body is a conflict');
select pg_temp.expect_error($$select public.app_update_profile('11111111-1111-4111-8111-111111111111', gen_random_uuid(), 'h', '{"id":"22222222-2222-4222-8222-222222222222"}')$$, '22023', 'patch cannot touch other columns');
select pg_temp.expect_error($$select public.app_update_profile('11111111-1111-4111-8111-111111111111', gen_random_uuid(), 'h', '{"locale":"fr"}')$$, '23514', 'check constraint rejects bad locale');
select pg_temp.expect_error($$select public.app_update_profile('33333333-3333-4333-8333-333333333333', gen_random_uuid(), 'h', '{"locale":"de"}')$$, 'P0404', 'unknown user is rejected');
select pg_temp.ok(
  (select (public.app_update_profile('22222222-2222-4222-8222-222222222222', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'hb1',
     '{"display_name":"Bo","birth_year":1985}') -> 'profile' ->> 'display_name') = 'Bo'), 'B sets optional fields');
select pg_temp.ok(
  (select (public.app_update_profile('22222222-2222-4222-8222-222222222222', 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'hb2',
     '{"display_name":null,"birth_year":null}') -> 'profile') ->> 'birth_year' is null), 'explicit null clears optional fields');
reset role;
select pg_temp.ok((select display_name = 'Ada' and birth_year = 1990 from public.profiles where id = '11111111-1111-4111-8111-111111111111'), 'profile persisted');
select pg_temp.ok((select display_name is null and birth_year is null from public.profiles where id = '22222222-2222-4222-8222-222222222222'), 'B profile cleared, A changes did not touch it');
select pg_temp.ok((select count(*) = 1 from public.audit_logs where action = 'profile.update' and user_id = '11111111-1111-4111-8111-111111111111'), 'one audit entry per command for A (replay not audited twice)');
select pg_temp.ok((select count(*) = 1 from public.command_requests where user_id = '11111111-1111-4111-8111-111111111111'), 'one idempotency record');
insert into public.command_requests (user_id, idempotency_key, command, request_hash, response, created_at, expires_at)
  values ('22222222-2222-4222-8222-222222222222', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'profile.update', 'old', '{}',
          now() - interval '2 days', now() - interval '1 day');
select public.app_update_profile('11111111-1111-4111-8111-111111111111', 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', 'he', '{"locale":"de"}');
select pg_temp.ok((select count(*) = 0 from public.command_requests where expires_at <= now()), 'commands purge expired idempotency records');
select pg_temp.ok((select count(*) = 2 from public.command_requests where user_id = '11111111-1111-4111-8111-111111111111'), 'live idempotency records are kept');

-- ------------------------------------------------ account deletion
delete from auth.users where id = '11111111-1111-4111-8111-111111111111';
select pg_temp.ok((select count(*) = 0 from public.profiles where id = '11111111-1111-4111-8111-111111111111'), 'deletion cascades to profile');
select pg_temp.ok((select count(*) = 0 from public.privacy_preferences where user_id = '11111111-1111-4111-8111-111111111111'), 'deletion cascades to privacy preferences');
select pg_temp.ok((select count(*) = 0 from public.command_requests where user_id = '11111111-1111-4111-8111-111111111111'), 'deletion cascades to command requests');
select pg_temp.ok((select count(*) = 0 from public.audit_logs where user_id = '11111111-1111-4111-8111-111111111111'), 'audit logs lose the user link');
select pg_temp.ok((select count(*) >= 2 from public.audit_logs where user_id is null), 'audit entries are kept anonymised');
select pg_temp.ok((select count(*) = 0 from public.audit_logs where target_id = '11111111-1111-4111-8111-111111111111'), 'audit target ids of the deleted user are cleared');
select pg_temp.ok((select count(*) >= 1 from public.audit_logs where target_id = '22222222-2222-4222-8222-222222222222'), 'other users keep their audit targets');
select pg_temp.ok((select count(*) = 1 from public.profiles), 'B is unaffected by A deletion');

\echo 'ALL PHASE 1 TESTS PASSED'
