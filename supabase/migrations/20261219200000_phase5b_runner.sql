-- Phase 5b: Personal Runner (MASTER_PROMPT 11.6, ADR 0009, docs/PERSONAL_RUNTIME.md).
-- A runner is a user-controlled runtime with its own Ed25519 key. It pairs with a
-- one-time code, talks to the API over outbound HTTPS only, signs every request
-- (verified by the API before any of these functions run) and executes chat tasks
-- the worker handed off to it, with the user's own provider key that never leaves
-- the runner. Clients only read their own runtimes; every write is a function here.

-- ---------------------------------------------------------------- settings
alter table public.ai_settings drop constraint ai_settings_provider_mode_check;
alter table public.ai_settings add constraint ai_settings_provider_mode_check
  check (provider_mode in ('managed', 'byok', 'runner'));

-- ---------------------------------------------------------------- runtimes
create table public.runtimes (
  id uuid primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 50),
  runtime_mode text not null check (runtime_mode in ('personal_local', 'personal_remote', 'self_hosted')),
  -- Raw Ed25519 public key, base64url (43 characters).
  public_key text not null unique check (public_key ~ '^[A-Za-z0-9_-]{43}$'),
  status text not null default 'active' check (status in ('active', 'revoked')),
  client_version text check (client_version is null or char_length(client_version) <= 40),
  providers jsonb not null default '[]' check (jsonb_typeof(providers) = 'array'),
  paused boolean not null default false,
  -- Request timestamps (ms) must grow: replay protection for signed requests.
  last_seq bigint not null default 0,
  last_seen_at timestamptz,
  created_at timestamptz not null default now(),
  revoked_at timestamptz
);
create index runtimes_user_id_idx on public.runtimes (user_id);

-- One-time pairing codes; only the SHA-256 of the code is stored.
create table public.runtime_pairing_codes (
  code_hash text primary key check (code_hash ~ '^[0-9a-f]{64}$'),
  user_id uuid not null references auth.users (id) on delete cascade,
  expires_at timestamptz not null,
  used_at timestamptz,
  runtime_id uuid references public.runtimes (id) on delete set null,
  created_at timestamptz not null default now()
);
create index runtime_pairing_codes_user_id_idx on public.runtime_pairing_codes (user_id);

-- ---------------------------------------------------------------- tasks executed by a runner
alter table public.agent_tasks
  add column executor text not null default 'worker' check (executor in ('worker', 'runner')),
  add column runner_request jsonb check (runner_request is null or jsonb_typeof(runner_request) = 'object'),
  add column runner_nonce uuid,
  add column runtime_id uuid references public.runtimes (id) on delete set null,
  add column handed_off_at timestamptz,
  -- A finished runner task drops its prompt snapshot (it may hold memories).
  add constraint agent_tasks_runner_payload_check check (
    executor = 'worker' or runner_request is not null or state in ('completed', 'failed', 'cancelled'));
create index agent_tasks_runner_claim_idx on public.agent_tasks (user_id, run_after)
  where state = 'pending' and executor = 'runner';
create index agent_tasks_runtime_id_idx on public.agent_tasks (runtime_id);

alter table public.runtimes enable row level security;
alter table public.runtime_pairing_codes enable row level security;
revoke all on public.runtimes, public.runtime_pairing_codes from anon, authenticated;
-- last_seq is internal; the public key is the user's own and shown as a fingerprint.
grant select (id, user_id, name, runtime_mode, public_key, status, client_version, providers, paused,
              last_seen_at, created_at, revoked_at)
  on public.runtimes to authenticated;
create policy runtimes_select_own on public.runtimes
  for select to authenticated using (user_id = (select auth.uid()));
-- runtime_pairing_codes: no client access.
-- The new task metadata is exported like the other task columns (runner_request and
-- runner_nonce stay hidden).
grant select (executor, runtime_id, handed_off_at) on public.agent_tasks to authenticated;

-- ---------------------------------------------------------------- helpers
create function public.runtime_json(p public.runtimes) returns jsonb
language sql immutable set search_path = '' as $$
  select to_jsonb(p) - 'last_seq';
