-- Pairing, signed-request replay protection, handoff, claim, result, kill switch,
-- revocation and RLS tests for 20261219200000_phase5b_runner.sql with two users (I, J).
-- Signatures themselves are verified by the API (apps/web runner handlers and their tests).
-- Ends with 'ALL PHASE 5B TESTS PASSED'.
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

grant execute on all functions in schema pg_temp to authenticated, anon, service_role;

set client_min_messages = notice;

insert into auth.users (id, email) values
  ('11110000-0000-4000-8000-00000000000a', 'i@example.test'),
  ('22220000-0000-4000-8000-00000000000b', 'j@example.test');
select public.app_commit_pet_command('11110000-0000-4000-8000-00000000000a', gen_random_uuid(), 'h', 'pet.create',
  'cccc0000-0000-4000-8000-00000000000c', null, '{"name":"Ivy","species_id":"sprout"}', null,
  jsonb_build_object('rulesVersion', 1, 'simulatedUntil', '2026-12-19T10:00:00Z'), '[]', '[]', '[]');

-- ------------------------------------------------ pairing
select public.app_create_pairing_code('11110000-0000-4000-8000-00000000000a', repeat('1', 64), now() + interval '10 minutes');
select pg_temp.expect_error($$select public.app_create_pairing_code('11110000-0000-4000-8000-00000000000a',
  repeat('9', 64), now() + interval '1 hour')$$, '22023', 'pairing codes live at most 15 minutes');
select pg_temp.ok(
  (select (public.app_runner_pair(repeat('1', 64), 'eeee0000-0000-4000-8000-000000000001', repeat('A', 43), 'NAS',
     'personal_remote', '0.1.0') ->> 'user_id') = '11110000-0000-4000-8000-00000000000a'),
  'a runner pairs with a valid code and belongs to the code''s user');
select pg_temp.expect_error($$select public.app_runner_pair(repeat('1', 64), gen_random_uuid(), repeat('B', 43), 'Again',
  'personal_remote', '0.1.0')$$, 'P0404', 'a code works only once');
select public.app_create_pairing_code('11110000-0000-4000-8000-00000000000a', repeat('2', 64), now() + interval '1 second');
select pg_sleep(1.1);
select pg_temp.expect_error($$select public.app_runner_pair(repeat('2', 64), gen_random_uuid(), repeat('C', 43), 'Late',
  'personal_remote', '0.1.0')$$, 'P0404', 'an expired code is rejected');
select pg_temp.expect_error($$select public.app_runner_pair(repeat('3', 64), gen_random_uuid(), repeat('D', 43), 'Guess',
  'personal_remote', '0.1.0')$$, 'P0404', 'an unknown code is rejected the same way');
select pg_temp.ok((select count(*) = 1 from public.audit_logs where action = 'runtime.pair'
                   and user_id = '11110000-0000-4000-8000-00000000000a'), 'pairing is audited');
select pg_temp.ok((select (public.app_runner_lookup('eeee0000-0000-4000-8000-000000000001') ->> 'public_key') = repeat('A', 43)),
  'lookup returns the public key for signature checks');

-- ------------------------------------------------ heartbeat and replay protection
select pg_temp.ok(
  (select (public.app_runner_heartbeat('eeee0000-0000-4000-8000-000000000001', 1000, '0.1.0', '["openrouter"]', false,
     '{}', 90) ->> 'killed')::boolean = false),
  'heartbeat of an active runner');
select pg_temp.ok((select providers = '["openrouter"]' and last_seen_at is not null from public.runtimes
                   where id = 'eeee0000-0000-4000-8000-000000000001'), 'heartbeat records providers and time');
select pg_temp.expect_error($$select public.app_runner_heartbeat('eeee0000-0000-4000-8000-000000000001', 1000, '0.1.0',
  '[]', false, '{}', 90)$$, 'P0412', 'a replayed request sequence is rejected');
select pg_temp.expect_error($$select public.app_runner_heartbeat(gen_random_uuid(), 5000, '0.1.0', '[]', false, '{}', 90)$$,
  'P0403', 'an unknown runtime is rejected');

-- ------------------------------------------------ handoff, claim, result
select public.app_update_ai_settings('11110000-0000-4000-8000-00000000000a',
  '{"provider_mode":"runner","ai_consents":["ai_processing","third_country_transfer"]}');
select public.app_chat_send('11110000-0000-4000-8000-00000000000a', 'c1110000-0000-4000-8000-000000000001', 'hr1',
  'cccc0000-0000-4000-8000-00000000000c', 'Hallo Ivy', 'de', null);
