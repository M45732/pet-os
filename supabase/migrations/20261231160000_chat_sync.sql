-- The user's own message is a chat event too, so the other devices show it at once
-- instead of with the pet's reply. A rule-based reply already sends one hint for both.
-- Otherwise unchanged from phase 5; `create or replace` keeps the grants.
create or replace function public.app_chat_send(
  p_user_id uuid, p_idempotency_key uuid, p_request_hash text, p_pet_id uuid,
  p_text text, p_locale text, p_reply jsonb
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_replay jsonb;
  v_msg public.chat_messages;
  v_reply public.chat_messages;
  v_task_id uuid;
  v_response jsonb;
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

  insert into public.chat_messages (user_id, pet_id, role, kind, content)
    values (p_user_id, p_pet_id, 'user', 'chat', p_text) returning * into v_msg;

  if p_reply is not null then
    insert into public.chat_messages (user_id, pet_id, role, kind, content, ai_generated)
      values (p_user_id, p_pet_id, 'pet', p_reply ->> 'kind', p_reply ->> 'content', true)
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
