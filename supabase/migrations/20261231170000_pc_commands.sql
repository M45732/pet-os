-- PC control from the web (ADR 0031): the user sends one sentence to one of their
-- Windows PCs. Each row is one instruction in the sense of MASTER_PROMPT 13: bound to
-- a device, permitted by the user, short-lived and claimed exactly once. The PC asks
-- back through the same row and the user answers in the browser.
-- Service role only; clients read their own rows.

create table public.pc_commands (
  id uuid primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  device_id uuid not null references public.devices (id) on delete cascade,
  -- The auth session that sent it. The PC runs only what a browser sent that the user
  -- allowed there once, and only this browser may answer the questions.
  session_id uuid not null,
  text text not null check (char_length(text) between 1 and 500),
  -- The sentence as named actions (closed set), or null when only ChatGPT on the PC can read it.
  plan jsonb check (plan is null or jsonb_typeof(plan) = 'array'),
  status text not null default 'pending'
    check (status in ('pending', 'running', 'completed', 'failed', 'cancelled', 'expired')),
  cancel_requested boolean not null default false,
  steps jsonb not null default '[]' check (jsonb_typeof(steps) = 'array' and octet_length(steps::text) <= 65536),
  -- ChatGPT's last words.
  message text check (char_length(message) <= 1000),
  failure text check (failure ~ '^[a-z_]{2,40}$'),
  -- The open question of the PC; an answer counts for this id only.
  question_id uuid,
  question text check (char_length(question) <= 2000),
  question_expires_at timestamptz,
  answer boolean,
  created_at timestamptz not null default now(),
  -- Not claimed by then: never runs.
  expires_at timestamptz not null,
  claimed_at timestamptz,
  last_report_at timestamptz,
  finished_at timestamptz
);
create index pc_commands_user_id_idx on public.pc_commands (user_id, created_at desc);
create unique index pc_commands_one_active_per_device on public.pc_commands (device_id)
  where status in ('pending', 'running');

alter table public.pc_commands enable row level security;
revoke all on public.pc_commands from anon, authenticated;
grant select on public.pc_commands to authenticated;
create policy pc_commands_select_own on public.pc_commands
  for select to authenticated using (user_id = (select auth.uid()));

-- ---------------------------------------------------------------- helpers
-- Hint for the web page and the PC on the private pet topic (ADR 0004): ids only.
create function public.pc_command_hint(p_command public.pc_commands) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_pet uuid;
begin
  select id into v_pet from public.pets where user_id = p_command.user_id order by created_at limit 1;
  if v_pet is not null then
    perform realtime.send(
      jsonb_build_object('type', 'pc.command.changed', 'commandId', p_command.id,
                         'deviceId', p_command.device_id, 'status', p_command.status),
      'pc.command.changed', 'pet:' || v_pet::text, true);
  end if;
end $$;

