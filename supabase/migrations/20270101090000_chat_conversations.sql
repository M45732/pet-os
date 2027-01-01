-- Conversations of the chat (ADR 0038): start a new one, open an old one, delete one,
-- edit a message and ask for another reply. Every pet has one active conversation, the
-- one opened last, and every device shows it.
-- Safe to apply before the new API is deployed: the old calls keep working.

create table public.chat_conversations (
  id uuid primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  pet_id uuid not null references public.pets (id) on delete cascade,
  -- The beginning of the user's first message.
  title text check (char_length(title) between 1 and 80),
  created_at timestamptz not null default clock_timestamp(),
  opened_at timestamptz not null default clock_timestamp(),
  last_message_at timestamptz
);
create index chat_conversations_pet_idx on public.chat_conversations (pet_id, opened_at desc);
create index chat_conversations_user_id_idx on public.chat_conversations (user_id);

alter table public.chat_conversations enable row level security;
revoke all on public.chat_conversations from anon, authenticated;
grant select on public.chat_conversations to authenticated;
create policy chat_conversations_select_own on public.chat_conversations
  for select to authenticated using (user_id = (select auth.uid()));

-- What was said so far becomes the first conversation. It starts with the pet, so that
-- replies still know the PC tasks given before the first message (ADR 0037).
alter table public.chat_messages
  add column conversation_id uuid references public.chat_conversations (id) on delete cascade;
insert into public.chat_conversations (id, user_id, pet_id, title, created_at, opened_at, last_message_at)
  select gen_random_uuid(), p.user_id, p.id,
         (select nullif(btrim(left(m.content, 80)), '') from public.chat_messages m
           where m.pet_id = p.id and m.role = 'user' order by m.created_at, m.id limit 1),
         p.created_at, now(), x.last
    from public.pets p
    join (select pet_id, max(created_at) as last from public.chat_messages group by pet_id) x on x.pet_id = p.id;
update public.chat_messages m set conversation_id = c.id
  from public.chat_conversations c where c.pet_id = m.pet_id;
create index chat_messages_conversation_idx on public.chat_messages (conversation_id, created_at desc);

