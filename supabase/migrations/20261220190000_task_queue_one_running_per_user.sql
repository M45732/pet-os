-- Task queue fix (phase 9, found by scripts/load-test.mjs): concurrent workers could
-- claim two pending tasks of the same user at once, because each claim only saw the
-- other's "running" row after it committed. That broke the guarantee that per-user
-- AI budgets cannot race (plan section 26). The database now enforces at most one
-- running task per user, and both claim functions skip a user instead of failing.

-- Existing duplicates (none expected) would block the index: send them back to the queue.
update public.agent_tasks t set state = 'pending', lease_owner = null, lease_expires_at = null,
       runner_nonce = null
  where t.state = 'running'
    and exists (select 1 from public.agent_tasks r where r.user_id = t.user_id and r.state = 'running'
                and (r.lease_expires_at, r.id) > (t.lease_expires_at, t.id));

create unique index agent_tasks_one_running_per_user on public.agent_tasks (user_id)
  where state = 'running';

create or replace function public.app_claim_tasks(p_worker text, p_limit integer, p_lease_seconds integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_claimed jsonb;
  v_id uuid;
  v_row public.agent_tasks;
begin
  if p_worker is null or p_worker !~ '^[A-Za-z0-9_.:-]{1,80}$' or p_worker like 'runtime:%'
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

  -- One task per user, claimed row by row. The unique index
  -- agent_tasks_one_running_per_user makes a concurrent claim of another task of
  -- the same user wait for the first transaction and then fail; that user is
  -- skipped here (found by the phase 9 load test, docs/SCALING.md).
  v_claimed := '[]'::jsonb;
  for v_id in
    with candidates as (
      select t.id, t.user_id, t.run_after, t.created_at from public.agent_tasks t
      left join public.ai_settings s on s.user_id = t.user_id
      where t.state = 'pending' and t.executor = 'worker' and t.run_after <= now()
        and not coalesce(s.kill_agent, false)
        and not (t.type = 'proactive.checkin' and (coalesce(s.kill_autonomous, false) or public.system_kill('autonomous')))
        and not exists (select 1 from public.agent_tasks r where r.user_id = t.user_id and r.state = 'running')
      order by t.run_after, t.created_at
      limit p_limit * 4
      for update of t skip locked
    ), one_per_user as (
      select distinct on (c.user_id) c.id, c.run_after, c.created_at from candidates c
      order by c.user_id, c.run_after, c.created_at
    )
    select o.id from one_per_user o order by o.run_after, o.created_at limit p_limit
  loop
    begin
      update public.agent_tasks t set state = 'running', lease_owner = p_worker,
             lease_expires_at = now() + make_interval(secs => p_lease_seconds)
        where t.id = v_id and t.state = 'pending'
        returning t.* into v_row;
      if found then
        v_claimed := v_claimed || jsonb_build_array(to_jsonb(v_row) - 'runner_request');
      end if;
    exception when unique_violation then
      null; -- another worker or runner started a task of this user meanwhile
    end;
  end loop;
  return v_claimed;
end $$;

create or replace function public.app_runner_claim(p_runtime_id uuid, p_seq bigint, p_lease_seconds integer)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v public.runtimes;
  v_task public.agent_tasks;
begin
  if p_lease_seconds not between 30 and 600 then
    raise exception 'invalid argument' using errcode = '22023';
  end if;
  v := public.runtime_touch(p_runtime_id, p_seq);
  if public.runner_killed(v.user_id) then
    return jsonb_build_object('killed', true, 'task', null);
  end if;
  select t.* into v_task from public.agent_tasks t
    where t.user_id = v.user_id and t.executor = 'runner' and t.state = 'pending' and t.run_after <= now()
      and not exists (select 1 from public.agent_tasks r where r.user_id = t.user_id and r.state = 'running')
    order by t.run_after, t.created_at
    limit 1
    for update skip locked;
  if not found then
    return jsonb_build_object('killed', false, 'task', null);
  end if;
  begin
    update public.agent_tasks set state = 'running', lease_owner = 'runtime:' || v.id::text,
           lease_expires_at = now() + make_interval(secs => p_lease_seconds),
           runtime_id = v.id, runner_nonce = gen_random_uuid()
      where id = v_task.id
      returning * into v_task;
  exception when unique_violation then
    -- A worker started another task of this user meanwhile: try again later.
    return jsonb_build_object('killed', false, 'task', null);
  end;
  return jsonb_build_object('killed', false, 'task', jsonb_build_object(
    'id', v_task.id, 'user_id', v_task.user_id, 'pet_id', v_task.pet_id, 'type', v_task.type,
    'nonce', v_task.runner_nonce, 'lease_expires_at', v_task.lease_expires_at,
    'request', v_task.runner_request, 'runtime_mode', v.runtime_mode,
    'consents', coalesce((select ai_consents from public.ai_settings where user_id = v.user_id), '[]'),
    'disabled_providers', public.disabled_providers()));
end $$;