select pg_temp.ok((select jsonb_array_length(public.app_claim_tasks('worker-1', 5, 60)) = 1), 'the worker claims the chat task');
select public.app_task_handoff((select id from public.agent_tasks where user_id = '11110000-0000-4000-8000-00000000000a'
  and type = 'chat.reply'), 'worker-1',
  '{"locale":"de","petName":"Ivy","maxOutputTokens":200,"messages":[{"role":"user","content":"Hallo Ivy"}]}');
select pg_temp.ok((select executor = 'runner' and state = 'pending' and lease_owner is null from public.agent_tasks
                   where user_id = '11110000-0000-4000-8000-00000000000a' and type = 'chat.reply'),
  'the worker hands the task off to the runner');
select pg_temp.ok((select jsonb_array_length(public.app_claim_tasks('worker-1', 5, 60)) = 0),
  'the managed worker never claims runner tasks');
select pg_temp.expect_error($$select public.app_claim_tasks('runtime:eeee0000-0000-4000-8000-000000000001', 5, 60)$$,
  '22023', 'a worker cannot pose as a runtime');

create temp table claim as
  select public.app_runner_claim('eeee0000-0000-4000-8000-000000000001', 2000, 90) as r;
grant select on claim to authenticated;
select pg_temp.ok((select (r -> 'task' -> 'request' ->> 'petName') = 'Ivy' and (r -> 'task' ->> 'nonce') is not null from claim),
  'the runner claims the task with its prompt and a fresh nonce');
select pg_temp.ok((select (public.app_runner_claim('eeee0000-0000-4000-8000-000000000001', 2100, 90) -> 'task') = 'null'::jsonb),
  'one running task per user');
select pg_temp.expect_error(format($$select public.app_runner_task('eeee0000-0000-4000-8000-000000000001', 2200, %L,
  gen_random_uuid())$$, (select r -> 'task' ->> 'id' from claim)), 'P0410', 'a wrong nonce is rejected');
select pg_temp.ok((select (public.app_runner_task('eeee0000-0000-4000-8000-000000000001', 2300,
  (select (r -> 'task' ->> 'id')::uuid from claim), (select (r -> 'task' ->> 'nonce')::uuid from claim)) ->> 'runtime_mode')
  = 'personal_remote'), 'the right nonce is accepted');
select pg_temp.ok((select (public.app_runner_heartbeat('eeee0000-0000-4000-8000-000000000001', 2400, '0.1.0', '["openrouter"]',
  false, array[(select (r -> 'task' ->> 'id')::uuid from claim)], 90) -> 'renewed') = jsonb_build_array(
  (select r -> 'task' ->> 'id' from claim))), 'the heartbeat renews the lease of the running task');
select public.app_complete_task((select (r -> 'task' ->> 'id')::uuid from claim), 'runtime:eeee0000-0000-4000-8000-000000000001',
  '{}', '{"kind":"chat","content":"Hallo zurück!"}', '[]', '[]',
  jsonb_build_object('provider', 'openrouter', 'model', 'own/model', 'runtime_mode', 'personal_remote',
    'auth_type', 'user_api_key', 'input_tokens', 10, 'output_tokens', 5, 'cost_micro_usd', 0, 'outcome', 'ok',
    'started_at', now()));
select pg_temp.ok((select count(*) = 1 from public.chat_messages where user_id = '11110000-0000-4000-8000-00000000000a'
                   and content = 'Hallo zurück!'), 'the runner''s answer reaches the chat');
select pg_temp.ok((select runtime_mode = 'personal_remote' and auth_type = 'user_api_key' and cost_micro_usd = 0
                   from public.agent_runs where user_id = '11110000-0000-4000-8000-00000000000a'),
  'the run is recorded as user-paid on the personal runtime');
select pg_temp.ok((select runner_nonce is null and runner_request is null and state = 'completed' from public.agent_tasks
                   where id = (select (r -> 'task' ->> 'id')::uuid from claim)),
  'a finished task keeps no nonce and no prompt snapshot');
select pg_temp.expect_error(format($$select public.app_runner_task('eeee0000-0000-4000-8000-000000000001', 2500, %L, %L)$$,
  (select r -> 'task' ->> 'id' from claim), (select r -> 'task' ->> 'nonce' from claim)), 'P0410',
  'a completed task cannot be answered twice (nonce is single use)');

-- ------------------------------------------------ tenant isolation
select public.app_create_pairing_code('22220000-0000-4000-8000-00000000000b', repeat('4', 64), now() + interval '10 minutes');
select public.app_runner_pair(repeat('4', 64), 'eeee0000-0000-4000-8000-000000000002', repeat('E', 43), 'J box',
  'personal_local', '0.1.0');