$$;

-- Accepts a signed request's sequence number (P0412 when replayed) for an active
-- runtime (P0403 otherwise) and returns the runtime, locked.
create function public.runtime_touch(p_runtime_id uuid, p_seq bigint) returns public.runtimes
language plpgsql security definer set search_path = '' as $$
declare
  v public.runtimes;
begin
  select * into v from public.runtimes where id = p_runtime_id for update;
  if not found or v.status <> 'active' then
    raise exception 'runtime not authorised' using errcode = 'P0403';
  end if;
  if p_seq is null or p_seq <= v.last_seq then
    raise exception 'request replayed' using errcode = 'P0412';
  end if;
  update public.runtimes set last_seq = p_seq, last_seen_at = now() where id = p_runtime_id
    returning * into v;
  return v;
end $$;

create function public.runner_killed(p_user_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.system_kill('agent') or public.system_kill('runner')
      or coalesce((select kill_agent or kill_runner from public.ai_settings where user_id = p_user_id), false);
$$;

create function public.disabled_providers() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(provider order by provider), '[]') from public.system_disabled_providers;
$$;

-- ---------------------------------------------------------------- pairing
create function public.app_create_pairing_code(p_user_id uuid, p_code_hash text, p_expires_at timestamptz)
returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if p_user_id is null or p_code_hash is null or p_expires_at is null then
    raise exception 'missing argument' using errcode = '22004';
  end if;
  if p_expires_at > now() + interval '15 minutes' then
    raise exception 'expiry too far' using errcode = '22023';
  end if;
  delete from public.runtime_pairing_codes where expires_at < now() - interval '1 day';
  if (select count(*) from public.runtime_pairing_codes
       where user_id = p_user_id and used_at is null and expires_at > now()) >= 5 then
    raise exception 'too many open pairing codes' using errcode = 'P0429';
  end if;
  insert into public.runtime_pairing_codes (code_hash, user_id, expires_at)
    values (p_code_hash, p_user_id, p_expires_at);
  return jsonb_build_object('expiresAt', p_expires_at);
end $$;

