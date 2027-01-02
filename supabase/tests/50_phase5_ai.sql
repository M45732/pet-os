-- RLS, queue, approval, kill-switch, memory, personality and BYOK tests for
-- 20261219180000_phase5_ai_companion.sql with two users (G, H). Run by scripts/db-test.sh.
-- Ends with 'ALL PHASE 5 TESTS PASSED'.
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

create or replace function pg_temp.run(p_outcome text, p_cost int) returns jsonb language sql as $$
  select jsonb_build_object('provider', 'openrouter', 'model', 'test/model', 'runtime_mode', 'managed_cloud',
    'auth_type', 'managed_api', 'input_tokens', 100, 'output_tokens', 20, 'cost_micro_usd', p_cost,
    'outcome', p_outcome, 'started_at', now()) $$;
grant execute on all functions in schema pg_temp to authenticated, anon, service_role;

set client_min_messages = notice;

insert into auth.users (id, email) values
  ('88888888-8888-4888-8888-888888888888', 'g@example.test'),
  ('99999999-9999-4999-8999-999999999999', 'h@example.test');
select public.app_commit_pet_command('88888888-8888-4888-8888-888888888888', gen_random_uuid(), 'h', 'pet.create',
  'aaaa0000-0000-4000-8000-00000000000a', null, '{"name":"Gil","species_id":"sprout"}', null,
  jsonb_build_object('rulesVersion', 1, 'simulatedUntil', '2026-12-19T10:00:00Z'), '[]', '[]', '[]');
select public.app_commit_pet_command('99999999-9999-4999-8999-999999999999', gen_random_uuid(), 'h', 'pet.create',
  'bbbb0000-0000-4000-8000-00000000000b', null, '{"name":"Hal","species_id":"sprout"}', null,
  jsonb_build_object('rulesVersion', 1, 'simulatedUntil', '2026-12-19T10:00:00Z'), '[]', '[]', '[]');

-- ------------------------------------------------ chat.send
select pg_temp.ok(
  (select (public.app_chat_send('88888888-8888-4888-8888-888888888888', 'c0000000-0000-4000-8000-000000000001', 'hc1',
     'aaaa0000-0000-4000-8000-00000000000a', 'Hallo Gil', 'de', null) ->> 'taskId') is not null),
  'a normal message enqueues a chat.reply task');
select pg_temp.ok(
  (select (public.app_chat_send('88888888-8888-4888-8888-888888888888', 'c0000000-0000-4000-8000-000000000001', 'hc1',
     'aaaa0000-0000-4000-8000-00000000000a', 'Hallo Gil', 'de', null) ->> 'replayed')::boolean),
  'same idempotency key replays');
select pg_temp.ok((select count(*) = 1 from public.chat_messages where user_id = '88888888-8888-4888-8888-888888888888'),
  'replay stores no second message');
select pg_temp.ok((select count(*) = 1 from realtime.messages where topic = 'pet:aaaa0000-0000-4000-8000-00000000000a'
                   and event = 'chat.message.created'), 'the user''s message reaches the other devices, a replay does not');
select pg_temp.ok(
  (select (public.app_chat_send('88888888-8888-4888-8888-888888888888', 'c0000000-0000-4000-8000-000000000002', 'hc2',
     'aaaa0000-0000-4000-8000-00000000000a', 'crisis text', 'de',
     '{"kind":"crisis","content":"Hilfe-Nummern"}') -> 'reply' ->> 'kind') = 'crisis'),
  'a rule-based crisis reply is stored at once, without a task');
select pg_temp.ok((select count(*) = 1 from public.audit_logs where user_id = '88888888-8888-4888-8888-888888888888'
                   and action = 'safety.crisis_path'), 'crisis path is audited (without content)');
select pg_temp.ok((select count(*) = 2 from realtime.messages where topic = 'pet:aaaa0000-0000-4000-8000-00000000000a'
                   and event = 'chat.message.created'), 'pet replies are broadcast on the pet topic');
select pg_temp.expect_error($$select public.app_chat_send('99999999-9999-4999-8999-999999999999', gen_random_uuid(), 'h',
  'aaaa0000-0000-4000-8000-00000000000a', 'hi', 'de', null)$$, 'P0404', 'H cannot chat with G''s pet');

-- ------------------------------------------------ queue: claim, lease, crash recovery (criterion 11)
select public.app_chat_send('99999999-9999-4999-8999-999999999999', gen_random_uuid(), 'hh1',
  'bbbb0000-0000-4000-8000-00000000000b', 'Hi Hal', 'en', null);
select pg_temp.ok((select jsonb_array_length(public.app_claim_tasks('worker-a', 10, 30)) = 2),
  'worker A claims one task per user');