-- ---------------------------------------------------------------- helpers
create function public.chat_active_conversation(p_pet_id uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select c.id from public.chat_conversations c where c.pet_id = p_pet_id
    order by c.opened_at desc, c.id limit 1;
$$;

-- The conversation whose message a reply task answers; null for other tasks.
create function public.chat_conversation_of_task(p_task_id uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select m.conversation_id from public.agent_tasks t
    join public.chat_messages m on m.user_id = t.user_id
     and m.id = (case when t.payload ->> 'messageId' ~ '^[0-9a-f-]{36}$'
                      then (t.payload ->> 'messageId')::uuid end)
   where t.id = p_task_id;
$$;

-- The conversations of a pet are changed one request at a time.
create function public.chat_lock(p_pet_id uuid) returns void
language sql security definer set search_path = '' as $$
  select pg_advisory_xact_lock(hashtextextended('chat:' || p_pet_id::text, 0));
$$;

-- Every writer of messages (replies, reminders, briefings) ends up in the right
-- conversation: a reply in that of its message, everything else in the active one.
create function public.chat_messages_conversation() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.conversation_id is null and new.task_id is not null then
    new.conversation_id := public.chat_conversation_of_task(new.task_id);
  end if;
  if new.conversation_id is null then
    perform public.chat_lock(new.pet_id);
    new.conversation_id := public.chat_active_conversation(new.pet_id);
  end if;
  if new.conversation_id is null then
    new.conversation_id := gen_random_uuid();
    insert into public.chat_conversations (id, user_id, pet_id)
      values (new.conversation_id, new.user_id, new.pet_id);
  end if;
  update public.chat_conversations c set
      last_message_at = new.created_at,
      title = case when new.role = 'user' then coalesce(c.title, nullif(btrim(left(new.content, 80)), ''))
                   else c.title end
    where c.id = new.conversation_id;
  return new;
end $$;
create trigger chat_messages_conversation before insert on public.chat_messages
  for each row execute function public.chat_messages_conversation();
alter table public.chat_messages alter column conversation_id set not null;

-- Nobody waits for the replies to these messages any more.
create function public.chat_cancel_tasks(p_user_id uuid, p_message_ids uuid[]) returns void
language sql security definer set search_path = '' as $$
  update public.agent_tasks t set state = 'cancelled', error = 'cancelled by user', lease_owner = null,
      lease_expires_at = case when t.state = 'running' then t.lease_expires_at end
    where t.user_id = p_user_id and t.type = 'chat.reply' and t.state in ('pending', 'running')
      and t.id in (select m.task_id from public.chat_messages m
                    where m.id = any (p_message_ids) and m.role = 'user');
$$;

-- Hint for the other devices, ids only (ADR 0004). Not a stored event.
create function public.chat_changed_hint(p_pet_id uuid, p_conversation_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform realtime.send(
    jsonb_build_object('type', 'chat.changed', 'conversationId', p_conversation_id),
    'chat.changed', 'pet:' || p_pet_id::text, true);
end $$;

-- ---------------------------------------------------------------- chat.send
-- As before, plus: p_conversation_id is the conversation the user sees; it becomes the
-- active one. p_replaces is an edited message: it and everything after it go.
drop function public.app_chat_send(uuid, uuid, text, uuid, text, text, jsonb);
create function public.app_chat_send(
  p_user_id uuid, p_idempotency_key uuid, p_request_hash text, p_pet_id uuid,
  p_text text, p_locale text, p_reply jsonb,
  p_conversation_id uuid default null, p_replaces uuid default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_replay jsonb;
  v_msg public.chat_messages;
  v_reply public.chat_messages;
  v_task_id uuid;
  v_response jsonb;
  v_conversation uuid := p_conversation_id;
  v_old public.chat_messages;
begin
  if p_user_id is null or p_idempotency_key is null or p_request_hash is null or p_pet_id is null
     or p_text is null then
    raise exception 'missing argument' using errcode = '22004';
  end if;
  v_replay := public.device_command_replay(p_user_id, p_idempotency_key, p_request_hash, 'chat.send');
  if v_replay is not null then return v_replay; end if;
  if not exists (select 1 from public.pets where id = p_pet_id and user_id = p_user_id) then
    raise exception 'pet not found' using errcode = 'P0404';
  end if;
  -- Operator emergency stop: queue nothing; the API answers with a rule-based notice.
  if p_reply is null and public.system_kill('agent') then
    raise exception 'agent paused' using errcode = 'P0503';
  end if;

  perform public.chat_lock(p_pet_id);
  if p_replaces is not null then
    select * into v_old from public.chat_messages
      where id = p_replaces and user_id = p_user_id and pet_id = p_pet_id and role = 'user'
        and conversation_id = coalesce(p_conversation_id, conversation_id);
    if not found then raise exception 'message not found' using errcode = 'P0404'; end if;
    v_conversation := v_old.conversation_id;
    perform public.chat_cancel_tasks(p_user_id, (select array_agg(m.id) from public.chat_messages m
      where m.conversation_id = v_conversation and (m.created_at, m.id) >= (v_old.created_at, v_old.id)));
    -- Looks again: a reply may have been finished while the line above waited for its task.
    delete from public.chat_messages m
      where m.conversation_id = v_conversation and (m.created_at, m.id) >= (v_old.created_at, v_old.id);
    update public.chat_conversations set title = null where id = v_conversation
      and not exists (select 1 from public.chat_messages m
                       where m.conversation_id = v_conversation and m.role = 'user');
  end if;
  if v_conversation is not null then
    update public.chat_conversations set opened_at = clock_timestamp()
      where id = v_conversation and user_id = p_user_id and pet_id = p_pet_id;
    if not found then raise exception 'conversation not found' using errcode = 'P0404'; end if;
  end if;

  insert into public.chat_messages (user_id, pet_id, role, kind, content, conversation_id)
    values (p_user_id, p_pet_id, 'user', 'chat', p_text, v_conversation) returning * into v_msg;

  if p_reply is not null then
    insert into public.chat_messages (user_id, pet_id, role, kind, content, ai_generated, conversation_id)
      values (p_user_id, p_pet_id, 'pet', p_reply ->> 'kind', p_reply ->> 'content', true, v_msg.conversation_id)
      returning * into v_reply;
    perform public.chat_event(p_user_id, p_pet_id, v_reply.id);
    if p_reply ->> 'kind' = 'crisis' then
      -- Audit without content (plan 25: crisis protocol is traceable).
      insert into public.audit_logs (user_id, action, target_type, target_id)
        values (p_user_id, 'safety.crisis_path', 'chat_message', v_msg.id::text);
    end if;
  else
    insert into public.agent_tasks (user_id, pet_id, type, payload)
      values (p_user_id, p_pet_id, 'chat.reply',
              jsonb_build_object('messageId', v_msg.id, 'locale', coalesce(p_locale, 'de')))
      returning id into v_task_id;
    update public.chat_messages set task_id = v_task_id where id = v_msg.id;
    perform public.chat_event(p_user_id, p_pet_id, v_msg.id);
  end if;

  v_response := jsonb_build_object('message', to_jsonb(v_msg) - 'user_id', 'reply',
                                   case when v_reply.id is null then null else to_jsonb(v_reply) - 'user_id' end,
                                   'taskId', v_task_id, 'replayed', false);
  insert into public.command_requests (user_id, idempotency_key, command, request_hash, response)
    values (p_user_id, p_idempotency_key, 'chat.send', p_request_hash, v_response);
  return v_response;
end $$;

-- ---------------------------------------------------------------- chat.regenerate
-- Another reply to the last message of the user; the old one goes.
create function public.app_chat_regenerate(
  p_user_id uuid, p_idempotency_key uuid, p_request_hash text, p_message_id uuid, p_locale text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_replay jsonb;
  v_msg public.chat_messages;
  v_task_id uuid;
  v_response jsonb;
begin
  if p_user_id is null or p_idempotency_key is null or p_request_hash is null or p_message_id is null then
    raise exception 'missing argument' using errcode = '22004';
  end if;
  v_replay := public.device_command_replay(p_user_id, p_idempotency_key, p_request_hash, 'chat.regenerate');
  if v_replay is not null then return v_replay; end if;
  select * into v_msg from public.chat_messages
    where id = p_message_id and user_id = p_user_id and role = 'user';
  if not found then raise exception 'message not found' using errcode = 'P0404'; end if;
  perform public.chat_lock(v_msg.pet_id);
  -- Again under the lock: another device may have been faster.
  select * into v_msg from public.chat_messages where id = p_message_id;
  if not found then raise exception 'message not found' using errcode = 'P0404'; end if;
  if public.system_kill('agent')
     or coalesce((select s.kill_agent from public.ai_settings s where s.user_id = p_user_id), false) then
    raise exception 'agent paused' using errcode = 'P0503';
  end if;
  if exists (select 1 from public.chat_messages m
              where m.conversation_id = v_msg.conversation_id
                and (m.created_at, m.id) > (v_msg.created_at, v_msg.id)
                -- Rule-based safety answers stay as they are (plan 25).
                and (m.role = 'user' or m.kind in ('crisis', 'disclosure')))
     or exists (select 1 from public.agent_tasks t where t.id = v_msg.task_id
                 and (t.state in ('pending', 'running')
                      -- The message went to the PC: asking again could run it twice.
                      or coalesce((t.result ->> 'pcTask')::boolean, false)))
     -- Finished tasks are deleted after 90 days: nobody knows any more whether it went to the PC.
     or (v_msg.task_id is not null
         and not exists (select 1 from public.agent_tasks t where t.id = v_msg.task_id)) then
    raise exception 'nothing to regenerate' using errcode = 'P0410';
  end if;

  delete from public.chat_messages m
    where m.conversation_id = v_msg.conversation_id and m.role = 'pet' and m.kind in ('chat', 'notice')
      and (m.created_at, m.id) > (v_msg.created_at, v_msg.id)
      and (m.task_id = v_msg.task_id or (m.task_id is null and m.kind = 'notice'));
  insert into public.agent_tasks (user_id, pet_id, type, payload)
    values (p_user_id, v_msg.pet_id, 'chat.reply',
            jsonb_build_object('messageId', v_msg.id, 'locale', coalesce(p_locale, 'de')))
    returning id into v_task_id;
  update public.chat_messages set task_id = v_task_id where id = v_msg.id;
  update public.chat_conversations set opened_at = clock_timestamp() where id = v_msg.conversation_id;
  perform public.chat_changed_hint(v_msg.pet_id, v_msg.conversation_id);

  v_response := jsonb_build_object('taskId', v_task_id, 'replayed', false);
  insert into public.command_requests (user_id, idempotency_key, command, request_hash, response)
    values (p_user_id, p_idempotency_key, 'chat.regenerate', p_request_hash, v_response);
  return v_response;
end $$;

-- ---------------------------------------------------------------- chat.open
-- Opens a conversation, or starts it when the id is new. Safe to repeat.
create function public.app_chat_open(p_user_id uuid, p_pet_id uuid, p_conversation_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if p_user_id is null or p_pet_id is null or p_conversation_id is null then
    raise exception 'missing argument' using errcode = '22004';
  end if;
  if not exists (select 1 from public.pets where id = p_pet_id and user_id = p_user_id) then
    raise exception 'pet not found' using errcode = 'P0404';
  end if;
  perform public.chat_lock(p_pet_id);
  insert into public.chat_conversations (id, user_id, pet_id) values (p_conversation_id, p_user_id, p_pet_id)
    on conflict (id) do nothing;
  update public.chat_conversations set opened_at = clock_timestamp()
    where id = p_conversation_id and user_id = p_user_id and pet_id = p_pet_id;
  if not found then raise exception 'conversation not found' using errcode = 'P0404'; end if;
  -- Never more than one empty conversation.
  delete from public.chat_conversations c
    where c.pet_id = p_pet_id and c.id <> p_conversation_id
      and not exists (select 1 from public.chat_messages m where m.conversation_id = c.id);
  perform public.chat_changed_hint(p_pet_id, p_conversation_id);
  return jsonb_build_object('conversationId', p_conversation_id);
end $$;

-- ---------------------------------------------------------------- chat.delete
-- Deleting the active conversation starts an empty one: an older one would come back
-- unasked, and without any the pet would be told of PC tasks from the deleted one.
create function public.app_chat_delete(p_user_id uuid, p_conversation_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v public.chat_conversations;
  v_active uuid;
begin
  select * into v from public.chat_conversations where id = p_conversation_id and user_id = p_user_id;
  if not found then raise exception 'conversation not found' using errcode = 'P0404'; end if;
  perform public.chat_lock(v.pet_id);
  v_active := public.chat_active_conversation(v.pet_id);
  perform public.chat_cancel_tasks(p_user_id,
    (select array_agg(m.id) from public.chat_messages m where m.conversation_id = v.id));
  delete from public.chat_conversations where id = v.id;
  if v_active = v.id then
    v_active := gen_random_uuid();
    insert into public.chat_conversations (id, user_id, pet_id) values (v_active, p_user_id, v.pet_id);
  end if;
  perform public.chat_changed_hint(v.pet_id, v_active);
  return jsonb_build_object('deleted', true, 'conversationId', v_active);
end $$;

-- ---------------------------------------------------------------- PC commands
-- The conversation a command was given in, for its context. No foreign key: a
-- command of a deleted conversation must not look like one of another.
-- Null = before this migration.
alter table public.pc_commands add column conversation_id uuid;
create function public.pc_commands_conversation() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- A given one counts even if it is deleted by now: the command belongs to no other.
  new.conversation_id := coalesce(new.conversation_id, (select c.id from public.chat_conversations c where c.user_id = new.user_id
                            order by c.opened_at desc, c.id limit 1));
  return new;
end $$;
create trigger pc_commands_conversation before insert on public.pc_commands
  for each row execute function public.pc_commands_conversation();

-- As before, with the conversation: the pet may hand a message over after another one was opened.
drop function public.app_pc_command_create(uuid, uuid, text, uuid, uuid, text, jsonb, uuid);
create function public.app_pc_command_create(
  p_user_id uuid, p_idempotency_key uuid, p_request_hash text, p_command_id uuid,
  p_device_id uuid, p_text text, p_plan jsonb, p_session_id uuid,
  p_conversation_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_replay jsonb;
  v_device public.devices;
  v_row public.pc_commands;
  v_response jsonb;
begin
  if p_user_id is null or p_idempotency_key is null or p_request_hash is null
     or p_command_id is null or p_device_id is null or p_text is null then
    raise exception 'missing argument' using errcode = '22004';
  end if;
  v_replay := public.device_command_replay(p_user_id, p_idempotency_key, p_request_hash, 'pc.command.create');
  if v_replay is not null then return v_replay; end if;

  select * into v_device from public.devices where id = p_device_id and user_id = p_user_id for update;
  if not found then raise exception 'device not found' using errcode = 'P0404'; end if;
  if p_session_id is null or p_session_id = v_device.auth_session_id then
    raise exception 'a pc cannot command itself' using errcode = 'P0403';
  end if;
  if public.pc_commands_killed(p_user_id) then
    raise exception 'kill switch' using errcode = 'P0503';
  end if;
  if not public.pc_commands_allowed(v_device) then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  if v_device.last_seen_at is null or v_device.last_seen_at < now() - interval '75 seconds' then
    raise exception 'device offline' using errcode = 'P0410';
  end if;
  perform public.pc_commands_sweep(p_device_id);

  -- 23505 when another command is still active on this PC.
  insert into public.pc_commands (id, user_id, device_id, session_id, text, plan, expires_at, conversation_id)
    values (p_command_id, p_user_id, p_device_id, p_session_id, p_text,
            case when jsonb_typeof(p_plan) = 'array' then p_plan end, now() + interval '90 seconds',
            p_conversation_id)
    returning * into v_row;
  -- The sentence itself stays out of the audit log, which outlives the command.
  insert into public.audit_logs (user_id, action, target_type, target_id, metadata)
    values (p_user_id, 'pc.command.create', 'device', p_device_id::text,
            jsonb_build_object('commandId', p_command_id));
  perform public.pc_command_hint(v_row);

  v_response := jsonb_build_object('command', to_jsonb(v_row), 'replayed', false);
  insert into public.command_requests (user_id, idempotency_key, command, request_hash, response)
    values (p_user_id, p_idempotency_key, 'pc.command.create', p_request_hash,
            jsonb_build_object('command', to_jsonb(v_row), 'replayed', false));
  return v_response;
end $$;

-- ---------------------------------------------------------------- existing functions
-- As in phase 5, but the history is that of the task's conversation.
create or replace function public.app_task_context(p_task_id uuid, p_worker text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_task public.agent_tasks;
  v_settings public.ai_settings;
  v_cred jsonb;
  v_conversation uuid;
begin
  select * into v_task from public.agent_tasks where id = p_task_id;
  if not found then raise exception 'task not found' using errcode = 'P0404'; end if;
  if v_task.state <> 'running' or v_task.lease_owner is distinct from p_worker then
    raise exception 'lease lost' using errcode = 'P0410';
  end if;
  -- Emergency stop between claim and model call (docs/AGENT_ENGINE.md).
  if public.system_kill('agent')
     or (v_task.type = 'proactive.checkin' and public.system_kill('autonomous')) then
    raise exception 'kill switch' using errcode = 'P0410';
  end if;
  v_settings := public.ai_settings_row(v_task.user_id);
  v_conversation := coalesce(public.chat_conversation_of_task(v_task.id),
                             public.chat_active_conversation(v_task.pet_id));
  if v_settings.provider_mode = 'byok' and v_settings.byok_connection_id is not null then
    select jsonb_build_object('connection_id', c.id, 'provider', c.provider, 'auth_type', c.auth_type,
                              'consents', c.consents, 'key_id', k.key_id, 'wrapped_key', k.wrapped_key,
                              'nonce', k.nonce, 'ciphertext', k.ciphertext)
      into v_cred
      from public.provider_connections c join public.provider_credentials k on k.connection_id = c.id
      where c.id = v_settings.byok_connection_id and c.user_id = v_task.user_id and c.status = 'active';
  end if;
  return jsonb_build_object(
    'task', to_jsonb(v_task),
    'settings', to_jsonb(v_settings),
    'pet', (select jsonb_build_object('id', p.id, 'name', p.name, 'species_id', p.species_id, 'stage', p.stage,
                                      'state', s.state)
              from public.pets p left join public.pet_states s on s.pet_id = p.id
              where p.id = v_task.pet_id and p.user_id = v_task.user_id),
    'personality', (select to_jsonb(x) from public.pet_personalities x where x.pet_id = v_task.pet_id),
    'personality_changes', coalesce((select jsonb_agg(to_jsonb(c) order by c.created_at)
                                     from public.personality_changes c
                                     where c.pet_id = v_task.pet_id and c.created_at > now() - interval '7 days'), '[]'),
    -- The 30 messages up to and including the task's own message, so a reply
    -- task still finds its message when the user wrote more in the meantime.
    'history', coalesce((select jsonb_agg(h order by h.created_at, h.id) from (
                           select m.id, m.role, m.kind, m.content, m.created_at from public.chat_messages m
                           where m.conversation_id = v_conversation and m.user_id = v_task.user_id
                             and m.created_at <= coalesce(
                               (select a.created_at from public.chat_messages a
                                 where a.id = (case when v_task.payload ->> 'messageId' ~ '^[0-9a-f-]{36}$'
                                                    then (v_task.payload ->> 'messageId')::uuid end)
                                   and a.user_id = v_task.user_id), now())
                           order by m.created_at desc, m.id desc limit 30) h), '[]'),
    'conversation_id', v_conversation,
    'conversation_started_at', (select c.created_at from public.chat_conversations c where c.id = v_conversation),
    'locale', (select p.locale from public.profiles p where p.id = v_task.user_id),
    'memories', coalesce((select jsonb_agg(to_jsonb(m) order by m.updated_at desc) from (
                            select * from public.pet_memories m
                            where m.pet_id = v_task.pet_id and m.user_id = v_task.user_id
                              and (m.expires_at is null or m.expires_at > now())
                            -- the whole supported collection (2,000): ranking happens in
                            -- selectMemories, not by recency here
                            order by m.updated_at desc limit 2000) m), '[]'),
    'usage', public.agent_usage(v_task.user_id),
    'credential', v_cred,
    'disabled_providers', coalesce((select jsonb_agg(provider) from public.system_disabled_providers), '[]'),
    'proactive_sent', coalesce((select jsonb_agg(m.created_at) from public.chat_messages m
                                where m.user_id = v_task.user_id and m.kind = 'proactive'
                                  and m.created_at > now() - interval '2 days'), '[]'),
    'last_user_message_at', (select max(m.created_at) from public.chat_messages m
                             where m.user_id = v_task.user_id and m.role = 'user'),
    'now', now()
  );
end $$;

-- As in phase 5, plus the conversations.
create or replace function public.app_purge_expired_memories() returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_count integer;
begin
  with d as (delete from public.pet_memories where expires_at is not null and expires_at <= now()
             returning id, user_id)
  insert into public.memory_history (memory_id, user_id, action, actor)
    select id, user_id, 'expired', 'system' from d;
  get diagnostics v_count = row_count;
  delete from public.chat_messages where id in (
    select id from public.chat_messages where created_at < now() - interval '12 months' limit 5000);
  -- The title repeats the first message: it goes with the conversation.
  delete from public.chat_conversations where id in (
    select id from public.chat_conversations
     where coalesce(last_message_at, created_at) < now() - interval '12 months' limit 5000);
  delete from public.agent_tasks where id in (
    select id from public.agent_tasks
     where state in ('completed', 'failed', 'cancelled') and updated_at < now() - interval '90 days'
     limit 5000);
  delete from public.agent_runs where id in (
    select id from public.agent_runs where started_at < now() - interval '24 months' limit 5000);
  return v_count;
end $$;

-- ---------------------------------------------------------------- grants
do $$
declare
  f text;
begin
  foreach f in array array[
    'public.chat_active_conversation(uuid)', 'public.chat_conversation_of_task(uuid)', 'public.chat_lock(uuid)',
    'public.chat_messages_conversation()', 'public.pc_commands_conversation()', 'public.chat_cancel_tasks(uuid, uuid[])',
    'public.chat_changed_hint(uuid, uuid)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  foreach f in array array[
    'public.app_chat_send(uuid, uuid, text, uuid, text, text, jsonb, uuid, uuid)',
    'public.app_pc_command_create(uuid, uuid, text, uuid, uuid, text, jsonb, uuid, uuid)',
    'public.app_chat_regenerate(uuid, uuid, text, uuid, text)',
    'public.app_chat_open(uuid, uuid, uuid)',
    'public.app_chat_delete(uuid, uuid)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