select public.app_chat_send('11110000-0000-4000-8000-00000000000a', 'c1110000-0000-4000-8000-000000000002', 'hr2',
  'cccc0000-0000-4000-8000-00000000000c', 'Bist du da?', 'de', null);
select public.app_claim_tasks('worker-1', 5, 60);
select public.app_task_handoff((select id from public.agent_tasks where user_id = '11110000-0000-4000-8000-00000000000a'
  and state = 'running'), 'worker-1', '{"locale":"de","petName":"Ivy","messages":[]}');
select pg_temp.ok((select (public.app_runner_claim('eeee0000-0000-4000-8000-000000000002', 3000, 90) -> 'task') = 'null'::jsonb),
  'J''s runner never sees I''s tasks');
select pg_temp.expect_error(format($$select public.app_runner_task('eeee0000-0000-4000-8000-000000000002', 3100, %L, %L)$$,
  (select r -> 'task' ->> 'id' from claim), (select r -> 'task' ->> 'nonce' from claim)), 'P0404',
  'J''s runner cannot report on I''s task');

-- ------------------------------------------------ kill switches
create temp table claim2 as
  select public.app_runner_claim('eeee0000-0000-4000-8000-000000000001', 3500, 90) as r;
select pg_temp.ok((select (r -> 'task' -> 'providers') = '["openrouter"]' and (r -> 'task' -> 'peers') = '[]' from claim2),
  'the claim reports the runtime''s providers and its online peers');
select pg_temp.ok((select (r -> 'task' -> 'proactive' ->> 'enabled')::boolean = false
                     and (r -> 'task' -> 'proactive' ->> 'timezone') = 'Europe/Berlin' from claim2),
  'the claim carries the current proactive settings for a last check');
select public.app_update_ai_settings('11110000-0000-4000-8000-00000000000a', '{"kill_runner":true}');
select pg_temp.expect_error(format($$select public.app_runner_task('eeee0000-0000-4000-8000-000000000001', 3600, %L, %L)$$,
  (select r -> 'task' ->> 'id' from claim2), (select r -> 'task' ->> 'nonce' from claim2)), 'P0410',
  'after the runner kill switch an in-flight result is refused');
select pg_temp.expect_error(format($$select public.app_complete_task(%L, 'runtime:eeee0000-0000-4000-8000-000000000001',
  '{}', '{"kind":"chat","content":"zu spät"}', '[]', '[]', null)$$, (select r -> 'task' ->> 'id' from claim2)), 'P0410',
  'the kill switch also stops the completion itself');
select public.app_update_ai_settings('11110000-0000-4000-8000-00000000000a', '{"kill_runner":false}');
select pg_temp.ok((select public.app_runner_release('eeee0000-0000-4000-8000-000000000001',
  (select (r -> 'task' ->> 'id')::uuid from claim2))), 'a runner gives a task it cannot run back');
select pg_temp.ok((select state = 'pending' and executor = 'runner' and lease_owner is null and runner_nonce is null
                   from public.agent_tasks where id = (select (r -> 'task' ->> 'id')::uuid from claim2)),
  'the released task waits for another runner');
select pg_temp.ok((select not public.app_runner_release('eeee0000-0000-4000-8000-000000000002',
  (select (r -> 'task' ->> 'id')::uuid from claim2))), 'only the lease holder can release');

-- Deleting a memory drops prompt snapshots that still wait for a runner.
select public.app_memory_create('11110000-0000-4000-8000-00000000000a', 'b0000000-0000-4000-8000-0000000000a1', 'hm1',
  '{"id":"dddd0000-0000-4000-8000-0000000000a1","pet_id":"cccc0000-0000-4000-8000-00000000000c","kind":"relationship","content":"I mag Tee","sensitivity":"normal","relevance":70,"trust":90,"expires_at":null}');
select public.app_memory_delete('11110000-0000-4000-8000-00000000000a', 'dddd0000-0000-4000-8000-0000000000a1');
select pg_temp.ok((select executor = 'worker' and runner_request is null and state = 'pending' from public.agent_tasks
                   where id = (select (r -> 'task' ->> 'id')::uuid from claim2)),
  'memory deletion sends waiting runner tasks back to the worker for a fresh prompt');
select public.app_claim_tasks('worker-1', 5, 60);
select public.app_task_handoff((select (r -> 'task' ->> 'id')::uuid from claim2), 'worker-1',
  '{"locale":"de","petName":"Ivy","messages":[]}');

select public.app_update_ai_settings('11110000-0000-4000-8000-00000000000a', '{"kill_runner":true}');
select pg_temp.ok((select (public.app_runner_claim('eeee0000-0000-4000-8000-000000000001', 4000, 90) ->> 'killed')::boolean),
  'user kill switch: the runner gets no task');