select pg_temp.ok((select jsonb_array_length(public.app_claim_tasks('worker-b', 10, 30)) = 0),
  'worker B finds nothing while leases are held');
select pg_temp.ok((select public.app_renew_lease(id, 'worker-a', 30) from public.agent_tasks
                   where user_id = '88888888-8888-4888-8888-888888888888' and state = 'running'),
  'the lease holder can renew');
select pg_temp.ok((select not public.app_renew_lease(id, 'worker-b', 30) from public.agent_tasks
                   where user_id = '88888888-8888-4888-8888-888888888888' and state = 'running'),
  'another worker cannot renew');
-- worker A "crashes": its leases expire
update public.agent_tasks set lease_expires_at = now() - interval '1 second' where lease_owner = 'worker-a';
update public.agent_tasks set run_after = now() - interval '1 second';
select pg_temp.ok((select jsonb_array_length(public.app_claim_tasks('worker-b', 10, 30)) = 0),
  'expired leases go back to pending with backoff');
select pg_temp.ok((select bool_and(state = 'pending' and attempt = 1 and error = 'lease expired' and run_after > now())
                   from public.agent_tasks), 'recovered tasks count the attempt');
update public.agent_tasks set run_after = now() - interval '1 second';
select pg_temp.ok((select jsonb_array_length(public.app_claim_tasks('worker-b', 10, 30)) = 2),
  'worker B picks the tasks up after the restart');
select pg_temp.expect_error($$select public.app_complete_task(
  (select id from public.agent_tasks where user_id = '88888888-8888-4888-8888-888888888888' and type = 'chat.reply'),
  'worker-a', '{}', null, '[]', '[]', null)$$, 'P0410', 'the old worker lost its lease and cannot complete');

-- context is bound to the task's user and pet
select pg_temp.ok(
  (select (ctx -> 'pet' ->> 'name') = 'Gil' and jsonb_array_length(ctx -> 'history') = 1
     and ctx -> 'history' -> 0 ->> 'id' = ctx -> 'task' -> 'payload' ->> 'messageId'
     and ctx ->> 'locale' = 'en'
     and ctx -> 'credential' = 'null'::jsonb
   from (select public.app_task_context(id, 'worker-b') as ctx from public.agent_tasks
         where user_id = '88888888-8888-4888-8888-888888888888' and type = 'chat.reply') x),
  'task context contains only G''s pet and messages, up to the task''s own message (later ones excluded)');
select pg_temp.expect_error($$select public.app_task_context(
  (select id from public.agent_tasks where user_id = '88888888-8888-4888-8888-888888888888' and type = 'chat.reply'),
  'worker-a')$$, 'P0410', 'context needs the lease');

-- complete with reply, run and a memory proposal
select pg_temp.ok(
  (select (public.app_complete_task(id, 'worker-b', '{"ok":true}', '{"kind":"chat","content":"Hallo!","suggestion":"Wie geht es dir?"}', '[]',
     '[{"kind":"semantic","content":"G mag Tee"}]', pg_temp.run('ok', 1500)) ->> 'completed')::boolean
   from public.agent_tasks where user_id = '88888888-8888-4888-8888-888888888888' and type = 'chat.reply'),
  'worker completes the chat task');
select pg_temp.ok((select count(*) = 1 from public.chat_messages where user_id = '88888888-8888-4888-8888-888888888888'
                   and role = 'pet' and kind = 'chat' and ai_generated and suggestion = 'Wie geht es dir?'),
                  'the pet reply is stored with its suggestion and marked AI');
select pg_temp.ok((select count(*) = 1 from public.agent_runs where user_id = '88888888-8888-4888-8888-888888888888'
                   and cost_micro_usd = 1500), 'the run is recorded with its cost');
select pg_temp.ok((select (public.agent_usage('88888888-8888-4888-8888-888888888888') ->> 'today')::int = 1500),
  'usage sums managed costs');
select pg_temp.ok((select count(*) = 1 from public.agent_tasks where user_id = '88888888-8888-4888-8888-888888888888'
                   and type = 'memory.save' and state = 'waiting_for_approval'), 'memory proposal waits for approval');
select pg_temp.ok((select count(*) = 0 from public.pet_memories where user_id = '88888888-8888-4888-8888-888888888888'),
  'nothing is remembered before the user approves');

-- fail with retry, then final
select pg_temp.ok(
  (select not (public.app_fail_task(id, 'worker-b', 'provider 503', true, pg_temp.run('error', 0)) ->> 'failed')::boolean
   from public.agent_tasks where user_id = '99999999-9999-4999-8999-999999999999' and state = 'running'),
  'retryable failure goes back to pending');
