-- A suggestion for the user's next message, written by the pet with its reply (ADR 0042).
-- It lives and expires with the reply. The web app works without this migration, but then
-- shows no suggestions.
alter table public.chat_messages add column suggestion text
  check (char_length(suggestion) between 1 and 100);

-- As in phase 7, plus the suggestion.
create or replace function public.app_complete_task(
  p_task_id uuid, p_worker text, p_result jsonb, p_reply jsonb, p_memories jsonb,
  p_memory_proposals jsonb, p_run jsonb
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_task public.agent_tasks;
  v_reply public.chat_messages;
  v_mem jsonb;
  v_child uuid;
  v_full boolean := false;
begin
  v_task := public.leased_task(p_task_id, p_worker);
  perform public.insert_agent_run(v_task.user_id, v_task, p_run);

  if p_reply is not null then
    insert into public.chat_messages (user_id, pet_id, role, kind, content, ai_generated, task_id, suggestion)
      values (v_task.user_id, v_task.pet_id, 'pet', p_reply ->> 'kind', p_reply ->> 'content',
              coalesce((p_reply ->> 'ai_generated')::boolean, true), v_task.id,
              nullif(left(p_reply ->> 'suggestion', 100), ''))
      returning * into v_reply;
    perform public.chat_event(v_task.user_id, v_task.pet_id, v_reply.id);
  end if;

  for v_mem in select * from jsonb_array_elements(coalesce(p_memories, '[]')) loop
    -- Same capacity as user-created memories (app_memory_create): a full collection
    -- keeps the reply but does not store the memory, and says so in the result.
    -- Same per-user lock as app_memory_create: concurrent inserts cannot pass the cap.
    perform pg_advisory_xact_lock(hashtextextended('memories:' || v_task.user_id::text, 0));
    if (select count(*) from public.pet_memories where user_id = v_task.user_id) >= 2000 then
      v_full := true;
      continue;
    end if;
    insert into public.pet_memories (id, user_id, pet_id, kind, content, source, relevance, trust,
                                     sensitivity, origin_task_id, expires_at)
      values ((v_mem ->> 'id')::uuid, v_task.user_id, v_task.pet_id, v_mem ->> 'kind', v_mem ->> 'content',
              v_mem ->> 'source', (v_mem ->> 'relevance')::smallint, (v_mem ->> 'trust')::smallint,
              v_mem ->> 'sensitivity', v_task.id, (v_mem ->> 'expires_at')::timestamptz);
    insert into public.memory_history (memory_id, user_id, action, actor)
      values ((v_mem ->> 'id')::uuid, v_task.user_id, 'created', v_mem ->> 'source');
  end loop;

  for v_mem in select * from jsonb_array_elements(coalesce(p_memory_proposals, '[]')) loop
    insert into public.agent_tasks (user_id, pet_id, type, state, payload)
      values (v_task.user_id, v_task.pet_id, 'memory.save', 'waiting_for_approval',
              jsonb_build_object('kind', v_mem ->> 'kind', 'content', v_mem ->> 'content', 'parentTaskId', v_task.id))
      returning id into v_child;
    insert into public.agent_approvals (task_id, user_id, pet_id, action, summary, expires_at)
      values (v_child, v_task.user_id, v_task.pet_id, 'memory.save', left(v_mem ->> 'content', 500),
              now() + interval '7 days');
  end loop;

  update public.agent_tasks set state = 'completed',
         result = case when v_full then coalesce(p_result, '{}') || '{"skipped":"memory_full"}' else p_result end,
         error = null,
         lease_owner = null, lease_expires_at = null
    where id = v_task.id;
  return jsonb_build_object('completed', true, 'replyId', v_reply.id);
end $$;
