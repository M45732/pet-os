-- Phase 5: AI companion. Chat, memories, personality, agent tasks (queue, ADR 0005),
-- runs, approvals, AI settings with kill switches, BYOK provider connections with
-- server-only encrypted credentials (ADR 0008). docs/AGENT_ENGINE.md, ADR 0017.
-- The API and the worker decide with @pet-agent/core and commit through the app_*
-- functions below (service role only); clients only read their own rows.

-- ---------------------------------------------------------------- settings and kill switches
create table public.ai_settings (
  user_id uuid primary key references auth.users (id) on delete cascade,
  proactive_enabled boolean not null default false,
  proactive_max_per_day smallint not null default 2 check (proactive_max_per_day between 1 and 6),
  quiet_start text not null default '21:00' check (quiet_start ~ '^([01]\d|2[0-3]):[0-5]\d$'),
  quiet_end text not null default '08:00' check (quiet_end ~ '^([01]\d|2[0-3]):[0-5]\d$'),
  timezone text not null default 'Europe/Berlin' check (char_length(timezone) between 1 and 64),
  provider_mode text not null default 'managed' check (provider_mode in ('managed', 'byok')),
  byok_connection_id uuid,
  daily_limit_micro_usd integer not null default 50000 check (daily_limit_micro_usd between 0 and 500000),
  monthly_limit_micro_usd integer not null default 1000000 check (monthly_limit_micro_usd between 0 and 10000000),
  kill_agent boolean not null default false,
  kill_autonomous boolean not null default false,
  kill_sensors boolean not null default false,
  kill_runner boolean not null default false,
  -- Consents for AI processing given in the chat onboarding (plan 11.4, 25).
  ai_consents jsonb not null default '[]' check (jsonb_typeof(ai_consents) = 'array'),
  updated_at timestamptz not null default now()
);
create trigger ai_settings_set_updated_at before update on public.ai_settings
  for each row execute function public.set_updated_at();

