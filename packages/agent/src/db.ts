import type { Database, Json } from '@pet-agent/database';

/**
 * The worker's only door to the database: the phase 5 SQL functions,
 * called with the service role (ADR 0010). Tests pass an in-memory fake.
 */

export interface TaskRow {
  id: string;
  user_id: string;
  pet_id: string;
  type: 'chat.reply' | 'proactive.checkin' | 'memory.save';
  state: string;
  payload: Record<string, unknown>;
  attempt: number;
  max_attempts: number;
}

export interface SettingsRow {
  proactive_enabled: boolean;
  proactive_max_per_day: number;
  quiet_start: string;
  quiet_end: string;
  timezone: string;
  provider_mode: 'managed' | 'byok' | 'runner';
  byok_connection_id: string | null;
  daily_limit_micro_usd: number;
  monthly_limit_micro_usd: number;
  kill_agent: boolean;
  kill_autonomous: boolean;
  ai_consents: string[];
}

export interface MemoryRow {
  id: string;
  kind: string;
  content: string;
  relevance: number;
  sensitivity: 'normal' | 'sensitive';
  expires_at: string | null;
  updated_at: string;
}

export interface TaskContext {
  task: TaskRow;
  settings: SettingsRow;
  pet: {
    id: string;
    name: string;
    species_id: string;
    stage: string;
    state: Record<string, unknown> | null;
  } | null;
  personality: {
    traits: Record<string, number>;
    baseline: Record<string, number>;
    version: number;
  } | null;
  personality_changes: { trait: string; delta: number; created_at: string }[];
  history: {
    id: string;
    role: 'user' | 'pet';
    kind: string;
    content: string;
    created_at: string;
  }[];
  memories: MemoryRow[];
  usage: { today: number; month: number };
  credential: {
    connection_id: string;
    provider: string;
    auth_type: string;
    consents: string[];
    key_id: string;
    wrapped_key: string;
    nonce: string;
    ciphertext: string;
  } | null;
  disabled_providers: string[];
  proactive_sent: string[];
  last_user_message_at: string | null;
  /** Profile locale, for tasks whose payload carries none (scheduled check-ins). */
  locale?: 'de' | 'en' | null;
  now: string;
}

export interface RunRecord {
  provider: string;
  model: string;
  runtime_mode: string;
  auth_type: string;
  input_tokens: number;
  output_tokens: number;
  cost_micro_usd: number;
  tools: string[];
  outcome: 'ok' | 'error' | 'blocked';
  error?: string | null;
  started_at: string;
  connection_id?: string | null;
}

export interface MemoryInsert {
  id: string;
  kind: string;
  content: string;
  source: 'user' | 'model' | 'system';
  relevance: number;
  trust: number;
  sensitivity: 'normal' | 'sensitive';
  expires_at: string | null;
}

export interface CompleteArgs {
  result: Record<string, unknown>;
  reply: { kind: 'chat' | 'proactive' | 'notice'; content: string } | null;
  memories: MemoryInsert[];
  proposals: { kind: string; content: string }[];
  run: RunRecord | null;
}

export interface ProactiveCandidate {
  user_id: string;
  /** null while the pet is still an egg: the row only advances the cursor. */
  pet_id: string | null;
  settings: SettingsRow;
  sent: string[];
  last_user_message_at: string | null;
}

export interface AgentDb {
  claim(worker: string, limit: number, leaseSeconds: number): Promise<TaskRow[]>;
  renew(taskId: string, worker: string, leaseSeconds: number): Promise<boolean>;
  context(taskId: string, worker: string): Promise<TaskContext>;
  complete(taskId: string, worker: string, args: CompleteArgs): Promise<void>;
  fail(
    taskId: string,
    worker: string,
    error: string,
    retryable: boolean,
    run: RunRecord | null,
  ): Promise<void>;
  /**
   * Records the usage of a model call whose task was cancelled or taken over while
   * the call was in flight, so the spend still counts against the budget.
   */
  recordLostRun(taskId: string, worker: string, run: RunRecord): Promise<void>;
  ensurePersonality(
    userId: string,
    petId: string,
    traits: Record<string, number>,
  ): Promise<NonNullable<TaskContext['personality']>>;
  /** Opted-in users ordered by id, after `after` (keyset pagination). */
  proactiveCandidates(limit: number, after?: string | null): Promise<ProactiveCandidate[]>;
  enqueue(
    userId: string,
    petId: string,
    type: TaskRow['type'],
    dedupeKey: string,
  ): Promise<string | null>;
  purgeExpiredMemories(): Promise<number>;
  /** Hands a prepared task to the user's personal runner; false when none is active. */
  handoff(taskId: string, worker: string, request: RunnerRequest): Promise<boolean>;
  expireRunnerTasks(): Promise<number>;
}

