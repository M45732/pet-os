-- Chat replies written on the user's own PC with the user's ChatGPT plan (ADR 0034).
-- The desktop app claims the open chat.reply tasks of its user; the worker leaves them alone.

alter table public.ai_settings drop constraint ai_settings_provider_mode_check;
alter table public.ai_settings add constraint ai_settings_provider_mode_check
  check (provider_mode in ('managed', 'byok', 'runner', 'desktop'));

-- As in phase 5b, plus: no worker named like a desktop, no chat replies of desktop users.
create or replace function public.app_claim_tasks(p_worker text, p_limit integer, p_lease_seconds integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_claimed jsonb;
  v_id uuid;
  v_user uuid;
  v_row public.agent_tasks;
begin
  if p_worker is null or p_worker !~ '^[A-Za-z0-9_.:-]{1,80}$' or p_worker like 'runtime:%' or p_worker like 'desktop:%'
     or p_limit not between 1 and 50 or p_lease_seconds not between 5 and 600 then
    raise exception 'invalid argument' using errcode = '22023';
  end if;

  -- Expired leases (workers and runners) go back to the queue of the same executor.
  update public.agent_tasks t set
      state = case when t.attempt + 1 >= t.max_attempts then 'failed' else 'pending' end,
      attempt = t.attempt + 1,
      error = 'lease expired',
      run_after = now() + make_interval(secs => least(600, 5 * power(2, t.attempt))),
      lease_owner = null, lease_expires_at = null, runner_nonce = null
    where t.state = 'running' and t.lease_expires_at < now();

  update public.agent_approvals a set state = 'expired'
    where a.state = 'pending' and a.expires_at < now();
  update public.agent_tasks t set state = 'cancelled', error = 'approval expired'
    where t.state = 'waiting_for_approval'
      and exists (select 1 from public.agent_approvals a where a.task_id = t.id and a.state = 'expired');

  if public.system_kill('agent') then return '[]'::jsonb; end if;

  -- Same fair, one-running-per-user claim as phase 5, limited to worker tasks.
  v_claimed := '[]'::jsonb;
  for v_user in
    select t.user_id from public.agent_tasks t
    left join public.ai_settings s on s.user_id = t.user_id
    where t.state = 'pending' and t.executor = 'worker' and t.run_after <= now()
      and not coalesce(s.kill_agent, false)
      and not (t.type = 'chat.reply' and coalesce(s.provider_mode, '') = 'desktop')
      and not (t.type = 'proactive.checkin' and (coalesce(s.kill_autonomous, false) or public.system_kill('autonomous')))
      and not exists (select 1 from public.agent_tasks r where r.user_id = t.user_id and r.state = 'running')
      -- A cancelled run keeps its lease time as a budget reservation (phase 5).
      and not exists (select 1 from public.agent_tasks c where c.user_id = t.user_id
                        and c.state = 'cancelled' and c.lease_expires_at > now())
    group by t.user_id
    order by min(t.run_after), min(t.created_at)
    limit p_limit * 4
  loop
    exit when jsonb_array_length(v_claimed) >= p_limit;
    select t.id into v_id from public.agent_tasks t
      where t.user_id = v_user and t.state = 'pending' and t.executor = 'worker' and t.run_after <= now()
        and not (t.type = 'proactive.checkin' and (
          coalesce((select s.kill_autonomous from public.ai_settings s where s.user_id = v_user), false)
          or public.system_kill('autonomous')))
        and not (t.type = 'chat.reply' and coalesce(
          (select s.provider_mode from public.ai_settings s where s.user_id = v_user), '') = 'desktop')
      order by t.run_after, t.created_at
      limit 1
      for update skip locked;
    continue when not found;
    begin
      update public.agent_tasks t set state = 'running', lease_owner = p_worker,
             lease_expires_at = now() + make_interval(secs => p_lease_seconds)
        where t.id = v_id and t.state = 'pending'
        returning t.* into v_row;
      if found then
        v_claimed := v_claimed || jsonb_build_array(to_jsonb(v_row) - 'runner_request');
      end if;
    exception when unique_violation then
      null; -- another worker or the runner started a task of this user meanwhile
    end;
  end loop;
  return v_claimed;
end $$;

-- Leases the oldest open chat reply of this user to one of the user's own devices.
-- {"enabled": false} tells the app that the user chose another way in the meantime.
create function public.app_desktop_claim(p_user_id uuid, p_device_id uuid, p_lease_seconds integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_settings public.ai_settings;
  v_task public.agent_tasks;
begin
  if p_user_id is null or p_device_id is null or p_lease_seconds is null or p_lease_seconds not between 5 and 600 then
    raise exception 'invalid argument' using errcode = '22023';
  end if;
  if not exists (select 1 from public.devices d
                 where d.id = p_device_id and d.user_id = p_user_id and d.status = 'active') then
    raise exception 'device not found' using errcode = 'P0404';
  end if;
  v_settings := public.ai_settings_row(p_user_id);
  if v_settings.provider_mode is distinct from 'desktop' then
    return jsonb_build_object('enabled', false, 'task', null);
  end if;

  -- A PC that was switched off while answering: try again, without a worker's help.
  update public.agent_tasks t set
      state = case when t.attempt + 1 >= t.max_attempts then 'failed' else 'pending' end,
      attempt = t.attempt + 1, error = 'lease expired', run_after = now(),
      lease_owner = null, lease_expires_at = null
    where t.user_id = p_user_id and t.state = 'running' and t.lease_expires_at < now()
      and t.lease_owner like 'desktop:%';
  -- Nobody waits for an answer from the day before.
  update public.agent_tasks t set state = 'failed', error = 'too old'
    where t.user_id = p_user_id and t.type = 'chat.reply' and t.state = 'pending' and t.executor = 'worker'
      and t.created_at < now() - interval '24 hours';

  if v_settings.kill_agent or public.system_kill('agent') then
    return jsonb_build_object('enabled', true, 'task', null);
  end if;
  begin
    update public.agent_tasks t set state = 'running', lease_owner = 'desktop:' || p_device_id::text,
           lease_expires_at = now() + make_interval(secs => p_lease_seconds)
      where t.id = (select c.id from public.agent_tasks c
                    where c.user_id = p_user_id and c.type = 'chat.reply' and c.state = 'pending'
                      and c.executor = 'worker' and c.run_after <= now()
                    order by c.created_at, c.id limit 1 for update skip locked)
      returning t.* into v_task;
  exception when unique_violation then
    v_task := null; -- another task of this user is running
  end;
  return jsonb_build_object('enabled', true, 'task',
    case when v_task.id is null then null
         else jsonb_build_object('id', v_task.id, 'expiresAt', v_task.lease_expires_at) end);
end $$;

revoke all on function public.app_desktop_claim(uuid, uuid, integer) from public, anon, authenticated;
grant execute on function public.app_desktop_claim(uuid, uuid, integer) to service_role;

-- As in phase 5b, plus: a PC may not hand in a result after its deadline. Without a
-- worker nothing else ends such a lease before the next claim.
create or replace function public.leased_task(p_task_id uuid, p_worker text) returns public.agent_tasks
language plpgsql security definer set search_path = '' as $$
declare
  v public.agent_tasks;
begin
  select * into v from public.agent_tasks where id = p_task_id for update;
  if not found then raise exception 'task not found' using errcode = 'P0404'; end if;
  if v.state <> 'running' or v.lease_owner is distinct from p_worker
     or (p_worker like 'runtime:%' and public.runner_killed(v.user_id))
     or (p_worker like 'desktop:%' and v.lease_expires_at <= clock_timestamp()) then
    raise exception 'lease lost' using errcode = 'P0410';
  end if;
  return v;
end $$;
