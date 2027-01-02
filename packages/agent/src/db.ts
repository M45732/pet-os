import type { BillingState } from '@pet-agent/core';
import type { Database, Json } from '@pet-agent/database';

/**
 * The worker's only door to the database: the phase 5 SQL functions,
 * called with the service role (ADR 0010). Tests pass an in-memory fake.
 */

export interface TaskRow {
  id: string;
  user_id: string;
  pet_id: string;
  type: 'chat.reply' | 'proactive.checkin' | 'memory.save' | 'schedule.run' | 'tool.execute';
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
  provider_mode: 'managed' | 'byok' | 'runner' | 'desktop';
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
  /** When the conversation in `history` began (ADR 0038). */
  conversation_id?: string | null;
  conversation_started_at?: string | null;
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
  reply: {
    kind: 'chat' | 'proactive' | 'notice' | 'reminder' | 'briefing';
    content: string;
    /** false for template text (briefings without AI, tool notices). Default true. */
    ai_generated?: boolean;
    /** What the user might say next (ADR 0042). */
    suggestion?: string | null;
  } | null;
  memories: MemoryInsert[];
  proposals: { kind: string; content: string }[];
  run: RunRecord | null;
}

/** Phase 7: skill state for a leased task (app_skill_context). */
export interface SkillContext {
  skills: {
    skill_id: string;
    version: string;
    installed: boolean;
    enabled: boolean;
    permissions: Record<string, boolean>;
  }[];
  integrations: string[];
  reminders: { id: string; text: string; due_at: string; recurrence: string; timezone: string }[];
  /** The system-wide `autonomous` kill switch is on (stops daily briefings). */
  autonomous_killed?: boolean;
}

/** Sealed OAuth tokens of an active integration (app_integration_credential). */
export interface IntegrationCredentialRow {
  integration_id: string;
  scopes: string[];
  key_id: string;
  wrapped_key: string;
  nonce: string;
  ciphertext: string;
  access_expires_at: string | null;
}

export interface SealedCredential {
  key_id: string;
  wrapped_key: string;
  nonce: string;
  ciphertext: string;
  access_expires_at: string | null;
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
  /** Phase 10: visits after 90 days, resolved reports after 12 months, request attempts after 2 days. */
  purgeSocial?(): Promise<unknown>;
  /** Phase 9: plan state (owner switch + entitlements); absent in older fakes = no caps. */
  billingState?(userId: string): Promise<BillingState | null>;
  /** Hands a prepared task to the user's personal runner; false when none is active. */
  handoff(taskId: string, worker: string, request: RunnerRequest): Promise<boolean>;
  expireRunnerTasks(): Promise<number>;
  // ---------------------------------------------------------------- phase 7
  skillContext(taskId: string, worker: string): Promise<SkillContext>;
  toolReminder(
    taskId: string,
    worker: string,
    action: 'create' | 'cancel',
    args: Record<string, unknown>,
  ): Promise<Record<string, unknown>>;
  requestToolApproval(
    taskId: string,
    worker: string,
    tool: string,
    args: Record<string, unknown>,
    summary: string,
  ): Promise<string>;
  toolAudit(
    taskId: string,
    worker: string,
    tool: string,
    metadata: Record<string, unknown>,
  ): Promise<void>;
  deliverDueReminders(limit: number): Promise<number>;
  fireDueSchedules(limit: number): Promise<number>;
  integrationCredential(userId: string, provider: string): Promise<IntegrationCredentialRow | null>;
  integrationTouch(
    integrationId: string,
    credential: SealedCredential | null,
    error: string | null,
    revoked: boolean,
  ): Promise<void>;
}

/** Errors from tool writes the model can be told about (not lease loss). */
export class ToolDbError extends Error {
  constructor(readonly code: string) {
    super(`tool db error ${code}`);
    this.name = 'ToolDbError';
  }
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
    purgeSocial: () => call<unknown>(rpc, 'app_purge_social', {}),
    async billingState(userId) {
      const r = await call<BillingState | null>(rpc, 'app_billing_state', { p_user_id: userId });
      return r ? { enforce: r.enforce === true, entitlements: r.entitlements ?? [] } : null;
    },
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
    skillContext: (taskId, worker) =>
      call<SkillContext>(rpc, 'app_skill_context', { p_task_id: taskId, p_worker: worker }),
    async toolReminder(taskId, worker, action, args) {
      const { data, error } = await rpc.rpc('app_tool_reminder', {
        p_task_id: taskId,
        p_worker: worker,
        p_action: action,
        p_args: args as Json,
      });
      if (!error) return data as Record<string, unknown>;
      if (error.code === 'P0410' && action === 'create') throw new LeaseLostError();
      // 22023 invalid, P0404 not found, P0410 (cancel) not scheduled, P0429 limit
      throw new ToolDbError(error.code);
    },
    requestToolApproval: (taskId, worker, tool, args, summary) =>
      call<string>(rpc, 'app_request_tool_approval', {
        p_task_id: taskId,
        p_worker: worker,
        p_tool: tool,
        p_args: args as Json,
        p_summary: summary,
      }),
    async toolAudit(taskId, worker, tool, metadata) {
      await call(rpc, 'app_tool_audit', {
        p_task_id: taskId,
        p_worker: worker,
        p_tool: tool,
        p_metadata: metadata as Json,
      });
    },
    deliverDueReminders: (limit) =>
      call<number>(rpc, 'app_deliver_due_reminders', { p_limit: limit }),
    fireDueSchedules: (limit) => call<number>(rpc, 'app_fire_due_schedules', { p_limit: limit }),
    integrationCredential: (userId, provider) =>
      call<IntegrationCredentialRow | null>(rpc, 'app_integration_credential', {
        p_user_id: userId,
        p_provider: provider,
      }),
    async integrationTouch(integrationId, credential, error, revoked) {
      await call(rpc, 'app_integration_touch', {
        p_integration_id: integrationId,
        p_credential: credential as unknown as Json,
        p_error: error,
        p_revoked: revoked,
      });
    },
  };
}