-- The code is single use: the first runner that presents it gets the runtime.
create function public.app_runner_pair(
  p_code_hash text, p_runtime_id uuid, p_public_key text, p_name text, p_runtime_mode text,
  p_client_version text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_code public.runtime_pairing_codes;
  v public.runtimes;
begin
  if p_code_hash is null or p_runtime_id is null or p_public_key is null then
    raise exception 'missing argument' using errcode = '22004';
  end if;
  select * into v_code from public.runtime_pairing_codes where code_hash = p_code_hash for update;
  -- Same answer for unknown, used and expired codes.
  if not found or v_code.used_at is not null or v_code.expires_at <= now() then
    raise exception 'invalid pairing code' using errcode = 'P0404';
  end if;
  if (select count(*) from public.runtimes where user_id = v_code.user_id and status = 'active') >= 5 then
    raise exception 'too many runtimes' using errcode = 'P0429';
  end if;
  insert into public.runtimes (id, user_id, name, runtime_mode, public_key, client_version)
    values (p_runtime_id, v_code.user_id, p_name, p_runtime_mode, p_public_key, p_client_version)
    returning * into v;
  update public.runtime_pairing_codes set used_at = now(), runtime_id = v.id where code_hash = p_code_hash;
  insert into public.audit_logs (user_id, action, target_type, target_id)
    values (v.user_id, 'runtime.pair', 'runtime', v.id::text);
  return public.runtime_json(v);
end $$;

-- Public key and status for signature verification (done by the API).
create function public.app_runner_lookup(p_runtime_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', id, 'user_id', user_id, 'public_key', public_key, 'status', status,
                            'runtime_mode', runtime_mode)
    from public.runtimes where id = p_runtime_id;
$$;

-- ---------------------------------------------------------------- heartbeat and claim
create function public.app_runner_heartbeat(
  p_runtime_id uuid, p_seq bigint, p_client_version text, p_providers jsonb, p_paused boolean,
  p_active_task_ids uuid[], p_lease_seconds integer
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v public.runtimes;
  v_renewed jsonb;
begin
  if p_lease_seconds not between 30 and 600 or jsonb_typeof(coalesce(p_providers, '[]')) <> 'array' then
    raise exception 'invalid argument' using errcode = '22023';
  end if;
  v := public.runtime_touch(p_runtime_id, p_seq);
  update public.runtimes set client_version = left(p_client_version, 40),
         providers = coalesce(p_providers, '[]'), paused = coalesce(p_paused, false)
    where id = v.id;
  with r as (
    update public.agent_tasks set lease_expires_at = now() + make_interval(secs => p_lease_seconds)
      where id = any (coalesce(p_active_task_ids, '{}')) and state = 'running'
        and lease_owner = 'runtime:' || v.id::text and lease_expires_at > now()
      returning id)
  select coalesce(jsonb_agg(id), '[]') into v_renewed from r;
  return jsonb_build_object('killed', public.runner_killed(v.user_id), 'renewed', v_renewed);
end $$;

-- Leases at most one handed-off task of the runtime's user. A fresh nonce per claim
-- makes the signed envelope single use.
create function public.app_runner_claim(p_runtime_id uuid, p_seq bigint, p_lease_seconds integer)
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
      and not exists (select 1 from public.agent_tasks c where c.user_id = t.user_id
                        and c.state = 'cancelled' and c.lease_expires_at > now())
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
    -- A worker started another task of this user meanwhile (one running task per user).
    return jsonb_build_object('killed', false, 'task', null);
  end;
  return jsonb_build_object('killed', false, 'task', jsonb_build_object(
    'id', v_task.id, 'user_id', v_task.user_id, 'pet_id', v_task.pet_id, 'type', v_task.type,
    'nonce', v_task.runner_nonce, 'lease_expires_at', v_task.lease_expires_at,
    'request', v_task.runner_request, 'runtime_mode', v.runtime_mode,
    'consents', coalesce((select ai_consents from public.ai_settings where user_id = v.user_id), '[]'),
    'disabled_providers', public.disabled_providers(),
    -- Current proactive settings: a queued check-in is checked again before it goes out.
    'proactive', (select jsonb_build_object(
        'enabled', coalesce(s.proactive_enabled, false),
        'blocked', coalesce(s.kill_autonomous, false) or public.system_kill('autonomous'),
        'quiet_start', coalesce(s.quiet_start, '21:00'), 'quiet_end', coalesce(s.quiet_end, '08:00'),
        'timezone', coalesce(s.timezone, 'Europe/Berlin'))
      from (select 1) one left join public.ai_settings s on s.user_id = v.user_id),
    'providers', v.providers,
    -- Other runners of the user that are online now, for the provider match.
    'peers', coalesce((select jsonb_agg(jsonb_build_object('runtime_mode', o.runtime_mode, 'providers', o.providers))
                         from public.runtimes o
                        where o.user_id = v.user_id and o.id <> v.id and o.status = 'active' and not o.paused
                          and o.last_seen_at > now() - interval '90 seconds'), '[]')));
end $$;

-- Gives a claimed task back to the queue untouched, for another runner of the user
-- whose providers fit it.
create function public.app_runner_release(p_runtime_id uuid, p_task_id uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  update public.agent_tasks set state = 'pending', lease_owner = null, lease_expires_at = null,
         runtime_id = null, runner_nonce = null
    where id = p_task_id and state = 'running' and executor = 'runner'
      and lease_owner = 'runtime:' || p_runtime_id::text;
  return found;
end $$;

-- Checks a result or failure report: the runtime holds the lease and the nonce matches.
-- Completion itself goes through app_complete_task / app_fail_task with worker 'runtime:<id>'.
create function public.app_runner_task(p_runtime_id uuid, p_seq bigint, p_task_id uuid, p_nonce uuid)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v public.runtimes;
  v_task public.agent_tasks;
begin
  v := public.runtime_touch(p_runtime_id, p_seq);
  select * into v_task from public.agent_tasks where id = p_task_id and user_id = v.user_id;
  if not found then raise exception 'task not found' using errcode = 'P0404'; end if;
  if v_task.state <> 'running' or v_task.lease_owner is distinct from 'runtime:' || v.id::text
     or v_task.runner_nonce is distinct from p_nonce or v_task.lease_expires_at <= now()
     or public.runner_killed(v.user_id) then
    raise exception 'lease lost' using errcode = 'P0410';
  end if;
  return jsonb_build_object('id', v_task.id, 'user_id', v_task.user_id, 'pet_id', v_task.pet_id,
    'type', v_task.type, 'attempt', v_task.attempt, 'max_attempts', v_task.max_attempts,
    'request', v_task.runner_request, 'runtime_mode', v.runtime_mode,
    'consents', coalesce((select ai_consents from public.ai_settings where user_id = v.user_id), '[]'),
    'disabled_providers', public.disabled_providers());
end $$;

-- ---------------------------------------------------------------- kill switch for in-flight runner tasks
-- A runner may no longer report a result once the user (or the operator) stopped runners.
create or replace function public.leased_task(p_task_id uuid, p_worker text) returns public.agent_tasks
language plpgsql security definer set search_path = '' as $$
declare
  v public.agent_tasks;
begin
  select * into v from public.agent_tasks where id = p_task_id for update;
  if not found then raise exception 'task not found' using errcode = 'P0404'; end if;
  if v.state <> 'running' or v.lease_owner is distinct from p_worker
     or (p_worker like 'runtime:%' and public.runner_killed(v.user_id)) then
    raise exception 'lease lost' using errcode = 'P0410';
  end if;
  return v;
end $$;

-- Deleting a memory also drops it from prompt snapshots that wait for a runner: those
-- tasks go back to the worker, which builds the prompt again. Finished tasks keep no
-- snapshot (see agent_tasks_clear_runner_nonce).
create or replace function public.memory_forget_copies(p_user_id uuid, p_memory_id uuid, p_origin_task_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_origin_task_id is not null then
    update public.agent_tasks set payload = payload - 'content', result = null
      where id = p_origin_task_id and user_id = p_user_id and type = 'memory.save';
    update public.agent_approvals set summary = '—'
      where task_id = p_origin_task_id and user_id = p_user_id;
    -- The cached approval.decide response repeats the summary.
    update public.command_requests set response = jsonb_set(response, '{approval,summary}', '"—"')
      where user_id = p_user_id and command = 'approval.decide'
        and response -> 'approval' ->> 'task_id' = p_origin_task_id::text;
  end if;
  update public.command_requests set response = response #- '{memory,content}'
    where user_id = p_user_id and command = 'memory.create'
      and response -> 'memory' ->> 'id' = p_memory_id::text;
  update public.agent_tasks set executor = 'worker', runner_request = null, handed_off_at = null,
         run_after = now()
    where user_id = p_user_id and executor = 'runner' and state = 'pending';
end $$;

-- ---------------------------------------------------------------- worker side
-- The worker built the prompt; the runner executes it. Needs an active runtime.
create function public.app_task_handoff(p_task_id uuid, p_worker text, p_request jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_task public.agent_tasks;
begin
  if p_request is null or jsonb_typeof(p_request) <> 'object' then
    raise exception 'invalid argument' using errcode = '22023';
  end if;
  v_task := public.leased_task(p_task_id, p_worker);
  if not exists (select 1 from public.runtimes where user_id = v_task.user_id and status = 'active') then
    raise exception 'no runtime' using errcode = 'P0409';
  end if;
  update public.agent_tasks set executor = 'runner', state = 'pending', runner_request = p_request,
         handed_off_at = now(), run_after = now(), lease_owner = null, lease_expires_at = null
    where id = v_task.id;
  return jsonb_build_object('handedOff', true);
end $$;

-- Handed-off tasks nobody claimed within 5 minutes fail with a visible notice.
create function public.app_expire_runner_tasks() returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_task public.agent_tasks;
  v_msg public.chat_messages;
  v_count integer := 0;
begin
  for v_task in
    select * from public.agent_tasks
     where executor = 'runner' and state = 'pending' and handed_off_at < now() - interval '5 minutes'
     order by handed_off_at limit 200
     for update skip locked
  loop
    update public.agent_tasks set state = 'failed', error = 'runner unavailable' where id = v_task.id;
    if v_task.type = 'chat.reply' then
      insert into public.chat_messages (user_id, pet_id, role, kind, content, ai_generated, task_id)
        values (v_task.user_id, v_task.pet_id, 'pet', 'notice',
                case when v_task.runner_request ->> 'locale' = 'en'
                  then 'Your personal runner is not reachable right now, so I cannot answer with AI. Check that it is running, or switch to the included AI in the settings.'
                  else 'Dein Personal Runner ist gerade nicht erreichbar, darum kann ich nicht mit KI antworten. Prüfe, ob er läuft, oder wechsle in den Einstellungen zur enthaltenen KI.'
                end, true, v_task.id)
        returning * into v_msg;
      perform public.chat_event(v_task.user_id, v_task.pet_id, v_msg.id);
    end if;
    v_count := v_count + 1;
  end loop;
  return v_count;
end $$;

-- ---------------------------------------------------------------- user side
-- Revocation: the runtime can no longer sign in; its running task goes back to the queue.
create function public.app_revoke_runtime(p_user_id uuid, p_runtime_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v public.runtimes;
begin
  update public.runtimes set status = 'revoked', revoked_at = coalesce(revoked_at, now())
    where id = p_runtime_id and user_id = p_user_id
    returning * into v;
  if not found then raise exception 'runtime not found' using errcode = 'P0404'; end if;
  update public.agent_tasks set state = 'pending', lease_owner = null, lease_expires_at = null,
         runner_nonce = null, error = 'runtime revoked'
    where lease_owner = 'runtime:' || v.id::text and state = 'running';
  insert into public.audit_logs (user_id, action, target_type, target_id)
    values (p_user_id, 'runtime.revoke', 'runtime', v.id::text);
  return jsonb_build_object('revoked', true, 'runtimeId', v.id);
end $$;

-- ---------------------------------------------------------------- managed worker skips runner tasks
create or replace function public.app_claim_tasks(p_worker text, p_limit integer, p_lease_seconds integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_claimed jsonb;
  v_id uuid;
  v_user uuid;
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

  -- Same fair, one-running-per-user claim as phase 5, limited to worker tasks.
  v_claimed := '[]'::jsonb;
  for v_user in
    select t.user_id from public.agent_tasks t
    left join public.ai_settings s on s.user_id = t.user_id
    where t.state = 'pending' and t.executor = 'worker' and t.run_after <= now()
      and not coalesce(s.kill_agent, false)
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

-- A finished task keeps no nonce: nothing can be signed for it any more.
create function public.agent_tasks_clear_runner_nonce() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.runner_nonce := null;
  new.runner_request := null;
  return new;
end $$;
create trigger agent_tasks_clear_runner_nonce
  before update of state on public.agent_tasks
  for each row when (new.state in ('completed', 'failed', 'cancelled')
                     and (new.runner_nonce is not null or new.runner_request is not null))
  execute function public.agent_tasks_clear_runner_nonce();
revoke all on function public.agent_tasks_clear_runner_nonce() from public, anon, authenticated;

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.runtime_json(public.runtimes)',
    'public.runtime_touch(uuid, bigint)',
    'public.runner_killed(uuid)',
    'public.disabled_providers()',
    'public.app_create_pairing_code(uuid, text, timestamptz)',
    'public.app_runner_pair(text, uuid, text, text, text, text)',
    'public.app_runner_lookup(uuid)',
    'public.app_runner_heartbeat(uuid, bigint, text, jsonb, boolean, uuid[], integer)',
    'public.app_runner_claim(uuid, bigint, integer)',
    'public.app_runner_task(uuid, bigint, uuid, uuid)',
    'public.app_runner_release(uuid, uuid)',
    'public.app_task_handoff(uuid, text, jsonb)',
    'public.app_expire_runner_tasks()',
    'public.app_revoke_runtime(uuid, uuid)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