/** What the worker prepared for a runner (stored server-side, signed on claim). */
export interface RunnerRequest {
  locale: 'de' | 'en';
  petName: string;
  maxOutputTokens: number;
  messages: { role: 'system' | 'user' | 'assistant'; content: string }[];
}

/** SQLSTATE P0410: the lease is gone (another worker took over). */
export class LeaseLostError extends Error {
  constructor() {
    super('lease lost');
    this.name = 'LeaseLostError';
  }
}

type RpcResult = PromiseLike<{ data: unknown; error: { code: string; message: string } | null }>;
export interface AgentRpc {
  rpc<F extends keyof Database['public']['Functions']>(
    fn: F,
    args: Database['public']['Functions'][F]['Args'],
  ): RpcResult;
}

async function call<T>(
  rpc: AgentRpc,
  fn: keyof Database['public']['Functions'],
  args: Record<string, unknown>,
): Promise<T> {
  const { data, error } = await rpc.rpc(fn, args as never);
  if (error) {
    if (error.code === 'P0410') throw new LeaseLostError();
    throw new Error(`${fn} failed: ${error.code}`);
  }
  return data as T;
}

export function createAgentDb(rpc: AgentRpc): AgentDb {
  return {
    claim: (worker, limit, leaseSeconds) =>
      call<TaskRow[]>(rpc, 'app_claim_tasks', {
        p_worker: worker,
        p_limit: limit,
        p_lease_seconds: leaseSeconds,
      }),
    renew: (taskId, worker, leaseSeconds) =>
      call<boolean>(rpc, 'app_renew_lease', {
        p_task_id: taskId,
        p_worker: worker,
        p_lease_seconds: leaseSeconds,
      }),
    context: (taskId, worker) =>
      call<TaskContext>(rpc, 'app_task_context', { p_task_id: taskId, p_worker: worker }),
    async complete(taskId, worker, a) {
      await call(rpc, 'app_complete_task', {
        p_task_id: taskId,
        p_worker: worker,
        p_result: a.result as Json,
        p_reply: a.reply as Json,
        p_memories: a.memories as unknown as Json,
        p_memory_proposals: a.proposals as Json,
        p_run: a.run as unknown as Json,
      });
    },
    async recordLostRun(taskId, worker, run) {
      await call(rpc, 'app_record_lost_run', {
        p_task_id: taskId,
        p_worker: worker,
        p_run: run as unknown as Json,
      });
    },
    async fail(taskId, worker, error, retryable, run) {
      await call(rpc, 'app_fail_task', {
        p_task_id: taskId,
        p_worker: worker,
        p_error: error,
        p_retryable: retryable,
        p_run: run as unknown as Json,
      });
    },
    ensurePersonality: (userId, petId, traits) =>
      call(rpc, 'app_personality_ensure', { p_user_id: userId, p_pet_id: petId, p_traits: traits }),
    proactiveCandidates: (limit, after) =>
      call<ProactiveCandidate[]>(rpc, 'app_proactive_candidates', {
        p_limit: limit,
        p_after: after ?? null,
      }),
    enqueue: (userId, petId, type, dedupeKey) =>
      call<string | null>(rpc, 'app_enqueue_task', {
        p_user_id: userId,
        p_pet_id: petId,
        p_type: type,
        p_payload: {},
        p_dedupe_key: dedupeKey,
      }),
    purgeExpiredMemories: () => call<number>(rpc, 'app_purge_expired_memories', {}),
    async handoff(taskId, worker, request) {
      const { error } = await rpc.rpc('app_task_handoff', {
        p_task_id: taskId,
        p_worker: worker,
        p_request: request as unknown as Json,
      });
      if (!error) return true;
      if (error.code === 'P0409') return false;
      if (error.code === 'P0410') throw new LeaseLostError();
      throw new Error(`app_task_handoff failed: ${error.code}`);
    },
    expireRunnerTasks: () => call<number>(rpc, 'app_expire_runner_tasks', {}),
  };
}
