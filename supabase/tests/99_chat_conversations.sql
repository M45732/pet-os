-- Conversations of the chat (20270101090000_chat_conversations.sql) with two users (V, W).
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

insert into auth.users (id, email) values
  ('44440000-0000-4000-8000-00000000000a', 'v@example.test'),
  ('44440000-0000-4000-8000-00000000000b', 'w@example.test');
select public.app_commit_pet_command(u.id, gen_random_uuid(), 'h', 'pet.create', u.pet, null,
  '{"name":"Vio","species_id":"sprout"}', null,
  jsonb_build_object('rulesVersion', 1, 'simulatedUntil', now()), '[]', '[]', '[]')
  from (values ('44440000-0000-4000-8000-00000000000a'::uuid, '44440000-0000-4000-8000-0000000000a1'::uuid),
               ('44440000-0000-4000-8000-00000000000b'::uuid, '44440000-0000-4000-8000-0000000000b1'::uuid)) u (id, pet);

create function pg_temp.say(p_text text, p_conversation uuid default null, p_replaces uuid default null)
returns jsonb language sql as $$
  select public.app_chat_send('44440000-0000-4000-8000-00000000000a', gen_random_uuid(), 'h',
    '44440000-0000-4000-8000-0000000000a1', p_text, 'de', null, p_conversation, p_replaces) $$;
create function pg_temp.open(p_id uuid) returns jsonb language sql as $$
  select public.app_chat_open('44440000-0000-4000-8000-00000000000a', '44440000-0000-4000-8000-0000000000a1', p_id) $$;
create function pg_temp.again(p_id uuid) returns jsonb language sql as $$
  select public.app_chat_regenerate('44440000-0000-4000-8000-00000000000a', gen_random_uuid(), 'h', p_id, 'de') $$;
create function pg_temp.active() returns uuid language sql as $$
  select public.chat_active_conversation('44440000-0000-4000-8000-0000000000a1') $$;
-- The message texts of a conversation in order.
create function pg_temp.texts(p_id uuid) returns text language sql as $$
  select string_agg(content, ',' order by created_at, id) from public.chat_messages where conversation_id = p_id $$;
create function pg_temp.lease(p_task uuid) returns void language sql as $$
  update public.agent_tasks set state = 'running', lease_owner = 'w1', lease_expires_at = now() + interval '1 minute'
   where id = p_task $$;
create function pg_temp.answer(p_task uuid, p_text text, p_result jsonb default '{}') returns void language sql as $$
  select pg_temp.lease(p_task);
  select public.app_complete_task(p_task, 'w1', p_result, jsonb_build_object('kind', 'chat', 'content', p_text),
                                  '[]', '[]', null) $$;

set client_min_messages = notice;

-- The first message starts a conversation; the reply belongs to it, also after a switch.
create temp table t as select pg_temp.say('eins') as m1;
create temp table ids as select pg_temp.active() as first, '44440000-0000-4000-8000-0000000000c2'::uuid as second;
select pg_temp.ok((select title = 'eins' from public.chat_conversations where id = (select first from ids)),
                  'the first message names its conversation');
select pg_temp.open(second) from ids;
select pg_temp.ok(pg_temp.active() = second, 'a new conversation becomes the active one') from ids;
select pg_temp.answer((m1 ->> 'taskId')::uuid, 'antwort eins') from t;
select pg_temp.ok(pg_temp.texts(first) = 'eins,antwort eins' and pg_temp.texts(second) is null,
                  'a late reply goes to the conversation of its message') from ids;
select pg_temp.ok(pg_temp.active() = second, 'and does not bring that conversation back') from ids;

