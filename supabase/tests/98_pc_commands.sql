-- RLS, instruction and kill switch tests for 20261231170000_pc_commands.sql with two users
-- (K owns a PC, L does not). Run by scripts/db-test.sh. Ends with 'ALL PC COMMAND TESTS PASSED'.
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


-- K's web session sends a command; the id is derived from n.
create or replace function pg_temp.send(n int, p_session uuid default '98000000-0000-4000-8000-0000000000e2') returns jsonb language sql as $$
  select public.app_pc_command_create('98000000-0000-4000-8000-0000000000a1', gen_random_uuid(), 'h' || n,
    ('98c00000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, '98000000-0000-4000-8000-0000000000d1',
    'open paint', '[{"type":"open","app":"paint"}]', p_session) -> 'command' $$;
create or replace function pg_temp.cmd(n int) returns public.pc_commands language sql as $$
  select * from public.pc_commands where id = ('98c00000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid $$;
create or replace function pg_temp.report(n int, p_status text, p_question uuid default null) returns jsonb language sql as $$
  select public.app_pc_command_report('98000000-0000-4000-8000-0000000000a1', '98000000-0000-4000-8000-0000000000d1', repeat('a', 64), (pg_temp.cmd(n)).id, p_status, '[]',
    p_question, case when p_question is not null then 'May I?' end, null, null) $$;
create or replace function pg_temp.answer(n int, p_question uuid, p_yes boolean, p_session uuid default '98000000-0000-4000-8000-0000000000e2') returns jsonb language sql as $$
  select public.app_pc_command_answer('98000000-0000-4000-8000-0000000000a1', (pg_temp.cmd(n)).id, p_question, p_yes, p_session) $$;
grant execute on all functions in schema pg_temp to authenticated, anon, service_role;

set client_min_messages = notice;

insert into auth.users (id, email) values ('98000000-0000-4000-8000-0000000000a1', 'k@example.test'), ('98000000-0000-4000-8000-0000000000b1', 'l@example.test');
insert into auth.sessions (id, user_id) values ('98000000-0000-4000-8000-0000000000e1', '98000000-0000-4000-8000-0000000000a1'), ('98000000-0000-4000-8000-0000000000e2', '98000000-0000-4000-8000-0000000000a1');
select public.app_register_device('98000000-0000-4000-8000-0000000000a1', gen_random_uuid(), 'h',
  jsonb_build_object('id', '98000000-0000-4000-8000-0000000000d1', 'platform', 'windows', 'name', 'Desk', 'client_version', '0.1.0',
    'protocol_version', 1, 'capabilities', '["render.pet","action.execute_approved_task"]'::jsonb,
    'permissions', '[{"permission":"action.execute_approved_task","granted":false}]'::jsonb),
  repeat('a', 64), '98000000-0000-4000-8000-0000000000e1');

-- ------------------------------------------------ who may send
select pg_temp.expect_error('select pg_temp.send(1)', '42501', 'off until the user switches it on');
update public.device_permissions set granted = true where device_id = '98000000-0000-4000-8000-0000000000d1' and permission = 'action.execute_approved_task';
select pg_temp.expect_error('select pg_temp.send(1)', 'P0410', 'an offline PC gets no command');
update public.devices set last_seen_at = now() where id = '98000000-0000-4000-8000-0000000000d1';
select pg_temp.expect_error($$select pg_temp.send(1, '98000000-0000-4000-8000-0000000000e1')$$, 'P0403', 'the PC cannot command itself');
select pg_temp.expect_error('select pg_temp.send(1, null)', 'P0403', 'an unknown session is refused');
select pg_temp.expect_error($$select public.app_pc_command_create('98000000-0000-4000-8000-0000000000b1', gen_random_uuid(), 'h', gen_random_uuid(),
  '98000000-0000-4000-8000-0000000000d1', 'x', null, gen_random_uuid())$$, 'P0404', 'L cannot reach the PC of K');
insert into public.ai_settings (user_id, kill_agent) values ('98000000-0000-4000-8000-0000000000a1', true)
  on conflict (user_id) do update set kill_agent = true;
select pg_temp.expect_error('select pg_temp.send(1)', 'P0503', 'the kill switch blocks new commands');
update public.ai_settings set kill_agent = false where user_id = '98000000-0000-4000-8000-0000000000a1';

select pg_temp.ok(pg_temp.send(1) ->> 'status' = 'pending', 'K sends a command');
select pg_temp.expect_error('select pg_temp.send(2)', '23505', 'one command at a time per PC');
select pg_temp.ok((select count(*) = 1 from public.audit_logs where user_id = '98000000-0000-4000-8000-0000000000a1' and action = 'pc.command.create'
  and metadata::text not like '%paint%'), 'sending is audited without the sentence');

-- ------------------------------------------------ RLS
select pg_temp.as_user('98000000-0000-4000-8000-0000000000b1');
select pg_temp.ok((select count(*) = 0 from public.pc_commands), 'L sees no command of K');
select pg_temp.as_user('98000000-0000-4000-8000-0000000000a1');
select pg_temp.ok((select count(*) = 1 from public.pc_commands), 'K sees the own command');
select pg_temp.expect_error('update public.pc_commands set answer = true', '42501', 'clients cannot write');
select pg_temp.expect_error($$select public.app_pc_command_claim('98000000-0000-4000-8000-0000000000a1', '98000000-0000-4000-8000-0000000000d1', repeat('a', 64))$$, '42501',
  'clients cannot call the functions');
reset role;

-- ------------------------------------------------ claimed once
select pg_temp.expect_error($$select public.app_pc_command_claim('98000000-0000-4000-8000-0000000000a1', '98000000-0000-4000-8000-0000000000d1', repeat('b', 64))$$, 'P0403', 'wrong device token');
select pg_temp.ok(public.app_pc_command_claim('98000000-0000-4000-8000-0000000000a1', '98000000-0000-4000-8000-0000000000d1', repeat('a', 64)) ->> 'text' = 'open paint', 'the PC claims it');
select pg_temp.ok(public.app_pc_command_claim('98000000-0000-4000-8000-0000000000a1', '98000000-0000-4000-8000-0000000000d1', repeat('a', 64)) is null, 'and never a second time');

-- ------------------------------------------------ questions
select pg_temp.ok(pg_temp.report(1, 'running', '98f00000-0000-4000-8000-000000000001') -> 'answer' = 'null', 'a question waits');
select pg_temp.expect_error($$select pg_temp.answer(1, '98f00000-0000-4000-8000-000000000001', true, '98000000-0000-4000-8000-0000000000e1')$$, 'P0403',
  'the PC cannot answer itself');
select pg_temp.expect_error($$select pg_temp.answer(1, '98f00000-0000-4000-8000-000000000001', true, '98000000-0000-4000-8000-0000000000e3')$$, 'P0423',
  'another browser cannot answer');
select pg_temp.expect_error($$select pg_temp.answer(1, '98f00000-0000-4000-8000-000000000002', true)$$, 'P0410',
  'an answer to another question is refused');
select pg_temp.answer(1, '98f00000-0000-4000-8000-000000000001', true);
select pg_temp.expect_error($$select pg_temp.answer(1, '98f00000-0000-4000-8000-000000000001', false)$$, 'P0410', 'the first answer counts');
select pg_temp.ok((pg_temp.report(1, 'running', '98f00000-0000-4000-8000-000000000001') ->> 'answer')::boolean, 'the PC gets the yes');
select pg_temp.ok(pg_temp.report(1, 'running', '98f00000-0000-4000-8000-000000000003') -> 'answer' = 'null',
  'a yes does not carry over to the next question');
update public.pc_commands set question_expires_at = now() - interval '1 second' where id = (pg_temp.cmd(1)).id;
select pg_temp.expect_error($$select pg_temp.answer(1, '98f00000-0000-4000-8000-000000000003', true)$$, 'P0410', 'a late yes does not count');

-- ------------------------------------------------ stop
select pg_temp.ok(not (pg_temp.report(1, 'running') ->> 'stop')::boolean, 'nobody pressed stop yet');
update public.ai_settings set kill_agent = true where user_id = '98000000-0000-4000-8000-0000000000a1';
select pg_temp.ok((pg_temp.report(1, 'running') ->> 'stop')::boolean, 'the kill switch stops a running command');
update public.ai_settings set kill_agent = false where user_id = '98000000-0000-4000-8000-0000000000a1';
select pg_temp.expect_error($$select public.app_pc_command_cancel('98000000-0000-4000-8000-0000000000b1', (pg_temp.cmd(1)).id)$$, 'P0404', 'L cannot stop it');
select public.app_pc_command_cancel('98000000-0000-4000-8000-0000000000a1', (pg_temp.cmd(1)).id);
select pg_temp.ok((pg_temp.report(1, 'running') ->> 'stop')::boolean, 'stop reaches the PC');
select pg_temp.report(1, 'cancelled');
select pg_temp.ok((pg_temp.cmd(1)).status = 'cancelled' and (pg_temp.cmd(1)).finished_at is not null, 'the PC confirms the stop');
select pg_temp.ok((pg_temp.report(1, 'completed') ->> 'stop')::boolean and (pg_temp.cmd(1)).status = 'cancelled',
  'a finished command stays finished');

-- ------------------------------------------------ time limits
select pg_temp.send(2);
update public.pc_commands set expires_at = now() - interval '1 second' where id = (pg_temp.cmd(2)).id;
select pg_temp.ok(public.app_pc_command_claim('98000000-0000-4000-8000-0000000000a1', '98000000-0000-4000-8000-0000000000d1', repeat('a', 64)) is null
  and (pg_temp.cmd(2)).status = 'expired', 'an old command never runs');
select pg_temp.send(3);
select public.app_pc_command_claim('98000000-0000-4000-8000-0000000000a1', '98000000-0000-4000-8000-0000000000d1', repeat('a', 64));
update public.pc_commands set last_report_at = now() - interval '61 seconds' where id = (pg_temp.cmd(3)).id;
select pg_temp.ok(pg_temp.send(4) ->> 'status' = 'pending' and (pg_temp.cmd(3)).failure = 'pc_lost', 'a silent PC frees the way');
select pg_temp.ok(public.app_pc_command_cancel('98000000-0000-4000-8000-0000000000a1', (pg_temp.cmd(4)).id) ->> 'status' = 'cancelled', 'a waiting command is cancelled at once');
update public.pc_commands set created_at = now() - interval '31 days' where id = (pg_temp.cmd(1)).id;
select pg_temp.ok(public.app_purge_pc_commands() = 1, 'commands are deleted after 30 days');
delete from auth.users where id in ('98000000-0000-4000-8000-0000000000a1', '98000000-0000-4000-8000-0000000000b1');
select pg_temp.ok((select count(*) = 0 from public.pc_commands), 'deleting the account deletes the commands');

\echo 'ALL PC COMMAND TESTS PASSED'