select pg_temp.ok((select state = 'pending' and attempt = 2 from public.agent_tasks
                   where user_id = '99999999-9999-4999-8999-999999999999' and type = 'chat.reply'), 'attempt counted');

-- ------------------------------------------------ approvals (criterion 12)
select pg_temp.expect_error($$select public.app_decide_approval('99999999-9999-4999-8999-999999999999', gen_random_uuid(), 'h',
  (select id from public.agent_approvals where user_id = '88888888-8888-4888-8888-888888888888'), 'approve')$$,
  'P0404', 'H cannot decide G''s approval');
select pg_temp.ok(
  (select (public.app_decide_approval('88888888-8888-4888-8888-888888888888', 'a0000000-0000-4000-8000-000000000001', 'ha1',
     id, 'approve') -> 'approval' ->> 'state') = 'approved'
   from public.agent_approvals where user_id = '88888888-8888-4888-8888-888888888888'),
  'G approves the memory');
select pg_temp.ok((select state = 'pending' from public.agent_tasks where user_id = '88888888-8888-4888-8888-888888888888'
                   and type = 'memory.save'), 'approved task returns to the queue');
select pg_temp.expect_error($$select public.app_decide_approval('88888888-8888-4888-8888-888888888888', gen_random_uuid(), 'h2',
  (select id from public.agent_approvals where user_id = '88888888-8888-4888-8888-888888888888'), 'reject')$$,
  'P0410', 'a decided approval cannot be decided again');
update public.agent_tasks set run_after = now() - interval '1 second';
select public.app_claim_tasks('worker-b', 10, 30);
select pg_temp.ok(
  (select (public.app_complete_task(id, 'worker-b', '{}', null,
     '[{"id":"dddd0000-0000-4000-8000-000000000001","kind":"semantic","content":"G mag Tee","source":"model","relevance":50,"trust":50,"sensitivity":"normal","expires_at":null}]',
     '[]', null) ->> 'completed')::boolean
   from public.agent_tasks where user_id = '88888888-8888-4888-8888-888888888888' and type = 'memory.save'),
  'the worker saves the approved memory');
select pg_temp.ok((select count(*) = 1 from public.pet_memories where user_id = '88888888-8888-4888-8888-888888888888'
                   and origin_task_id is not null), 'memory stored with its origin');
-- rejection cancels
select public.app_complete_task(id, 'worker-b', '{}', null, '[]', '[{"kind":"episodic","content":"x"}]', null)
  from public.agent_tasks where user_id = '99999999-9999-4999-8999-999999999999' and state = 'running';
select pg_temp.ok(
  (select (public.app_decide_approval('99999999-9999-4999-8999-999999999999', gen_random_uuid(), 'hr', id, 'reject')
     -> 'approval' ->> 'state') = 'rejected'
   from public.agent_approvals where user_id = '99999999-9999-4999-8999-999999999999'),
  'H rejects');
select pg_temp.ok((select state = 'cancelled' from public.agent_tasks where user_id = '99999999-9999-4999-8999-999999999999'
                   and type = 'memory.save'), 'rejected task is cancelled');
-- expiry
select public.app_complete_task(t.id, 'worker-b', '{}', null, '[]', '[]', null)
  from public.agent_tasks t where t.state = 'running';
insert into public.agent_tasks (id, user_id, pet_id, type, state, payload)
  values ('eeee0000-0000-4000-8000-000000000001', '99999999-9999-4999-8999-999999999999',
          'bbbb0000-0000-4000-8000-00000000000b', 'memory.save', 'waiting_for_approval', '{}');
insert into public.agent_approvals (task_id, user_id, pet_id, action, summary, expires_at)
  values ('eeee0000-0000-4000-8000-000000000001', '99999999-9999-4999-8999-999999999999',
          'bbbb0000-0000-4000-8000-00000000000b', 'memory.save', 'old', now() - interval '1 minute');
select public.app_claim_tasks('worker-b', 1, 30);
select pg_temp.ok((select state = 'cancelled' from public.agent_tasks where id = 'eeee0000-0000-4000-8000-000000000001'),
  'expired approvals cancel their task');

-- ------------------------------------------------ kill switch (criterion 21)
select public.app_chat_send('99999999-9999-4999-8999-999999999999', gen_random_uuid(), 'hk1',
  'bbbb0000-0000-4000-8000-00000000000b', 'are you there', 'en', null);
select pg_temp.ok((select (public.app_update_ai_settings('99999999-9999-4999-8999-999999999999', '{"kill_agent":true}')
                   ->> 'kill_agent')::boolean), 'H pulls the kill switch');
select pg_temp.ok((select count(*) = 0 from public.agent_tasks where user_id = '99999999-9999-4999-8999-999999999999'
                   and state in ('pending', 'running', 'waiting_for_approval')), 'kill switch cancels open tasks');