-- Only the messages of the conversation reach the model.
alter table t add m2 jsonb;
update t set m2 = pg_temp.say('zwei', (select second from ids));
select pg_temp.lease((m2 ->> 'taskId')::uuid) from t;
select pg_temp.ok((c -> 'history') @> '[{"content":"zwei"}]' and jsonb_array_length(c -> 'history') = 1
                  and (c ->> 'conversation_started_at')::timestamptz
                      = (select created_at from public.chat_conversations where id = (select second from ids)),
                  'the model sees only this conversation')
  from (select public.app_task_context((m2 ->> 'taskId')::uuid, 'w1') c from t) x;

-- Regenerate.
select pg_temp.expect_error(format('select pg_temp.again(%L)', m2 #>> '{message,id}'), 'P0410',
                            'no second reply while the first is being written') from t;
select pg_temp.answer((m2 ->> 'taskId')::uuid, 'antwort zwei') from t;
insert into public.chat_messages (user_id, pet_id, role, kind, content)
  values ('44440000-0000-4000-8000-00000000000a', '44440000-0000-4000-8000-0000000000a1', 'pet', 'reminder', 'Tee');
alter table t add r2 jsonb;
update t set r2 = pg_temp.again((m2 #>> '{message,id}')::uuid);
select pg_temp.ok(pg_temp.texts(second) = 'zwei,Tee', 'the old reply goes, a reminder stays') from ids;
select pg_temp.answer((r2 ->> 'taskId')::uuid, 'neu zwei') from t;
select pg_temp.ok(pg_temp.texts(second) = 'zwei,Tee,neu zwei', 'the new reply takes its place') from ids;
select pg_temp.expect_error(format(
  'select public.app_chat_regenerate(%L, gen_random_uuid(), ''h'', %L, ''de'')',
  '44440000-0000-4000-8000-00000000000b', m2 #>> '{message,id}'), 'P0404', 'not for another user') from t;

-- A message handed over to the PC must not run twice; safety answers stay.
alter table t add m3 jsonb;
update t set m3 = pg_temp.say('drei');
select pg_temp.expect_error(format('select pg_temp.again(%L)', m2 #>> '{message,id}'), 'P0410',
                            'only the last message gets another reply') from t;
select pg_temp.answer((m3 ->> 'taskId')::uuid, 'an den PC', '{"pcTask":true}') from t;
select pg_temp.expect_error(format('select pg_temp.again(%L)', m3 #>> '{message,id}'), 'P0410',
                            'nothing to regenerate after a PC task') from t;
-- After 90 days the task is gone, and with it the note that the PC had it.
begin;
delete from public.agent_tasks where id = (select (m3 ->> 'taskId')::uuid from t);
select pg_temp.expect_error(format('select pg_temp.again(%L)', m3 #>> '{message,id}'), 'P0410',
                            'an old message may have gone to the PC') from t;
rollback;
alter table t add crisis jsonb;
update t set crisis = public.app_chat_send('44440000-0000-4000-8000-00000000000a', gen_random_uuid(), 'h',
  '44440000-0000-4000-8000-0000000000a1', 'krise', 'de', '{"kind":"crisis","content":"hilfe"}');
select pg_temp.expect_error(format('select pg_temp.again(%L)', crisis #>> '{message,id}'), 'P0410',
                            'a crisis answer stays') from t;

-- Edit: the message and everything after it go, open replies are cancelled.
alter table t add m4 jsonb, add m5 jsonb;
update t set m4 = pg_temp.say('vier');
select pg_temp.expect_error(format('select pg_temp.say(''x'', %L, %L)', (select first from ids), m2 #>> '{message,id}'),
                            'P0404', 'an edited message must be in the conversation') from t;
update t set m5 = pg_temp.say('zwei b', (select second from ids), (m2 #>> '{message,id}')::uuid);
select pg_temp.ok(pg_temp.texts(second) = 'zwei b', 'an edit replaces the rest of the conversation') from ids;
select pg_temp.ok((select title = 'zwei b' from public.chat_conversations where id = second), 'and its title') from ids;
select pg_temp.ok((select state = 'cancelled' from public.agent_tasks where id = (m4 ->> 'taskId')::uuid),
                  'nobody answers a replaced message') from t;

-- Open: other users' ids, and at most one empty conversation.
select pg_temp.expect_error(format('select public.app_chat_open(%L, %L, %L)', '44440000-0000-4000-8000-00000000000b',
  '44440000-0000-4000-8000-0000000000b1', (select first from ids)), 'P0404', 'another user cannot open it');
select pg_temp.expect_error(format(
  'select public.app_chat_send(%L, gen_random_uuid(), ''h'', %L, ''x'', ''de'', null, %L)',
  '44440000-0000-4000-8000-00000000000b', '44440000-0000-4000-8000-0000000000b1', (select first from ids)),
  'P0404', 'or write into it');
select pg_temp.open(gen_random_uuid()), pg_temp.open(gen_random_uuid());
select pg_temp.ok((select count(*) = 3 from public.chat_conversations
                    where user_id = '44440000-0000-4000-8000-00000000000a'), 'one empty conversation at most');
select pg_temp.say('wieder hier', first) from ids;
select pg_temp.ok(pg_temp.active() = first, 'writing in an old conversation makes it the active one') from ids;

-- Row level security.
select set_config('request.jwt.claim.sub', '44440000-0000-4000-8000-00000000000b', false),
       set_config('request.jwt.claim.role', 'authenticated', false);
set role authenticated;
select pg_temp.ok((select count(*) = 0 from public.chat_conversations), 'others see nothing');
select pg_temp.expect_error('delete from public.chat_conversations', '42501', 'clients cannot write');
select set_config('request.jwt.claim.sub', '44440000-0000-4000-8000-00000000000a', false);
select pg_temp.ok((select count(*) = 3 from public.chat_conversations), 'the user sees the own ones');
reset role;

-- A PC command belongs to the conversation that was open when it was given.
insert into public.devices (id, user_id, platform, name, client_version, protocol_version, token_hash) values
  ('44440000-0000-4000-8000-0000000000d1', '44440000-0000-4000-8000-00000000000a', 'windows', 'PC', '0.1.0', 1, repeat('d', 64));
insert into public.pc_commands (id, user_id, device_id, session_id, text, expires_at)
  values (gen_random_uuid(), '44440000-0000-4000-8000-00000000000a', '44440000-0000-4000-8000-0000000000d1',
          gen_random_uuid(), 'Öffne Paint', now());
select pg_temp.ok((select conversation_id = pg_temp.active() from public.pc_commands where text = 'Öffne Paint'
                    and user_id = '44440000-0000-4000-8000-00000000000a'), 'a command knows its conversation');

-- Delete.
select pg_temp.expect_error(format('select public.app_chat_delete(%L, %L)', '44440000-0000-4000-8000-00000000000b',
                                   (select first from ids)), 'P0404', 'another user cannot delete it');
select public.app_chat_delete('44440000-0000-4000-8000-00000000000a', first) from ids;
select pg_temp.ok(pg_temp.texts(first) is null and pg_temp.active() not in (first, second)
                  and pg_temp.texts(pg_temp.active()) is null, 'deleting the active one starts an empty one') from ids;
select pg_temp.ok((select count(*) = 1 from public.agent_tasks where user_id = '44440000-0000-4000-8000-00000000000a'
                    and state = 'pending'), 'and cancels its open replies only');

-- Retention.
update public.chat_conversations set last_message_at = now() - interval '13 months' where id = (select second from ids);
select public.app_purge_expired_memories();
select pg_temp.ok(not exists (select 1 from public.chat_conversations where id = second), 'old ones are purged') from ids;
delete from auth.users where id = '44440000-0000-4000-8000-00000000000a';
select pg_temp.ok((select count(*) = 0 from public.chat_conversations
                    where user_id = '44440000-0000-4000-8000-00000000000a'), 'account deletion removes them');

\echo ALL CHAT CONVERSATION TESTS PASSED
