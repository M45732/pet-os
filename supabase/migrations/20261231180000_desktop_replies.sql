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

  -- A PC, worker or runner that went away while working blocks the user's next task.
  -- Recover it here too, because there may be no worker; the executor stays the same.
  update public.agent_tasks t set
      state = case when t.attempt + 1 >= t.max_attempts then 'failed' else 'pending' end,
      attempt = t.attempt + 1, error = 'lease expired', run_after = now(),
      lease_owner = null, lease_expires_at = null, runner_nonce = null
    where t.user_id = p_user_id and t.state = 'running' and t.lease_expires_at < now();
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

-- As in phase 5, plus: the consents of desktop replies, decided on the merged settings,
-- so that overlapping changes from two devices cannot leave the mode without them.
create or replace function public.app_update_ai_settings(p_user_id uuid, p_patch jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v public.ai_settings;
  v_old public.ai_settings;
begin
  if p_user_id is null or p_patch is null or jsonb_typeof(p_patch) <> 'object' then
    raise exception 'missing argument' using errcode = '22004';
  end if;
  if exists (select 1 from jsonb_object_keys(p_patch) k where k not in (
      'proactive_enabled', 'proactive_max_per_day', 'quiet_start', 'quiet_end', 'timezone', 'provider_mode',
      'byok_connection_id', 'daily_limit_micro_usd', 'monthly_limit_micro_usd', 'kill_agent',
      'kill_autonomous', 'kill_sensors', 'kill_runner', 'ai_consents')) then
    raise exception 'unknown setting' using errcode = '22023';
  end if;
  -- Serialize patches of one user: each merges into the latest stored values.
  perform pg_advisory_xact_lock(hashtextextended('ai_settings:' || p_user_id::text, 0));
  v_old := public.ai_settings_row(p_user_id);
  v := jsonb_populate_record(v_old, p_patch);
  v.user_id := p_user_id;
  v.updated_at := now();
  if v.provider_mode = 'byok' and (v.byok_connection_id is null or not exists (
      select 1 from public.provider_connections c
      where c.id = v.byok_connection_id and c.user_id = p_user_id and c.status = 'active')) then
    raise exception 'byok needs an active connection' using errcode = '22023';
  end if;
  -- Desktop replies live and end with the consents given for them. The consents were given
  -- for OpenAI, so another provider asks again.
  if v.provider_mode = 'desktop' and not
     v.ai_consents @> '["ai_processing", "third_country_transfer", "background_execution"]' then
    if p_patch ->> 'provider_mode' = 'desktop' then
      raise exception 'desktop replies need consent' using errcode = '22023';
    end if;
    v.provider_mode := 'managed';
    v.ai_consents := '[]';
  elsif v_old.provider_mode = 'desktop' and v.provider_mode <> 'desktop' and not p_patch ? 'ai_consents' then
    v.ai_consents := '[]';
  end if;

  insert into public.ai_settings values (v.*)
  on conflict (user_id) do update set
    proactive_enabled = excluded.proactive_enabled, proactive_max_per_day = excluded.proactive_max_per_day,
    quiet_start = excluded.quiet_start, quiet_end = excluded.quiet_end, timezone = excluded.timezone,
    provider_mode = excluded.provider_mode, byok_connection_id = excluded.byok_connection_id,
    daily_limit_micro_usd = excluded.daily_limit_micro_usd, monthly_limit_micro_usd = excluded.monthly_limit_micro_usd,
    kill_agent = excluded.kill_agent, kill_autonomous = excluded.kill_autonomous,
    kill_sensors = excluded.kill_sensors, kill_runner = excluded.kill_runner,
    ai_consents = excluded.ai_consents, updated_at = excluded.updated_at
  returning * into v;

  if v.kill_agent and not v_old.kill_agent then
    update public.agent_tasks set state = 'cancelled', error = 'kill switch', lease_owner = null,
        lease_expires_at = case when state = 'running' then lease_expires_at end
      where user_id = p_user_id and state in ('pending', 'running', 'waiting_for_approval');
    update public.agent_approvals set state = 'rejected', decided_at = now()
      where user_id = p_user_id and state = 'pending';
  end if;
  if v.kill_autonomous and not v_old.kill_autonomous then
    update public.agent_tasks set state = 'cancelled', error = 'kill switch', lease_owner = null,
        lease_expires_at = case when state = 'running' then lease_expires_at end
      where user_id = p_user_id and type = 'proactive.checkin' and state in ('pending', 'running');
  end if;
  if (v.kill_agent, v.kill_autonomous, v.kill_sensors, v.kill_runner)
     is distinct from (v_old.kill_agent, v_old.kill_autonomous, v_old.kill_sensors, v_old.kill_runner) then
    insert into public.audit_logs (user_id, action, target_type, metadata)
      values (p_user_id, 'agent.kill_switch', 'ai_settings',
              jsonb_build_object('agent', v.kill_agent, 'autonomous', v.kill_autonomous,
                                 'sensors', v.kill_sensors, 'runner', v.kill_runner));
  end if;
  return to_jsonb(v);
end $$;