select pg_temp.ok((select count(*) = 1 from public.audit_logs where user_id = '99999999-9999-4999-8999-999999999999'
                   and action = 'agent.kill_switch'), 'kill switch is audited');
insert into public.agent_tasks (user_id, pet_id, type) values
  ('99999999-9999-4999-8999-999999999999', 'bbbb0000-0000-4000-8000-00000000000b', 'chat.reply');
select pg_temp.ok((select jsonb_array_length(public.app_claim_tasks('worker-b', 10, 30)) = 0),
  'no task of a killed user is claimed');
select public.app_update_ai_settings('99999999-9999-4999-8999-999999999999', '{"kill_agent":false}');
select pg_temp.ok((select jsonb_array_length(public.app_claim_tasks('worker-b', 10, 30)) = 1),
  'a claimed task before the emergency stop');
select public.app_set_system_kill_switch('agent', true, 'test');
select pg_temp.ok((select count(*) = 0 from public.agent_tasks where state in ('pending', 'running', 'waiting_for_approval')),
  'the system kill switch cancels claimed and queued tasks');
select pg_temp.expect_error($$select public.app_complete_task(
  (select id from public.agent_tasks where user_id = '99999999-9999-4999-8999-999999999999' order by created_at desc limit 1),
  'worker-b', '{}', '{"kind":"chat","content":"late"}', '[]', '[]', null)$$, 'P0410',
  'a task cancelled by the emergency stop cannot publish its reply');
select pg_temp.expect_error($$select public.app_chat_send('99999999-9999-4999-8999-999999999999', gen_random_uuid(), 'hks',
  'bbbb0000-0000-4000-8000-00000000000b', 'still there?', 'en', null)$$, 'P0503',
  'the system kill switch queues no new chat turns');
insert into public.agent_tasks (user_id, pet_id, type) values
  ('99999999-9999-4999-8999-999999999999', 'bbbb0000-0000-4000-8000-00000000000b', 'chat.reply');
select pg_temp.ok((select jsonb_array_length(public.app_claim_tasks('worker-b', 10, 30)) = 0),
  'the system kill switch stops every claim');
select public.app_set_system_kill_switch('agent', false, null);
select pg_temp.ok((select jsonb_array_length(public.app_claim_tasks('worker-b', 10, 30)) = 0),
  'a cancelled run keeps its lease as a budget reservation until the lease ends');
update public.agent_tasks set lease_expires_at = now() - interval '1 second'
  where user_id = '99999999-9999-4999-8999-999999999999' and state = 'cancelled' and lease_expires_at is not null;
select pg_temp.ok((select jsonb_array_length(public.app_claim_tasks('worker-b', 10, 30)) = 1), 'claims resume');
select pg_temp.expect_error($$insert into public.agent_tasks (user_id, pet_id, type, state, lease_owner, lease_expires_at)
  select user_id, pet_id, 'chat.reply', 'running', 'worker-c', now() + interval '30 seconds'
  from public.agent_tasks where state = 'running' limit 1$$, '23505',
  'the database allows one running task per user (concurrent claims cannot race budgets)');
select public.app_complete_task(t.id, 'worker-b', '{}', null, '[]', '[]', null)
  from public.agent_tasks t where t.state = 'running';
select pg_temp.expect_error($$select public.app_update_ai_settings('99999999-9999-4999-8999-999999999999',
  '{"provider_mode":"byok"}')$$, '22023', 'byok needs a connection');
select pg_temp.expect_error($$select public.app_update_ai_settings('99999999-9999-4999-8999-999999999999',
  '{"is_admin":true}')$$, '22023', 'unknown settings are rejected');
select pg_temp.expect_error($$select public.app_update_ai_settings('99999999-9999-4999-8999-999999999999',
  '{"daily_limit_micro_usd":999999999}')$$, '23514', 'limits have a ceiling');

-- ------------------------------------------------ memory capacity for approved model saves
insert into public.pet_memories (id, user_id, pet_id, kind, content, source)
  select gen_random_uuid(), '99999999-9999-4999-8999-999999999999', 'bbbb0000-0000-4000-8000-00000000000b', 'semantic', 'm' || g, 'user'
  from generate_series(1, 2000 - (select count(*) from public.pet_memories
                                  where user_id = '99999999-9999-4999-8999-999999999999')) g;
insert into public.agent_tasks (id, user_id, pet_id, type, state, lease_owner, lease_expires_at, payload) values
  ('dddd3000-0000-4000-8000-000000000001', '99999999-9999-4999-8999-999999999999',
   'bbbb0000-0000-4000-8000-00000000000b', 'memory.save', 'running', 'worker-m', now() + interval '30 seconds', '{}');
