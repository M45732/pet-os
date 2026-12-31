-- Chat replies on the user's PC (20261231180000_desktop_replies.sql) with two users (P, Q).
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
  ('33330000-0000-4000-8000-00000000000a', 'p@example.test'),
  ('33330000-0000-4000-8000-00000000000b', 'q@example.test');
select public.app_commit_pet_command('33330000-0000-4000-8000-00000000000a', gen_random_uuid(), 'h', 'pet.create',
  '33330000-0000-4000-8000-0000000000a1', null, '{"name":"Pia","species_id":"sprout"}', null,
  jsonb_build_object('rulesVersion', 1, 'simulatedUntil', now()), '[]', '[]', '[]');
insert into public.devices (id, user_id, platform, name, client_version, protocol_version, token_hash) values
  ('33330000-0000-4000-8000-0000000000d1', '33330000-0000-4000-8000-00000000000a', 'windows', 'PC', '0.1.0', 1, repeat('a', 64)),
  ('33330000-0000-4000-8000-0000000000d2', '33330000-0000-4000-8000-00000000000b', 'windows', 'PC', '0.1.0', 1, repeat('b', 64));

create function pg_temp.say(p_text text) returns uuid language sql as $$
  select (public.app_chat_send('33330000-0000-4000-8000-00000000000a', gen_random_uuid(), 'h',
    '33330000-0000-4000-8000-0000000000a1', p_text, 'de', null) ->> 'taskId')::uuid $$;
create function pg_temp.claim() returns jsonb language sql as $$
  select public.app_desktop_claim('33330000-0000-4000-8000-00000000000a', '33330000-0000-4000-8000-0000000000d1', 60) $$;

create temp table said as select pg_temp.say('eins') as first;
select pg_temp.ok(pg_temp.claim() = '{"enabled": false, "task": null}', 'a PC gets nothing unless the user chose it');

create function pg_temp.settings(p_patch jsonb) returns jsonb language sql as $$
  select jsonb_build_array(r -> 'provider_mode', r -> 'ai_consents')
    from public.app_update_ai_settings('33330000-0000-4000-8000-00000000000a', p_patch) r $$;
create function pg_temp.choose_desktop() returns jsonb language sql as $$
  select pg_temp.settings('{"provider_mode":"desktop",
    "ai_consents":["ai_processing","third_country_transfer","background_execution"]}') $$;
select pg_temp.expect_error($$select pg_temp.settings('{"provider_mode":"desktop","ai_consents":["ai_processing"]}')$$,
  '22023', 'desktop replies need all three consents');
select pg_temp.choose_desktop();
select pg_temp.ok(pg_temp.settings('{"ai_consents":["ai_processing","third_country_transfer"]}') = '["managed", []]',
  'one missing consent ends the mode and leaves nothing to the managed provider');
select pg_temp.choose_desktop();
select pg_temp.ok(pg_temp.settings('{"provider_mode":"managed"}') = '["managed", []]', 'another provider asks again');
select pg_temp.choose_desktop();
select pg_temp.ok(pg_temp.settings('{"provider_mode":"managed","ai_consents":["ai_processing"]}')
  = '["managed", ["ai_processing"]]', 'unless consent is given in the same step');
select pg_temp.choose_desktop();
select pg_temp.ok(pg_temp.settings('{"proactive_max_per_day":1}') ->> 0 = 'desktop', 'other settings do not end the mode');
select pg_temp.ok(not exists (select 1 from jsonb_array_elements(public.app_claim_tasks('w', 50, 30)) t
  where t ->> 'user_id' = '33330000-0000-4000-8000-00000000000a'), 'the worker leaves these replies alone');
select pg_temp.expect_error($$select public.app_claim_tasks('desktop:x', 1, 30)$$, '22023', 'no worker may pose as a desktop');
select pg_temp.expect_error($$select public.app_desktop_claim('33330000-0000-4000-8000-00000000000a',
  '33330000-0000-4000-8000-0000000000d2', 60)$$, 'P0404', 'another user''s device is refused');
select pg_temp.ok((select public.app_desktop_claim('33330000-0000-4000-8000-00000000000b',
  '33330000-0000-4000-8000-0000000000d2', 60) ->> 'task') is null, 'another user gets no foreign message');

select pg_temp.say('zwei');
select pg_temp.ok((pg_temp.claim() -> 'task' ->> 'id')::uuid = (select first from said), 'the oldest message comes first');
select pg_temp.ok(pg_temp.claim() -> 'task' = 'null', 'one reply at a time');
update public.agent_tasks set lease_expires_at = now() - interval '1 second' where id = (select first from said);
select pg_temp.ok((pg_temp.claim() -> 'task' ->> 'id')::uuid = (select first from said),
  'a PC that went off while answering gets the message again');
update public.agent_tasks set lease_owner = 'gone-worker', lease_expires_at = now() - interval '1 second'
  where id = (select first from said);
select pg_temp.ok((pg_temp.claim() -> 'task' ->> 'id')::uuid = (select first from said),
  'a worker that went away does not block the PC');
select public.app_complete_task((select first from said), 'desktop:33330000-0000-4000-8000-0000000000d1', '{}',
  '{"kind":"chat","content":"Hallo"}', '[]', '[]', null);
select pg_temp.ok(exists (select 1 from public.chat_messages where task_id = (select first from said)
  and role = 'pet' and content = 'Hallo'), 'the reply is in the chat');

update public.agent_tasks set created_at = now() - interval '2 days'
  where user_id = '33330000-0000-4000-8000-00000000000a' and state = 'pending';
select pg_temp.ok(pg_temp.claim() -> 'task' = 'null', 'old messages are not answered any more');
select pg_temp.say('drei');
insert into public.system_kill_switches (scope, enabled) values ('agent', true)
  on conflict (scope) do update set enabled = true;
select pg_temp.ok(pg_temp.claim() -> 'task' = 'null', 'the emergency stop holds back every reply');
update public.system_kill_switches set enabled = false where scope = 'agent';
select pg_temp.ok(pg_temp.claim() -> 'task' <> 'null', 'and replies resume afterwards');

select pg_temp.as_user('33330000-0000-4000-8000-00000000000a');
select pg_temp.expect_error($$select public.app_desktop_claim('33330000-0000-4000-8000-00000000000a',
  '33330000-0000-4000-8000-0000000000d1', 60)$$, '42501', 'clients cannot call the claim directly');
reset role;
delete from auth.users where id::text like '33330000-%';
do $$ begin raise notice 'ALL DESKTOP REPLY TESTS PASSED'; end $$;