-- The user's agent switch or the operator's stops every remote command.
create function public.pc_commands_killed(p_user_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.system_kill('agent')
    or coalesce((select s.kill_agent from public.ai_settings s where s.user_id = p_user_id), false);
$$;

-- Enabled, and the user switched on control from the web on that PC.
create function public.pc_commands_allowed(p_device public.devices) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_device.status = 'active' and p_device.platform = 'windows'
    and exists (select 1 from public.device_capabilities c
                where c.device_id = p_device.id and c.capability = 'action.execute_approved_task')
    and exists (select 1 from public.device_permissions p
                where p.device_id = p_device.id and p.permission = 'action.execute_approved_task' and p.granted);
$$;

-- Closes what nobody will finish: unclaimed commands past their time, and running
-- ones whose PC went silent.
create function public.pc_commands_sweep(p_device_id uuid) returns void
language sql security definer set search_path = '' as $$
  update public.pc_commands set
    status = case when status = 'pending' then 'expired' else 'failed' end,
    failure = case when status = 'pending' then 'pc_silent' else 'pc_lost' end,
    question_id = null, question = null, question_expires_at = null, finished_at = now()
  where device_id = p_device_id
    and ((status = 'pending' and expires_at <= now())
      or (status = 'running' and last_report_at <= now() - interval '60 seconds'));
$$;

-- ---------------------------------------------------------------- pc.command.create
-- p_session_id: the caller's auth session. The PC's own session may not send commands to
-- itself or answer its own questions, so its WebView cannot approve what it asks for.
create function public.app_pc_command_create(
  p_user_id uuid, p_idempotency_key uuid, p_request_hash text, p_command_id uuid,
  p_device_id uuid, p_text text, p_plan jsonb, p_session_id uuid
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
  insert into public.pc_commands (id, user_id, device_id, session_id, text, plan, expires_at)
    values (p_command_id, p_user_id, p_device_id, p_session_id, p_text,
            case when jsonb_typeof(p_plan) = 'array' then p_plan end, now() + interval '90 seconds')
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

-- ---------------------------------------------------------------- claim (PC)
-- The PC takes its waiting command, once. Same answer for unknown device and wrong token.
create function public.app_pc_command_claim(
  p_user_id uuid, p_device_id uuid, p_token_hash text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_device public.devices;
  v_row public.pc_commands;
begin
  select * into v_device from public.devices where id = p_device_id and user_id = p_user_id for update;
  if not found or p_token_hash is null or v_device.token_hash <> p_token_hash then
    raise exception 'device not authorised' using errcode = 'P0403';
  end if;
  perform public.pc_commands_sweep(p_device_id);
  if public.pc_commands_killed(p_user_id) or not public.pc_commands_allowed(v_device) then
    return null;
  end if;
  update public.pc_commands set status = 'running', claimed_at = now(), last_report_at = now()
    where device_id = p_device_id and user_id = p_user_id and status = 'pending' and expires_at > now()
    returning * into v_row;
  if not found then return null; end if;
  insert into public.audit_logs (user_id, action, target_type, target_id, metadata)
    values (p_user_id, 'pc.command.start', 'device', p_device_id::text,
            jsonb_build_object('commandId', v_row.id));
  perform public.pc_command_hint(v_row);
  return to_jsonb(v_row);
end $$;

-- ---------------------------------------------------------------- report (PC)
-- Progress, an open question or the end. Answers whether to stop and what the user said.
create function public.app_pc_command_report(
  p_user_id uuid, p_device_id uuid, p_token_hash text, p_command_id uuid,
  p_status text, p_steps jsonb, p_question_id uuid, p_question text, p_message text, p_failure text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_device public.devices;
  v_old public.pc_commands;
  v_new public.pc_commands;
  v_done boolean := p_status <> 'running';
begin
  select * into v_device from public.devices where id = p_device_id and user_id = p_user_id;
  if not found or p_token_hash is null or v_device.token_hash <> p_token_hash then
    raise exception 'device not authorised' using errcode = 'P0403';
  end if;
  if p_status not in ('running', 'completed', 'failed', 'cancelled') then
    raise exception 'invalid status' using errcode = '22023';
  end if;
  select * into v_old from public.pc_commands
    where id = p_command_id and device_id = p_device_id for update;
  if not found then raise exception 'command not found' using errcode = 'P0404'; end if;
  -- Already closed (silent for too long): the PC must not go on.
  if v_old.status <> 'running' then
    return jsonb_build_object('stop', true, 'answer', null);
  end if;

  update public.pc_commands set
    status = p_status,
    steps = coalesce(p_steps, steps),
    message = coalesce(p_message, message),
    failure = p_failure,
    question_id = case when v_done then null else p_question_id end,
    question = case when v_done then null else p_question end,
    question_expires_at = case
      when v_done or p_question_id is null then null
      when p_question_id is distinct from v_old.question_id then now() + interval '55 seconds'
      else v_old.question_expires_at end,
    answer = case when p_question_id is not null and p_question_id = v_old.question_id then v_old.answer end,
    last_report_at = now(),
    finished_at = case when v_done then now() end
  where id = p_command_id returning * into v_new;

  if v_done then
    insert into public.audit_logs (user_id, action, target_type, target_id, metadata)
      values (p_user_id, 'pc.command.finish', 'device', p_device_id::text,
              jsonb_build_object('commandId', p_command_id, 'status', p_status,
                                 'steps', jsonb_array_length(v_new.steps)));
  end if;
  -- Repeated polls change nothing and need no hint.
  if v_done or v_new.steps is distinct from v_old.steps
     or v_new.question_id is distinct from v_old.question_id then
    perform public.pc_command_hint(v_new);
  end if;
  return jsonb_build_object(
    'stop', v_new.cancel_requested or public.pc_commands_killed(p_user_id)
            or not public.pc_commands_allowed(v_device),
    'answer', v_new.answer);
end $$;

-- ---------------------------------------------------------------- pc.command.answer
create function public.app_pc_command_answer(
  p_user_id uuid, p_command_id uuid, p_question_id uuid, p_approve boolean, p_session_id uuid
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_row public.pc_commands;
begin
  if p_question_id is null or p_approve is null then
    raise exception 'missing argument' using errcode = '22004';
  end if;
  select * into v_row from public.pc_commands
    where id = p_command_id and user_id = p_user_id for update;
  if not found then raise exception 'command not found' using errcode = 'P0404'; end if;
  if p_session_id is null or exists (select 1 from public.devices d
                                     where d.id = v_row.device_id and d.auth_session_id = p_session_id) then
    raise exception 'a pc cannot answer itself' using errcode = 'P0403';
  end if;
  -- Another login of the account may be somebody else: the PC has not allowed it.
  if v_row.session_id <> p_session_id then
    raise exception 'answer in the browser that sent the command' using errcode = 'P0423';
  end if;
  -- First answer wins; a late or repeated one never reaches another question.
  if v_row.status <> 'running' or v_row.question_id is distinct from p_question_id
     or v_row.answer is not null or v_row.question_expires_at <= now() then
    raise exception 'question is closed' using errcode = 'P0410';
  end if;
  update public.pc_commands set answer = p_approve where id = p_command_id returning * into v_row;
  insert into public.audit_logs (user_id, action, target_type, target_id, metadata)
    values (p_user_id, 'pc.command.answer', 'device', v_row.device_id::text,
            jsonb_build_object('commandId', p_command_id, 'approved', p_approve));
  return to_jsonb(v_row);
end $$;

-- ---------------------------------------------------------------- pc.command.cancel
-- Stopping is always safe, so every session may do it, as often as it likes.
create function public.app_pc_command_cancel(p_user_id uuid, p_command_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_row public.pc_commands;
begin
  update public.pc_commands set
    cancel_requested = true,
    status = case when status = 'pending' then 'cancelled' else status end,
    finished_at = case when status = 'pending' then now() else finished_at end
  where id = p_command_id and user_id = p_user_id and status in ('pending', 'running')
    and not cancel_requested
  returning * into v_row;
  if found then
    insert into public.audit_logs (user_id, action, target_type, target_id, metadata)
      values (p_user_id, 'pc.command.cancel', 'device', v_row.device_id::text,
              jsonb_build_object('commandId', p_command_id));
    perform public.pc_command_hint(v_row);
  else
    select * into v_row from public.pc_commands where id = p_command_id and user_id = p_user_id;
    if not found then raise exception 'command not found' using errcode = 'P0404'; end if;
  end if;
  return to_jsonb(v_row);
end $$;

-- ---------------------------------------------------------------- retention
create function public.app_purge_pc_commands() returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_count integer;
begin
  delete from public.pc_commands where created_at < now() - interval '30 days';
  get diagnostics v_count = row_count;
  return v_count;
end $$;

-- ---------------------------------------------------------------- grants
do $$
declare
  f text;
begin
  foreach f in array array[
    'public.pc_command_hint(public.pc_commands)', 'public.pc_commands_killed(uuid)',
    'public.pc_commands_allowed(public.devices)', 'public.pc_commands_sweep(uuid)',
    'public.app_pc_command_create(uuid, uuid, text, uuid, uuid, text, jsonb, uuid)',
    'public.app_pc_command_claim(uuid, uuid, text)',
    'public.app_pc_command_report(uuid, uuid, text, uuid, text, jsonb, uuid, text, text, text)',
    'public.app_pc_command_answer(uuid, uuid, uuid, boolean, uuid)',
    'public.app_pc_command_cancel(uuid, uuid)', 'public.app_purge_pc_commands()'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    if f like 'public.app\_%' then
      execute format('grant execute on function %s to service_role', f);
    end if;
  end loop;
end $$;