select public.app_complete_task('dddd3000-0000-4000-8000-000000000001', 'worker-m', '{}', null,
  '[{"id":"dddd0000-0000-4000-8000-0000000000ff","kind":"semantic","content":"zu viel","source":"model","relevance":50,"trust":50,"sensitivity":"normal","expires_at":null}]',
  '[]', null);
select pg_temp.ok((select count(*) = 2000 from public.pet_memories where user_id = '99999999-9999-4999-8999-999999999999'),
  'a full collection does not grow through approved model saves');
select pg_temp.ok((select result ->> 'skipped' = 'memory_full' from public.agent_tasks
                   where id = 'dddd3000-0000-4000-8000-000000000001'), 'the task result says the collection is full');
delete from public.pet_memories where user_id = '99999999-9999-4999-8999-999999999999' and content ~ '^m[0-9]+$';

-- ------------------------------------------------ spend of cancelled in-flight calls
insert into public.agent_tasks (id, user_id, pet_id, type, state, lease_owner, lease_expires_at) values
  ('dddd2000-0000-4000-8000-000000000001', '99999999-9999-4999-8999-999999999999',
   'bbbb0000-0000-4000-8000-00000000000b', 'chat.reply', 'running', 'worker-l', now() + interval '30 seconds');
select pg_temp.expect_error($$select public.app_record_lost_run('dddd2000-0000-4000-8000-000000000001', 'worker-l',
  '{"provider":"openrouter","model":"m","runtime_mode":"managed_cloud","auth_type":"managed_api","input_tokens":1,"output_tokens":1,"cost_micro_usd":7,"outcome":"ok","started_at":"2026-12-21T00:00:00Z"}')$$,
  '22023', 'a worker that still holds the lease must complete, not record a lost run');
select public.app_cancel_task('99999999-9999-4999-8999-999999999999', 'dddd2000-0000-4000-8000-000000000001');
select public.app_record_lost_run('dddd2000-0000-4000-8000-000000000001', 'worker-l',
  '{"provider":"openrouter","model":"m","runtime_mode":"managed_cloud","auth_type":"managed_api","input_tokens":1,"output_tokens":1,"cost_micro_usd":7,"outcome":"ok","started_at":"2026-12-21T00:00:00Z"}');
select pg_temp.ok((select count(*) = 1 from public.agent_runs where task_id = 'dddd2000-0000-4000-8000-000000000001'
                   and cost_micro_usd = 7 and user_id = '99999999-9999-4999-8999-999999999999'),
  'the spend of a call cancelled in flight still counts');
select pg_temp.ok((select lease_expires_at is null from public.agent_tasks
                   where id = 'dddd2000-0000-4000-8000-000000000001'),
  'booking the lost run ends its budget reservation');

-- ------------------------------------------------ fair claims (security review)
insert into public.agent_tasks (user_id, pet_id, type, payload, run_after)
  select '88888888-8888-4888-8888-888888888888', 'aaaa0000-0000-4000-8000-00000000000a', 'chat.reply',
         '{"fair":true}', now() - interval '1 hour' from generate_series(1, 50);
insert into public.agent_tasks (user_id, pet_id, type, payload, run_after) values
  ('99999999-9999-4999-8999-999999999999', 'bbbb0000-0000-4000-8000-00000000000b', 'chat.reply',
   '{"fair":true}', now() - interval '1 minute');
select pg_temp.ok((select count(distinct (x ->> 'user_id')) = 2
                   from jsonb_array_elements(public.app_claim_tasks('worker-f', 2, 30)) x),
  'a backlog of one user does not starve another user');
delete from public.agent_tasks where payload ? 'fair';

-- ------------------------------------------------ proactive scheduling
select public.app_update_ai_settings('88888888-8888-4888-8888-888888888888', '{"proactive_enabled":true}');
select pg_temp.ok((select (public.app_proactive_candidates(10) -> 0 -> 'pet_id') = 'null'::jsonb),
  'pets still in the egg get no check-ins (row only advances the cursor)');
update public.pets set stage = 'baby' where id = 'aaaa0000-0000-4000-8000-00000000000a';
select pg_temp.ok((select (public.app_proactive_candidates(10) -> 0 ->> 'user_id') = '88888888-8888-4888-8888-888888888888'
                   and jsonb_array_length(public.app_proactive_candidates(10)) = 1), 'only opted-in users are candidates');
select pg_temp.ok((select jsonb_array_length(public.app_proactive_candidates(10, '88888888-8888-4888-8888-888888888888')) = 0),
  'the cursor continues after the last user');
select pg_temp.ok((select public.app_enqueue_task('88888888-8888-4888-8888-888888888888', 'aaaa0000-0000-4000-8000-00000000000a',
  'proactive.checkin', '{}', 'proactive:2026-12-19T12') is not null), 'check-in enqueued');