select public.app_update_ai_settings('11110000-0000-4000-8000-00000000000a', '{"kill_runner":false}');
insert into public.system_kill_switches (scope, enabled) values ('runner', true);
select pg_temp.ok((select (public.app_runner_heartbeat('eeee0000-0000-4000-8000-000000000001', 4100, '0.1.0', '[]', false,
  '{}', 90) ->> 'killed')::boolean), 'system kill switch reaches every runner');
update public.system_kill_switches set enabled = false where scope = 'runner';

-- ------------------------------------------------ expiry of unclaimed tasks
update public.agent_tasks set handed_off_at = now() - interval '6 minutes'
  where user_id = '11110000-0000-4000-8000-00000000000a' and executor = 'runner' and state = 'pending';
select pg_temp.ok((select public.app_expire_runner_tasks() = 1), 'unclaimed runner tasks expire');
select pg_temp.ok((select count(*) = 1 from public.chat_messages where user_id = '11110000-0000-4000-8000-00000000000a'
                   and kind = 'notice'), 'the user sees a notice instead of silence');

-- ------------------------------------------------ handoff needs an active runtime; revocation
select pg_temp.ok((select (public.app_revoke_runtime('11110000-0000-4000-8000-00000000000a',
  'eeee0000-0000-4000-8000-000000000001') ->> 'revoked')::boolean), 'I revokes the runner');
select pg_temp.expect_error($$select public.app_runner_heartbeat('eeee0000-0000-4000-8000-000000000001', 9000, '0.1.0',
  '[]', false, '{}', 90)$$, 'P0403', 'a revoked runner is locked out');
select pg_temp.expect_error($$select public.app_revoke_runtime('22220000-0000-4000-8000-00000000000b',
  'eeee0000-0000-4000-8000-000000000001')$$, 'P0404', 'J cannot revoke I''s runner');
select public.app_chat_send('11110000-0000-4000-8000-00000000000a', 'c1110000-0000-4000-8000-000000000003', 'hr3',
  'cccc0000-0000-4000-8000-00000000000c', 'Noch da?', 'de', null);
select public.app_claim_tasks('worker-1', 5, 60);
select pg_temp.expect_error($$select public.app_task_handoff((select id from public.agent_tasks
  where user_id = '11110000-0000-4000-8000-00000000000a' and state = 'running'), 'worker-1', '{"messages":[]}')$$,
  'P0409', 'no handoff without an active runtime');
select pg_temp.ok((select count(*) = 1 from public.audit_logs where action = 'runtime.revoke'), 'revocation is audited');

-- ------------------------------------------------ RLS
select pg_temp.as_user('11110000-0000-4000-8000-00000000000a');
select pg_temp.ok((select count(*) = 1 and bool_and(user_id = '11110000-0000-4000-8000-00000000000a') from public.runtimes),
  'I sees only own runtimes');
select pg_temp.expect_error($$select last_seq from public.runtimes$$, '42501', 'I cannot read sequence numbers');
select pg_temp.expect_error($$select * from public.runtime_pairing_codes$$, '42501', 'I cannot read pairing codes');
select pg_temp.expect_error($$select runner_request from public.agent_tasks$$, '42501', 'I cannot read runner payloads');
select pg_temp.ok((select count(*) >= 1 from (select executor, runtime_id, handed_off_at from public.agent_tasks) t),
  'I can read the runner metadata of own tasks (account export)');
select pg_temp.expect_error($$update public.runtimes set status = 'active'$$, '42501', 'I cannot reactivate a runtime');
select pg_temp.expect_error($$select public.app_runner_claim('eeee0000-0000-4000-8000-000000000002', 99999, 90)$$, '42501',
  'clients cannot call runner functions');
reset role;
select pg_temp.as_user('22220000-0000-4000-8000-00000000000b');
select pg_temp.ok((select count(*) = 1 from public.runtimes), 'J sees only own runtime');
reset role;

-- ------------------------------------------------ account deletion
delete from auth.users where id = '11110000-0000-4000-8000-00000000000a';
select pg_temp.ok((select count(*) = 0 from public.runtimes where user_id = '11110000-0000-4000-8000-00000000000a')
  and (select count(*) = 0 from public.runtime_pairing_codes where user_id = '11110000-0000-4000-8000-00000000000a'),
  'deletion cascades to runtimes and pairing codes');
select pg_temp.ok((select count(*) = 1 from public.runtimes), 'J is unaffected');
delete from auth.users where id = '22220000-0000-4000-8000-00000000000b';

select 'ALL PHASE 5B TESTS PASSED' as result;
\echo ALL PHASE 5B TESTS PASSED