-- System-wide switches (operators only). Rows here can only stop things.
create table public.system_kill_switches (
  scope text primary key check (scope in ('agent', 'autonomous', 'sensors', 'runner')),
  enabled boolean not null default false,
  reason text,
  updated_at timestamptz not null default now()
);
-- Runtime override of the provider registry: can only disable (plan 11.4).
create table public.system_disabled_providers (
  provider text primary key check (provider ~ '^[a-z_]{2,40}$'),
  reason text,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------- provider connections (BYOK)
create table public.provider_connections (
  id uuid primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  provider text not null check (provider ~ '^[a-z_]{2,40}$'),
  auth_type text not null check (auth_type in ('user_api_key', 'local_inference')),
  label text not null check (char_length(label) between 1 and 50),
  key_hint text not null check (char_length(key_hint) <= 8),
  consents jsonb not null default '[]' check (jsonb_typeof(consents) = 'array'),
  status text not null default 'active' check (status in ('active', 'revoked')),
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);
create index provider_connections_user_id_idx on public.provider_connections (user_id);
alter table public.ai_settings
  add constraint ai_settings_byok_connection_fk foreign key (byok_connection_id)
  references public.provider_connections (id) on delete set null;

-- Ciphertext only (AES-256-GCM, data key wrapped by the KEK). No client grants at all.
create table public.provider_credentials (
  connection_id uuid primary key references public.provider_connections (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  key_id text not null check (key_id ~ '^[A-Za-z0-9_-]{1,32}$'),
  wrapped_key text not null,
  nonce text not null,
  ciphertext text not null,
  created_at timestamptz not null default now()
);
create index provider_credentials_user_id_idx on public.provider_credentials (user_id);

-- ---------------------------------------------------------------- personality
create table public.pet_personalities (
  pet_id uuid primary key references public.pets (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  traits jsonb not null check (jsonb_typeof(traits) = 'object'),
  baseline jsonb not null check (jsonb_typeof(baseline) = 'object'),
  version bigint not null default 1 check (version >= 1),
  updated_at timestamptz not null default now()
);
create index pet_personalities_user_id_idx on public.pet_personalities (user_id);
create trigger pet_personalities_set_updated_at before update on public.pet_personalities
  for each row execute function public.set_updated_at();

create table public.personality_changes (
  id uuid primary key default gen_random_uuid(),
  pet_id uuid not null references public.pets (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  trait text not null check (trait ~ '^[a-z]{3,20}$'),
  delta smallint not null check (delta between -100 and 100 and delta <> 0),
  cause text not null check (char_length(cause) between 1 and 200),
  source text not null check (source in ('user', 'experience', 'reset', 'system')),
  created_at timestamptz not null default now()
);
create index personality_changes_pet_created_idx on public.personality_changes (pet_id, created_at desc);
create index personality_changes_user_id_idx on public.personality_changes (user_id);

-- ---------------------------------------------------------------- memories
create table public.pet_memories (
  id uuid primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  pet_id uuid not null references public.pets (id) on delete cascade,
  kind text not null check (kind in ('short_term', 'episodic', 'semantic', 'procedural', 'relationship', 'working')),
  content text not null check (char_length(content) between 1 and 500),
  source text not null check (source in ('user', 'model', 'system')),
  relevance smallint not null default 50 check (relevance between 0 and 100),
  trust smallint not null default 50 check (trust between 0 and 100),
  sensitivity text not null default 'normal' check (sensitivity in ('normal', 'sensitive')),
  origin_task_id uuid,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index pet_memories_pet_idx on public.pet_memories (pet_id, updated_at desc);
create index pet_memories_user_id_idx on public.pet_memories (user_id);
create index pet_memories_expires_idx on public.pet_memories (expires_at) where expires_at is not null;
create trigger pet_memories_set_updated_at before update on public.pet_memories
  for each row execute function public.set_updated_at();

-- Change and deletion history without the content (a deleted memory is really gone).
create table public.memory_history (
  id uuid primary key default gen_random_uuid(),
  memory_id uuid not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  action text not null check (action in ('created', 'updated', 'deleted', 'expired')),
  actor text not null check (actor in ('user', 'model', 'system')),
  created_at timestamptz not null default now()
);
create index memory_history_user_idx on public.memory_history (user_id, created_at desc);

-- ---------------------------------------------------------------- chat
create table public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  pet_id uuid not null references public.pets (id) on delete cascade,
  role text not null check (role in ('user', 'pet')),
  kind text not null check (kind in ('chat', 'crisis', 'disclosure', 'proactive', 'notice')),
  content text not null check (char_length(content) between 1 and 4000),
  ai_generated boolean not null default false,
  task_id uuid,
  created_at timestamptz not null default clock_timestamp()
);
create index chat_messages_pet_created_idx on public.chat_messages (pet_id, created_at desc);
create index chat_messages_user_id_idx on public.chat_messages (user_id);

-- ---------------------------------------------------------------- agent tasks (queue, ADR 0005)
create table public.agent_tasks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  pet_id uuid not null references public.pets (id) on delete cascade,
  type text not null check (type in ('chat.reply', 'proactive.checkin', 'memory.save')),
  state text not null default 'pending'
    check (state in ('pending', 'running', 'waiting_for_approval', 'completed', 'failed', 'cancelled')),
  payload jsonb not null default '{}' check (jsonb_typeof(payload) = 'object'),
  result jsonb,
  attempt integer not null default 0 check (attempt >= 0),
  max_attempts integer not null default 3 check (max_attempts between 1 and 10),
  run_after timestamptz not null default now(),
  lease_owner text,
  lease_expires_at timestamptz,
  dedupe_key text check (dedupe_key is null or char_length(dedupe_key) <= 120),
  error text check (error is null or char_length(error) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((state = 'running') = (lease_owner is not null and lease_expires_at is not null))
);
create index agent_tasks_claim_idx on public.agent_tasks (run_after) where state = 'pending';
create index agent_tasks_user_pending_idx on public.agent_tasks (user_id, run_after, created_at) where state = 'pending';
create index agent_tasks_lease_idx on public.agent_tasks (lease_expires_at) where state = 'running';
create index agent_tasks_user_idx on public.agent_tasks (user_id, created_at desc);
create index agent_tasks_pet_idx on public.agent_tasks (pet_id);
create unique index agent_tasks_dedupe_idx on public.agent_tasks (user_id, dedupe_key) where dedupe_key is not null;
create trigger agent_tasks_set_updated_at before update on public.agent_tasks
  for each row execute function public.set_updated_at();

create table public.agent_runs (
  id uuid primary key default gen_random_uuid(),
  task_id uuid references public.agent_tasks (id) on delete set null,
  user_id uuid not null references auth.users (id) on delete cascade,
  task_type text not null,
  provider text not null check (provider ~ '^[a-z_]{2,40}$'),
  model text not null check (char_length(model) between 1 and 100),
  runtime_mode text not null check (runtime_mode in ('managed_cloud', 'personal_local', 'personal_remote', 'self_hosted')),
  auth_type text not null check (auth_type in ('managed_api', 'user_api_key', 'official_subscription_oauth', 'local_inference')),
  input_tokens integer not null default 0 check (input_tokens >= 0),
  output_tokens integer not null default 0 check (output_tokens >= 0),
  cost_micro_usd integer not null default 0 check (cost_micro_usd >= 0),
  tools jsonb not null default '[]' check (jsonb_typeof(tools) = 'array'),
  outcome text not null check (outcome in ('ok', 'error', 'blocked')),
  error text check (error is null or char_length(error) <= 500),
  started_at timestamptz not null,
  finished_at timestamptz not null default now()
);
create index agent_runs_user_started_idx on public.agent_runs (user_id, started_at desc);
create index agent_runs_task_idx on public.agent_runs (task_id);

create table public.agent_approvals (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.agent_tasks (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  pet_id uuid not null references public.pets (id) on delete cascade,
  action text not null check (action ~ '^[a-z]+\.[a-z_]+$'),
  summary text not null check (char_length(summary) between 1 and 500),
  state text not null default 'pending' check (state in ('pending', 'approved', 'rejected', 'expired')),
  expires_at timestamptz not null,
  decided_at timestamptz,
  created_at timestamptz not null default now()
);
create index agent_approvals_user_idx on public.agent_approvals (user_id, created_at desc);
create index agent_approvals_task_idx on public.agent_approvals (task_id);
create index agent_approvals_pet_idx on public.agent_approvals (pet_id);

-- ---------------------------------------------------------------- RLS
alter table public.ai_settings enable row level security;
alter table public.system_kill_switches enable row level security;
alter table public.system_disabled_providers enable row level security;
alter table public.provider_connections enable row level security;
alter table public.provider_credentials enable row level security;
alter table public.pet_personalities enable row level security;
alter table public.personality_changes enable row level security;
alter table public.pet_memories enable row level security;
alter table public.memory_history enable row level security;
alter table public.chat_messages enable row level security;
alter table public.agent_tasks enable row level security;
alter table public.agent_runs enable row level security;
alter table public.agent_approvals enable row level security;

revoke all on public.ai_settings, public.system_kill_switches, public.system_disabled_providers,
  public.provider_connections, public.provider_credentials, public.pet_personalities,
  public.personality_changes, public.pet_memories, public.memory_history, public.chat_messages,
  public.agent_tasks, public.agent_runs, public.agent_approvals from anon, authenticated;

grant select on public.ai_settings, public.pet_personalities, public.personality_changes,
  public.pet_memories, public.memory_history, public.chat_messages, public.agent_runs,
  public.agent_approvals to authenticated;
-- Consents are visible, but never anything about the key beyond its hint.
grant select (id, user_id, provider, auth_type, label, key_hint, consents, status, created_at, last_used_at)
  on public.provider_connections to authenticated;
-- Lease internals and payloads stay server side.
grant select (id, user_id, pet_id, type, state, attempt, max_attempts, error, created_at, updated_at)
  on public.agent_tasks to authenticated;
-- provider_credentials, system_kill_switches, system_disabled_providers: no client access.

create policy ai_settings_select_own on public.ai_settings
  for select to authenticated using (user_id = (select auth.uid()));
create policy provider_connections_select_own on public.provider_connections
  for select to authenticated using (user_id = (select auth.uid()));
create policy pet_personalities_select_own on public.pet_personalities
  for select to authenticated using (user_id = (select auth.uid()));
create policy personality_changes_select_own on public.personality_changes
  for select to authenticated using (user_id = (select auth.uid()));
create policy pet_memories_select_own on public.pet_memories
  for select to authenticated using (user_id = (select auth.uid()));
create policy memory_history_select_own on public.memory_history
  for select to authenticated using (user_id = (select auth.uid()));
create policy chat_messages_select_own on public.chat_messages
  for select to authenticated using (user_id = (select auth.uid()));
create policy agent_tasks_select_own on public.agent_tasks
  for select to authenticated using (user_id = (select auth.uid()));
create policy agent_runs_select_own on public.agent_runs
  for select to authenticated using (user_id = (select auth.uid()));
create policy agent_approvals_select_own on public.agent_approvals
  for select to authenticated using (user_id = (select auth.uid()));

-- ---------------------------------------------------------------- helpers
create function public.ai_settings_row(p_user_id uuid) returns public.ai_settings
language plpgsql security definer set search_path = '' as $$
declare
  v public.ai_settings;
begin
  select * into v from public.ai_settings where user_id = p_user_id;
  if not found then
    v := row(p_user_id, false, 2, '21:00', '08:00', 'Europe/Berlin', 'managed', null, 50000, 1000000,
             false, false, false, false, '[]'::jsonb, null)::public.ai_settings;
  end if;
  return v;
end $$;

create function public.system_kill(p_scope text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select enabled from public.system_kill_switches where scope = p_scope), false);
$$;

create function public.chat_event(p_user_id uuid, p_pet_id uuid, p_message_id uuid) returns void
language sql security definer set search_path = '' as $$
  insert into public.events (type, user_id, pet_id, source, payload, correlation_id, sensitivity)
    values ('chat.message.created', p_user_id, p_pet_id, 'server',
            jsonb_build_object('messageId', p_message_id), p_message_id, 'low');
$$;

create function public.agent_usage(p_user_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'today', coalesce(sum(cost_micro_usd) filter (where auth_type = 'managed_api'
                      and started_at >= date_trunc('day', now() at time zone 'UTC') at time zone 'UTC'), 0),
    'month', coalesce(sum(cost_micro_usd) filter (where auth_type = 'managed_api'
                      and started_at >= date_trunc('month', now() at time zone 'UTC') at time zone 'UTC'), 0))
  from public.agent_runs
  where user_id = p_user_id and started_at >= date_trunc('month', now() at time zone 'UTC') at time zone 'UTC';
$$;

create function public.insert_agent_run(p_user_id uuid, p_task public.agent_tasks, p_run jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_run is null then return; end if;
  insert into public.agent_runs (task_id, user_id, task_type, provider, model, runtime_mode, auth_type,
                                 input_tokens, output_tokens, cost_micro_usd, tools, outcome, error, started_at)
    values (p_task.id, p_user_id, p_task.type, p_run ->> 'provider', p_run ->> 'model',
            p_run ->> 'runtime_mode', p_run ->> 'auth_type',
            coalesce((p_run ->> 'input_tokens')::integer, 0), coalesce((p_run ->> 'output_tokens')::integer, 0),
            coalesce((p_run ->> 'cost_micro_usd')::integer, 0), coalesce(p_run -> 'tools', '[]'),
            p_run ->> 'outcome', left(p_run ->> 'error', 500), (p_run ->> 'started_at')::timestamptz);
  if p_run ->> 'connection_id' is not null then
    update public.provider_connections set last_used_at = now()
      where id = (p_run ->> 'connection_id')::uuid and user_id = p_user_id;
  end if;
end $$;

-- Locks the task and checks that p_worker still holds its lease (P0410 otherwise).
create function public.leased_task(p_task_id uuid, p_worker text) returns public.agent_tasks
language plpgsql security definer set search_path = '' as $$
declare
  v public.agent_tasks;
begin
  select * into v from public.agent_tasks where id = p_task_id for update;
  if not found then raise exception 'task not found' using errcode = 'P0404'; end if;
  if v.state <> 'running' or v.lease_owner is distinct from p_worker then
    raise exception 'lease lost' using errcode = 'P0410';
  end if;
  return v;
end $$;

-- ---------------------------------------------------------------- chat.send
-- p_reply: {"kind","content"} when the API answered by rule (crisis, disclosure,
-- notice); null enqueues a chat.reply task for the worker.
create function public.app_chat_send(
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
  end if;

  v_response := jsonb_build_object('message', to_jsonb(v_msg) - 'user_id', 'reply',
                                   case when v_reply.id is null then null else to_jsonb(v_reply) - 'user_id' end,
                                   'taskId', v_task_id, 'replayed', false);
  insert into public.command_requests (user_id, idempotency_key, command, request_hash, response)
    values (p_user_id, p_idempotency_key, 'chat.send', p_request_hash, v_response);
  return v_response;
end $$;

-- ---------------------------------------------------------------- queue: claim, renew
-- Returns up to p_limit claimed tasks. First recovers expired leases (worker crash):
-- back to pending with attempt + 1 and backoff, or failed after max_attempts.
-- At most one running task per user, so per-user budgets cannot race.
-- At most one running task per user, enforced by the database: a concurrent claim
-- of another task of the same user waits for the first transaction and then fails
-- with a unique violation; that user is skipped. Per-user budgets therefore never race.
create unique index agent_tasks_one_running_per_user on public.agent_tasks (user_id)
  where state = 'running';
create index agent_tasks_cancelled_in_flight_idx on public.agent_tasks (user_id, lease_expires_at)
  where state = 'cancelled' and lease_expires_at is not null;

create function public.app_claim_tasks(p_worker text, p_limit integer, p_lease_seconds integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_claimed jsonb;
  v_id uuid;
  v_user uuid;
  v_row public.agent_tasks;
begin
  if p_worker is null or p_worker !~ '^[A-Za-z0-9_.:-]{1,80}$' or p_limit not between 1 and 50
     or p_lease_seconds not between 5 and 600 then
    raise exception 'invalid argument' using errcode = '22023';
  end if;

  update public.agent_tasks t set
      state = case when t.attempt + 1 >= t.max_attempts then 'failed' else 'pending' end,
      attempt = t.attempt + 1,
      error = 'lease expired',
      run_after = now() + make_interval(secs => least(600, 5 * power(2, t.attempt))),
      lease_owner = null, lease_expires_at = null
    where t.state = 'running' and t.lease_expires_at < now();

  update public.agent_approvals a set state = 'expired'
    where a.state = 'pending' and a.expires_at < now();
  update public.agent_tasks t set state = 'cancelled', error = 'approval expired'
    where t.state = 'waiting_for_approval'
      and exists (select 1 from public.agent_approvals a where a.task_id = t.id and a.state = 'expired');

  if public.system_kill('agent') then return '[]'::jsonb; end if;

  -- Fair across users: pick users by their oldest eligible task first, then lock
  -- that user's oldest task. A backlog of one user cannot fill the window.
  v_claimed := '[]'::jsonb;
  for v_user in
    select t.user_id from public.agent_tasks t
    left join public.ai_settings s on s.user_id = t.user_id
    where t.state = 'pending' and t.run_after <= now()
      and not coalesce(s.kill_agent, false)
      and not (t.type = 'proactive.checkin' and (coalesce(s.kill_autonomous, false) or public.system_kill('autonomous')))
      and not exists (select 1 from public.agent_tasks r where r.user_id = t.user_id and r.state = 'running')
      -- A cancelled run keeps its lease time as a budget reservation: its provider
      -- request may still be running (RUN_TIMEOUT_MS < LEASE_MS) and is billed later.
      and not exists (select 1 from public.agent_tasks c where c.user_id = t.user_id
                        and c.state = 'cancelled' and c.lease_expires_at > now())
    group by t.user_id
    order by min(t.run_after), min(t.created_at)
    limit p_limit * 4
  loop
    exit when jsonb_array_length(v_claimed) >= p_limit;
    select t.id into v_id from public.agent_tasks t
      where t.user_id = v_user and t.state = 'pending' and t.run_after <= now()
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
        v_claimed := v_claimed || jsonb_build_array(to_jsonb(v_row));
      end if;
    exception when unique_violation then
      null; -- another worker started a task of this user meanwhile
    end;
  end loop;
  return v_claimed;
end $$;

create function public.app_renew_lease(p_task_id uuid, p_worker text, p_lease_seconds integer) returns boolean
language sql security definer set search_path = '' as $$
  with u as (
    update public.agent_tasks set lease_expires_at = now() + make_interval(secs => p_lease_seconds)
      where id = p_task_id and state = 'running' and lease_owner = p_worker and lease_expires_at > now()
      returning 1)
  select exists (select 1 from u);
$$;

-- ---------------------------------------------------------------- queue: context for one task
-- Everything the worker needs, bound to exactly this task's user and pet.
create function public.app_task_context(p_task_id uuid, p_worker text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_task public.agent_tasks;
  v_settings public.ai_settings;
  v_cred jsonb;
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
                           where m.pet_id = v_task.pet_id and m.user_id = v_task.user_id
                             and m.created_at <= coalesce(
                               (select a.created_at from public.chat_messages a
                                 where a.id = (case when v_task.payload ->> 'messageId' ~ '^[0-9a-f-]{36}$'
                                                    then (v_task.payload ->> 'messageId')::uuid end)
                                   and a.user_id = v_task.user_id), now())
                           order by m.created_at desc, m.id desc limit 30) h), '[]'),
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

-- ---------------------------------------------------------------- queue: complete, fail
-- p_reply:            {"kind","content"} pet message to store, or null
-- p_memories:         [{"id","kind","content","source","relevance","trust","sensitivity","expires_at"}]
--                     already reviewed by @pet-agent/core (memory.save tasks)
-- p_memory_proposals: [{"kind","content"}] model proposals; each becomes a memory.save
--                     task waiting for the user's approval
-- p_run:              agent run record or null
create function public.app_complete_task(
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
    insert into public.chat_messages (user_id, pet_id, role, kind, content, ai_generated, task_id)
      values (v_task.user_id, v_task.pet_id, 'pet', p_reply ->> 'kind', p_reply ->> 'content', true, v_task.id)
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

create function public.app_fail_task(
  p_task_id uuid, p_worker text, p_error text, p_retryable boolean, p_run jsonb
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_task public.agent_tasks;
  v_final boolean;
begin
  v_task := public.leased_task(p_task_id, p_worker);
  perform public.insert_agent_run(v_task.user_id, v_task, p_run);
  v_final := not p_retryable or v_task.attempt + 1 >= v_task.max_attempts;
  update public.agent_tasks set
      state = case when v_final then 'failed' else 'pending' end,
      attempt = attempt + 1,
      error = left(p_error, 500),
      run_after = now() + make_interval(secs => least(600, 5 * power(2, v_task.attempt))),
      lease_owner = null, lease_expires_at = null
    where id = v_task.id;
  return jsonb_build_object('failed', v_final);
end $$;

-- Usage of a model call whose task lost its lease while the call was in flight
-- (cancelled by the user or a kill switch, or taken over after expiry). The reply is
-- dropped, but the spend is recorded against the task's user so budgets hold.
create function public.app_record_lost_run(p_task_id uuid, p_worker text, p_run jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_task public.agent_tasks;
begin
  if p_run is null or p_worker is null then
    raise exception 'missing argument' using errcode = '22004';
  end if;
  select * into v_task from public.agent_tasks where id = p_task_id;
  if not found then return; end if; -- account deleted meanwhile
  if v_task.state = 'running' and v_task.lease_owner = p_worker then
    raise exception 'lease still held' using errcode = '22023';
  end if;
  perform public.insert_agent_run(v_task.user_id, v_task, p_run);
  -- The spend is booked: the cancelled run no longer reserves budget.
  update public.agent_tasks set lease_expires_at = null where id = p_task_id and state = 'cancelled';
end $$;

-- ---------------------------------------------------------------- scheduling
-- Proactive candidates: users who opted in, have a pet and no open check-in task.
-- Keyset pagination by user id (p_after) so every opted-in user is reached.
create function public.app_proactive_candidates(p_limit integer, p_after uuid default null) returns jsonb
language sql stable security definer set search_path = '' as $$
  -- pet_id may be null (no hatched pet yet): the caller skips the row but still
  -- uses its user id as the cursor.
  select coalesce(jsonb_agg(x order by x.user_id), '[]') from (
    select s.user_id, (select p.id from public.pets p where p.user_id = s.user_id and p.stage <> 'egg'
                       order by p.created_at limit 1) as pet_id,
           to_jsonb(s) as settings,
           coalesce((select jsonb_agg(m.created_at) from public.chat_messages m
                     where m.user_id = s.user_id and m.kind = 'proactive'
                       and m.created_at > now() - interval '2 days'), '[]') as sent,
           (select max(m.created_at) from public.chat_messages m
            where m.user_id = s.user_id and m.role = 'user') as last_user_message_at
    from public.ai_settings s
    where s.proactive_enabled and not s.kill_agent and not s.kill_autonomous
      and (p_after is null or s.user_id > p_after)
      and not public.system_kill('autonomous') and not public.system_kill('agent')
      and not exists (select 1 from public.agent_tasks t where t.user_id = s.user_id
                      and t.type = 'proactive.checkin' and t.state in ('pending', 'running'))
    order by s.user_id
    limit greatest(1, least(p_limit, 500))
  ) x;
$$;

create function public.app_enqueue_task(
  p_user_id uuid, p_pet_id uuid, p_type text, p_payload jsonb, p_dedupe_key text
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  if not exists (select 1 from public.pets where id = p_pet_id and user_id = p_user_id) then
    raise exception 'pet not found' using errcode = 'P0404';
  end if;
  insert into public.agent_tasks (user_id, pet_id, type, payload, dedupe_key)
    values (p_user_id, p_pet_id, p_type, coalesce(p_payload, '{}'), p_dedupe_key)
    on conflict (user_id, dedupe_key) where dedupe_key is not null do nothing
    returning id into v_id;
  return v_id;
end $$;

-- ---------------------------------------------------------------- approvals
create function public.app_decide_approval(
  p_user_id uuid, p_idempotency_key uuid, p_request_hash text, p_approval_id uuid, p_decision text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_replay jsonb;
  v_approval public.agent_approvals;
  v_response jsonb;
begin
  if p_user_id is null or p_idempotency_key is null or p_approval_id is null
     or p_decision not in ('approve', 'reject') then
    raise exception 'invalid argument' using errcode = '22023';
  end if;
  v_replay := public.device_command_replay(p_user_id, p_idempotency_key, p_request_hash, 'approval.decide');
  if v_replay is not null then return v_replay; end if;

  select * into v_approval from public.agent_approvals
    where id = p_approval_id and user_id = p_user_id for update;
  if not found then raise exception 'approval not found' using errcode = 'P0404'; end if;
  if v_approval.state <> 'pending' or v_approval.expires_at < now() then
    raise exception 'approval no longer pending' using errcode = 'P0410';
  end if;

  update public.agent_approvals set state = case when p_decision = 'approve' then 'approved' else 'rejected' end,
         decided_at = now()
    where id = v_approval.id returning * into v_approval;
  update public.agent_tasks set state = case when p_decision = 'approve' then 'pending' else 'cancelled' end,
         run_after = now()
    where id = v_approval.task_id and user_id = p_user_id and state = 'waiting_for_approval';
  insert into public.audit_logs (user_id, action, target_type, target_id, metadata)
    values (p_user_id, 'agent.approval.' || p_decision, 'agent_approval', v_approval.id::text,
            jsonb_build_object('action', v_approval.action));

  v_response := jsonb_build_object('approval', to_jsonb(v_approval) - 'user_id', 'replayed', false);
  insert into public.command_requests (user_id, idempotency_key, command, request_hash, response)
    values (p_user_id, p_idempotency_key, 'approval.decide', p_request_hash, v_response);
  return v_response;
end $$;

create function public.app_cancel_task(p_user_id uuid, p_task_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v public.agent_tasks;
begin
  update public.agent_tasks set state = 'cancelled', lease_owner = null,
         lease_expires_at = case when state = 'running' then lease_expires_at end,
         error = 'cancelled by user'
    where id = p_task_id and user_id = p_user_id and state in ('pending', 'running', 'waiting_for_approval')
    returning * into v;
  if not found then
    if exists (select 1 from public.agent_tasks where id = p_task_id and user_id = p_user_id) then
      raise exception 'task already finished' using errcode = 'P0410';
    end if;
    raise exception 'task not found' using errcode = 'P0404';
  end if;
  update public.agent_approvals set state = 'rejected', decided_at = now()
    where task_id = p_task_id and state = 'pending';
  return jsonb_build_object('cancelled', true, 'taskId', p_task_id);
end $$;

-- ---------------------------------------------------------------- settings
-- p_patch keys: proactive_enabled, proactive_max_per_day, quiet_start, quiet_end, timezone,
-- provider_mode, byok_connection_id, daily_limit_micro_usd, monthly_limit_micro_usd,
-- kill_agent, kill_autonomous, kill_sensors, kill_runner, ai_consents
create function public.app_update_ai_settings(p_user_id uuid, p_patch jsonb) returns jsonb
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

create function public.app_set_system_kill_switch(p_scope text, p_enabled boolean, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.system_kill_switches (scope, enabled, reason, updated_at)
    values (p_scope, p_enabled, p_reason, now())
    on conflict (scope) do update set enabled = excluded.enabled, reason = excluded.reason, updated_at = now();
  insert into public.audit_logs (action, target_type, target_id, metadata)
    values ('system.kill_switch', 'system', p_scope, jsonb_build_object('enabled', p_enabled));
  -- Switching on stops work that was already claimed: the lease is gone, so the
  -- worker cannot complete the task or publish a reply afterwards.
  if p_enabled and p_scope = 'agent' then
    update public.agent_tasks set state = 'cancelled', error = 'kill switch', lease_owner = null,
        lease_expires_at = case when state = 'running' then lease_expires_at end
      where state in ('pending', 'running', 'waiting_for_approval');
    update public.agent_approvals set state = 'rejected', decided_at = now() where state = 'pending';
  elsif p_enabled and p_scope = 'autonomous' then
    update public.agent_tasks set state = 'cancelled', error = 'kill switch', lease_owner = null,
        lease_expires_at = case when state = 'running' then lease_expires_at end
      where type = 'proactive.checkin' and state in ('pending', 'running');
  end if;
end $$;

-- ---------------------------------------------------------------- memories (user commands)
-- p_memory: {"id","pet_id","kind","content","sensitivity","relevance","trust","expires_at"}
-- reviewed by @pet-agent/core before the call.
create function public.app_memory_create(
  p_user_id uuid, p_idempotency_key uuid, p_request_hash text, p_memory jsonb
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_replay jsonb;
  v public.pet_memories;
  v_response jsonb;
begin
  if p_user_id is null or p_idempotency_key is null or p_memory is null then
    raise exception 'missing argument' using errcode = '22004';
  end if;
  v_replay := public.device_command_replay(p_user_id, p_idempotency_key, p_request_hash, 'memory.create');
  if v_replay is not null then return v_replay; end if;
  if not exists (select 1 from public.pets where id = (p_memory ->> 'pet_id')::uuid and user_id = p_user_id) then
    raise exception 'pet not found' using errcode = 'P0404';
  end if;
  -- Per-user lock (shared with app_complete_task): the capacity check and the insert are atomic.
  perform pg_advisory_xact_lock(hashtextextended('memories:' || p_user_id::text, 0));
  if (select count(*) from public.pet_memories where user_id = p_user_id) >= 2000 then
    raise exception 'too many memories' using errcode = 'P0429';
  end if;
  insert into public.pet_memories (id, user_id, pet_id, kind, content, source, relevance, trust, sensitivity, expires_at)
    values ((p_memory ->> 'id')::uuid, p_user_id, (p_memory ->> 'pet_id')::uuid, p_memory ->> 'kind',
            p_memory ->> 'content', 'user', (p_memory ->> 'relevance')::smallint, (p_memory ->> 'trust')::smallint,
            p_memory ->> 'sensitivity', (p_memory ->> 'expires_at')::timestamptz)
    returning * into v;
  insert into public.memory_history (memory_id, user_id, action, actor) values (v.id, p_user_id, 'created', 'user');
  v_response := jsonb_build_object('memory', to_jsonb(v) - 'user_id', 'replayed', false);
  insert into public.command_requests (user_id, idempotency_key, command, request_hash, response)
    values (p_user_id, p_idempotency_key, 'memory.create', p_request_hash, v_response);
  return v_response;
end $$;

create function public.app_memory_update(
  p_user_id uuid, p_memory_id uuid, p_content text, p_sensitivity text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v public.pet_memories;
begin
  -- A correction by the user raises trust: the user vouches for the content.
  update public.pet_memories set content = p_content, sensitivity = p_sensitivity, source = 'user', trust = 90
    where id = p_memory_id and user_id = p_user_id returning * into v;
  if not found then raise exception 'memory not found' using errcode = 'P0404'; end if;
  insert into public.memory_history (memory_id, user_id, action, actor) values (v.id, p_user_id, 'updated', 'user');
  return jsonb_build_object('memory', to_jsonb(v) - 'user_id');
end $$;

-- Removes the content of a memory from the places that kept a copy: the memory.save
-- task and its approval (model memories) and the cached memory.create response.
create function public.memory_forget_copies(p_user_id uuid, p_memory_id uuid, p_origin_task_id uuid) returns void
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
end $$;

create function public.app_memory_delete(p_user_id uuid, p_memory_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_origin uuid;
begin
  delete from public.pet_memories where id = p_memory_id and user_id = p_user_id
    returning origin_task_id into v_origin;
  if not found then raise exception 'memory not found' using errcode = 'P0404'; end if;
  perform public.memory_forget_copies(p_user_id, p_memory_id, v_origin);
  insert into public.memory_history (memory_id, user_id, action, actor) values (p_memory_id, p_user_id, 'deleted', 'user');
  return jsonb_build_object('deleted', true, 'memoryId', p_memory_id);
end $$;

-- Retention sweep (docs/PRIVACY.md): expired memories, chat older than 12 months,
-- finished tasks older than 90 days (approvals cascade), run logs older than 24 months.
-- Bounded batches; the worker calls it every 15 minutes. Returns the purged memories.
create function public.app_purge_expired_memories() returns integer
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
  delete from public.agent_tasks where id in (
    select id from public.agent_tasks
     where state in ('completed', 'failed', 'cancelled') and updated_at < now() - interval '90 days'
     limit 5000);
  delete from public.agent_runs where id in (
    select id from public.agent_runs where started_at < now() - interval '24 months' limit 5000);
  return v_count;
end $$;

-- ---------------------------------------------------------------- personality
create function public.app_personality_ensure(p_user_id uuid, p_pet_id uuid, p_traits jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v public.pet_personalities;
begin
  if not exists (select 1 from public.pets where id = p_pet_id and user_id = p_user_id) then
    raise exception 'pet not found' using errcode = 'P0404';
  end if;
  insert into public.pet_personalities (pet_id, user_id, traits, baseline)
    values (p_pet_id, p_user_id, p_traits, p_traits)
    on conflict (pet_id) do nothing;
  select * into v from public.pet_personalities where pet_id = p_pet_id;
  return to_jsonb(v);
end $$;

-- p_changes: [{"trait","delta","cause","source"}] as applied by @pet-agent/core.
create function public.app_personality_commit(
  p_user_id uuid, p_pet_id uuid, p_expected_version bigint, p_traits jsonb, p_changes jsonb
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v public.pet_personalities;
begin
  select * into v from public.pet_personalities where pet_id = p_pet_id and user_id = p_user_id for update;
  if not found then raise exception 'personality not found' using errcode = 'P0404'; end if;
  if v.version <> p_expected_version then raise exception 'stale personality version' using errcode = 'P0410'; end if;
  update public.pet_personalities set traits = p_traits, version = version + 1
    where pet_id = p_pet_id returning * into v;
  insert into public.personality_changes (pet_id, user_id, trait, delta, cause, source)
    select p_pet_id, p_user_id, c ->> 'trait', (c ->> 'delta')::smallint, c ->> 'cause', c ->> 'source'
    from jsonb_array_elements(coalesce(p_changes, '[]')) c;
  return to_jsonb(v);
end $$;

-- ---------------------------------------------------------------- provider connections
-- p_connection: {"id","provider","auth_type","label","key_hint","consents"}
-- p_credential: {"key_id","wrapped_key","nonce","ciphertext"} (encrypted by the API)
create function public.app_provider_connect(
  p_user_id uuid, p_idempotency_key uuid, p_request_hash text, p_connection jsonb, p_credential jsonb
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_replay jsonb;
  v public.provider_connections;
  v_response jsonb;
begin
  if p_user_id is null or p_idempotency_key is null or p_connection is null or p_credential is null then
    raise exception 'missing argument' using errcode = '22004';
  end if;
  v_replay := public.device_command_replay(p_user_id, p_idempotency_key, p_request_hash, 'provider.connect');
  if v_replay is not null then return v_replay; end if;
  if (select count(*) from public.provider_connections where user_id = p_user_id and status = 'active') >= 10 then
    raise exception 'too many connections' using errcode = 'P0429';
  end if;
  insert into public.provider_connections (id, user_id, provider, auth_type, label, key_hint, consents)
    values ((p_connection ->> 'id')::uuid, p_user_id, p_connection ->> 'provider', p_connection ->> 'auth_type',
            p_connection ->> 'label', p_connection ->> 'key_hint', coalesce(p_connection -> 'consents', '[]'))
    returning * into v;
  insert into public.provider_credentials (connection_id, user_id, key_id, wrapped_key, nonce, ciphertext)
    values (v.id, p_user_id, p_credential ->> 'key_id', p_credential ->> 'wrapped_key',
            p_credential ->> 'nonce', p_credential ->> 'ciphertext');
  insert into public.audit_logs (user_id, action, target_type, target_id, metadata)
    values (p_user_id, 'provider.connect', 'provider_connection', v.id::text,
            jsonb_build_object('provider', v.provider));
  v_response := jsonb_build_object('connection', to_jsonb(v) - 'user_id', 'replayed', false);
  insert into public.command_requests (user_id, idempotency_key, command, request_hash, response)
    values (p_user_id, p_idempotency_key, 'provider.connect', p_request_hash, v_response);
  return v_response;
end $$;

-- Revoking deletes the ciphertext; the metadata row stays for the usage history.
create function public.app_provider_revoke(p_user_id uuid, p_connection_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  update public.provider_connections set status = 'revoked'
    where id = p_connection_id and user_id = p_user_id;
  if not found then raise exception 'connection not found' using errcode = 'P0404'; end if;
  delete from public.provider_credentials where connection_id = p_connection_id;
  update public.ai_settings set provider_mode = 'managed', byok_connection_id = null
    where user_id = p_user_id and byok_connection_id = p_connection_id;
  insert into public.audit_logs (user_id, action, target_type, target_id)
    values (p_user_id, 'provider.revoke', 'provider_connection', p_connection_id::text);
  return jsonb_build_object('revoked', true, 'connectionId', p_connection_id);
end $$;

-- ---------------------------------------------------------------- grants
do $$
declare
  f text;
begin
  foreach f in array array[
    'public.ai_settings_row(uuid)', 'public.system_kill(text)', 'public.chat_event(uuid, uuid, uuid)',
    'public.agent_usage(uuid)', 'public.insert_agent_run(uuid, public.agent_tasks, jsonb)',
    'public.leased_task(uuid, text)', 'public.memory_forget_copies(uuid, uuid, uuid)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  foreach f in array array[
    'public.app_chat_send(uuid, uuid, text, uuid, text, text, jsonb)',
    'public.app_claim_tasks(text, integer, integer)',
    'public.app_renew_lease(uuid, text, integer)',
    'public.app_task_context(uuid, text)',
    'public.app_complete_task(uuid, text, jsonb, jsonb, jsonb, jsonb, jsonb)',
    'public.app_fail_task(uuid, text, text, boolean, jsonb)',
    'public.app_record_lost_run(uuid, text, jsonb)',
    'public.app_proactive_candidates(integer, uuid)',
    'public.app_enqueue_task(uuid, uuid, text, jsonb, text)',
    'public.app_decide_approval(uuid, uuid, text, uuid, text)',
    'public.app_cancel_task(uuid, uuid)',
    'public.app_update_ai_settings(uuid, jsonb)',
    'public.app_set_system_kill_switch(text, boolean, text)',
    'public.app_memory_create(uuid, uuid, text, jsonb)',
    'public.app_memory_update(uuid, uuid, text, text)',
    'public.app_memory_delete(uuid, uuid)',
    'public.app_purge_expired_memories()',
    'public.app_personality_ensure(uuid, uuid, jsonb)',
    'public.app_personality_commit(uuid, uuid, bigint, jsonb, jsonb)',
    'public.app_provider_connect(uuid, uuid, text, jsonb, jsonb)',
    'public.app_provider_revoke(uuid, uuid)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