select pg_temp.ok((select public.app_enqueue_task('88888888-8888-4888-8888-888888888888', 'aaaa0000-0000-4000-8000-00000000000a',
  'proactive.checkin', '{}', 'proactive:2026-12-19T12') is null), 'dedupe key prevents a second check-in');
select pg_temp.expect_error($$select public.app_enqueue_task('99999999-9999-4999-8999-999999999999',
  'aaaa0000-0000-4000-8000-00000000000a', 'proactive.checkin', '{}', null)$$, 'P0404', 'cannot enqueue for another user''s pet');
select public.app_update_ai_settings('88888888-8888-4888-8888-888888888888', '{"kill_autonomous":true}');
select pg_temp.ok((select count(*) = 0 from public.agent_tasks where user_id = '88888888-8888-4888-8888-888888888888'
                   and type = 'proactive.checkin' and state = 'pending'), 'autonomous kill switch cancels check-ins');

-- ------------------------------------------------ memories (criterion 10)
select pg_temp.ok(
  (select (public.app_memory_create('99999999-9999-4999-8999-999999999999', 'b0000000-0000-4000-8000-000000000001', 'hm1',
     '{"id":"dddd0000-0000-4000-8000-000000000002","pet_id":"bbbb0000-0000-4000-8000-00000000000b","kind":"relationship","content":"H spielt gern Schach","sensitivity":"normal","relevance":70,"trust":90,"expires_at":null}')
     -> 'memory' ->> 'source') = 'user'),
  'H adds a memory');
select pg_temp.expect_error($$select public.app_memory_create('88888888-8888-4888-8888-888888888888', gen_random_uuid(), 'h',
  '{"id":"dddd0000-0000-4000-8000-000000000003","pet_id":"bbbb0000-0000-4000-8000-00000000000b","kind":"semantic","content":"x","sensitivity":"normal","relevance":1,"trust":1,"expires_at":null}')$$,
  'P0404', 'G cannot write memories for H''s pet');
select pg_temp.expect_error($$select public.app_memory_update('88888888-8888-4888-8888-888888888888',
  'dddd0000-0000-4000-8000-000000000002', 'hacked', 'normal')$$, 'P0404', 'G cannot correct H''s memory');
select pg_temp.ok((select (public.app_memory_update('99999999-9999-4999-8999-999999999999',
  'dddd0000-0000-4000-8000-000000000002', 'H spielt Schach und Go', 'normal') -> 'memory' ->> 'content') = 'H spielt Schach und Go'),
  'H corrects the memory');
select pg_temp.expect_error($$select public.app_memory_delete('88888888-8888-4888-8888-888888888888',
  'dddd0000-0000-4000-8000-000000000002')$$, 'P0404', 'G cannot delete H''s memory');
select public.app_memory_delete('99999999-9999-4999-8999-999999999999', 'dddd0000-0000-4000-8000-000000000002');
select pg_temp.ok((select count(*) = 0 from public.pet_memories where id = 'dddd0000-0000-4000-8000-000000000002'),
  'deleted memory is gone');
select pg_temp.ok((select array_agg(action order by created_at) = array['created', 'updated', 'deleted']
                   from public.memory_history where memory_id = 'dddd0000-0000-4000-8000-000000000002'),
  'history keeps actions, not content');
select pg_temp.ok((select count(*) = 1 and bool_and(not (response -> 'memory' ? 'content'))
                   from public.command_requests where command = 'memory.create'
                     and response -> 'memory' ->> 'id' = 'dddd0000-0000-4000-8000-000000000002'),
  'deleting removes the content from the cached create response');
insert into public.agent_tasks (id, user_id, pet_id, type, state, payload) values
  ('dddd1000-0000-4000-8000-000000000001', '99999999-9999-4999-8999-999999999999',
   'bbbb0000-0000-4000-8000-00000000000b', 'memory.save', 'completed', '{"kind":"semantic","content":"H mag Kakao"}');
insert into public.agent_approvals (task_id, user_id, pet_id, action, summary, state, expires_at) values
  ('dddd1000-0000-4000-8000-000000000001', '99999999-9999-4999-8999-999999999999',
   'bbbb0000-0000-4000-8000-00000000000b', 'memory.save', 'H mag Kakao', 'approved', now() + interval '1 day');
insert into public.pet_memories (id, user_id, pet_id, kind, content, source, origin_task_id) values
  ('dddd0000-0000-4000-8000-000000000005', '99999999-9999-4999-8999-999999999999',
   'bbbb0000-0000-4000-8000-00000000000b', 'semantic', 'H mag Kakao', 'model', 'dddd1000-0000-4000-8000-000000000001');
insert into public.command_requests (user_id, idempotency_key, command, request_hash, response) values
  ('99999999-9999-4999-8999-999999999999', 'b0000000-0000-4000-8000-0000000000a1', 'approval.decide', 'ha1',
   '{"approval":{"task_id":"dddd1000-0000-4000-8000-000000000001","summary":"H mag Kakao"},"replayed":false}');
select public.app_memory_delete('99999999-9999-4999-8999-999999999999', 'dddd0000-0000-4000-8000-000000000005');
select pg_temp.ok((select response -> 'approval' ->> 'summary' = '—' from public.command_requests
                   where idempotency_key = 'b0000000-0000-4000-8000-0000000000a1'),
  'deleting a model memory removes it from the cached approval response');
select pg_temp.ok((select not (t.payload ? 'content') and a.summary = '—'
                   from public.agent_tasks t join public.agent_approvals a on a.task_id = t.id
                   where t.id = 'dddd1000-0000-4000-8000-000000000001'),
  'deleting a model memory removes its copy in the save task and approval');
insert into public.pet_memories (id, user_id, pet_id, kind, content, source, expires_at)
  values ('dddd0000-0000-4000-8000-000000000004', '99999999-9999-4999-8999-999999999999',
          'bbbb0000-0000-4000-8000-00000000000b', 'short_term', 'gleich weg', 'system', now() - interval '1 second');
insert into public.chat_messages (user_id, pet_id, role, kind, content, created_at)
  values ('99999999-9999-4999-8999-999999999999', 'bbbb0000-0000-4000-8000-00000000000b', 'user', 'chat',
          'sehr alt', now() - interval '13 months');
select pg_temp.ok((select public.app_purge_expired_memories() = 1), 'expired memories are purged');
select pg_temp.ok((select count(*) = 0 from public.chat_messages where content = 'sehr alt'),
  'chat older than 12 months is purged');

-- ------------------------------------------------ personality
select public.app_personality_ensure('88888888-8888-4888-8888-888888888888', 'aaaa0000-0000-4000-8000-00000000000a',
  '{"curiosity":50,"playfulness":50}');
select pg_temp.ok((select (public.app_personality_ensure('88888888-8888-4888-8888-888888888888',
  'aaaa0000-0000-4000-8000-00000000000a', '{"curiosity":1}') -> 'traits' ->> 'curiosity') = '50'), 'ensure never overwrites');
select pg_temp.ok((select (public.app_personality_commit('88888888-8888-4888-8888-888888888888',
  'aaaa0000-0000-4000-8000-00000000000a', 1, '{"curiosity":53,"playfulness":50}',
  '[{"trait":"curiosity","delta":3,"cause":"user adjusted","source":"user"}]') ->> 'version') = '2'), 'commit bumps the version');
select pg_temp.expect_error($$select public.app_personality_commit('88888888-8888-4888-8888-888888888888',
  'aaaa0000-0000-4000-8000-00000000000a', 1, '{}', '[]')$$, 'P0410', 'stale personality version');
select pg_temp.expect_error($$select public.app_personality_commit('99999999-9999-4999-8999-999999999999',
  'aaaa0000-0000-4000-8000-00000000000a', 2, '{}', '[]')$$, 'P0404', 'H cannot change G''s pet');

-- ------------------------------------------------ BYOK (criterion 18)
select public.app_provider_connect('99999999-9999-4999-8999-999999999999', 'b0000000-0000-4000-8000-000000000009', 'hp1',
  '{"id":"cccc0000-0000-4000-8000-000000000001","provider":"openrouter","auth_type":"user_api_key","label":"Mein Key","key_hint":"…wxyz","consents":["ai_processing"]}',
  '{"key_id":"k1","wrapped_key":"d3JhcA","nonce":"bm9uY2U","ciphertext":"Y2lwaGVy"}');
select public.app_update_ai_settings('99999999-9999-4999-8999-999999999999',
  '{"provider_mode":"byok","byok_connection_id":"cccc0000-0000-4000-8000-000000000001"}');
select public.app_chat_send('99999999-9999-4999-8999-999999999999', gen_random_uuid(), 'hb', 'bbbb0000-0000-4000-8000-00000000000b',
  'byok?', 'en', null);
select pg_temp.ok(
  (select (public.app_task_context(t.id, 'worker-c') -> 'credential' ->> 'ciphertext') = 'Y2lwaGVy'
   from (select (public.app_claim_tasks('worker-c', 1, 30) -> 0 ->> 'id')::uuid as id) t),
  'the worker gets the ciphertext for a BYOK task');
select pg_temp.expect_error($$select public.app_update_ai_settings('88888888-8888-4888-8888-888888888888',
  '{"provider_mode":"byok","byok_connection_id":"cccc0000-0000-4000-8000-000000000001"}')$$, '22023',
  'G cannot use H''s connection');
select pg_temp.expect_error($$select public.app_provider_revoke('88888888-8888-4888-8888-888888888888',
  'cccc0000-0000-4000-8000-000000000001')$$, 'P0404', 'G cannot revoke H''s key');

-- ------------------------------------------------ RLS as clients
select pg_temp.as_user('88888888-8888-4888-8888-888888888888');
select pg_temp.ok((select count(*) = 0 from public.chat_messages where user_id = '99999999-9999-4999-8999-999999999999'),
  'G sees none of H''s chat');
select pg_temp.ok((select count(*) > 0 from public.chat_messages), 'G sees own chat');
select pg_temp.ok((select count(*) = 0 from public.agent_runs where user_id = '99999999-9999-4999-8999-999999999999'),
  'G sees none of H''s runs');
select pg_temp.ok((select count(*) = 0 from public.provider_connections), 'G sees no connections of H');
select pg_temp.ok((select count(*) = 1 from public.pet_memories), 'G sees own memory');
select pg_temp.expect_error($$select * from public.provider_credentials$$, '42501', 'clients cannot read credentials at all');
select pg_temp.expect_error($$select lease_owner from public.agent_tasks$$, '42501', 'lease internals are hidden');
select pg_temp.expect_error($$select payload from public.agent_tasks$$, '42501', 'task payloads are hidden');
select pg_temp.expect_error($$select * from public.system_kill_switches$$, '42501', 'system switches are hidden');
select pg_temp.expect_error($$insert into public.pet_memories (id, user_id, pet_id, kind, content, source)
  values (gen_random_uuid(), '88888888-8888-4888-8888-888888888888', 'aaaa0000-0000-4000-8000-00000000000a', 'semantic', 'x', 'user')$$,
  '42501', 'clients cannot write memories directly');
select pg_temp.expect_error($$update public.ai_settings set kill_agent = false$$, '42501', 'clients cannot write settings directly');
select pg_temp.expect_error($$select public.app_update_ai_settings('88888888-8888-4888-8888-888888888888', '{}')$$,
  '42501', 'clients cannot call command functions');
reset role;
select pg_temp.as_user('99999999-9999-4999-8999-999999999999');
select pg_temp.ok((select count(*) = 1 and bool_and(key_hint = '…wxyz') from public.provider_connections),
  'H sees own connection with hint only');
select pg_temp.ok((select count(*) = 0 from public.pet_memories), 'H sees no memories of G');
reset role;

-- revoke deletes the ciphertext and falls back to managed
select public.app_provider_revoke('99999999-9999-4999-8999-999999999999', 'cccc0000-0000-4000-8000-000000000001');
select pg_temp.ok((select count(*) = 0 from public.provider_credentials), 'revoking deletes the ciphertext');
select pg_temp.ok((select provider_mode = 'managed' and byok_connection_id is null from public.ai_settings
                   where user_id = '99999999-9999-4999-8999-999999999999'), 'settings fall back to managed');

-- ------------------------------------------------ account deletion
delete from auth.users where id = '88888888-8888-4888-8888-888888888888';
select pg_temp.ok((select count(*) = 0 from public.chat_messages where user_id = '88888888-8888-4888-8888-888888888888')
  and (select count(*) = 0 from public.pet_memories where user_id = '88888888-8888-4888-8888-888888888888')
  and (select count(*) = 0 from public.memory_history where user_id = '88888888-8888-4888-8888-888888888888')
  and (select count(*) = 0 from public.agent_tasks where user_id = '88888888-8888-4888-8888-888888888888')
  and (select count(*) = 0 from public.agent_runs where user_id = '88888888-8888-4888-8888-888888888888')
  and (select count(*) = 0 from public.agent_approvals where user_id = '88888888-8888-4888-8888-888888888888')
  and (select count(*) = 0 from public.ai_settings where user_id = '88888888-8888-4888-8888-888888888888')
  and (select count(*) = 0 from public.pet_personalities where user_id = '88888888-8888-4888-8888-888888888888')
  and (select count(*) = 0 from public.personality_changes where user_id = '88888888-8888-4888-8888-888888888888'),
  'deletion cascades to every phase 5 table');
select pg_temp.ok((select count(*) > 0 from public.chat_messages where user_id = '99999999-9999-4999-8999-999999999999'),
  'H is unaffected');
delete from auth.users where id = '99999999-9999-4999-8999-999999999999';
select pg_temp.ok((select count(*) = 0 from public.provider_connections), 'deletion cascades to connections');

select 'ALL PHASE 5 TESTS PASSED' as result;
\echo ALL PHASE 5 TESTS PASSED
