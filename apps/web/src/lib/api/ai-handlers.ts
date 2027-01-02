import {
  credentialAad,
  encryptSecret,
  keyHint,
  type EncryptedSecret,
  type Kek,
} from '@pet-agent/agent';
import {
  applyTraitChanges,
  byokProviders,
  crisisResources,
  defaultScores,
  ENVIRONMENT_PROVIDER_CONFIGS,
  expiryFor,
  initialTraits,
  planChatTurn,
  PROVIDER_REGISTRY,
  resetChanges,
  reviewMemory,
  stableStringify,
  type ProposedChange,
} from '@pet-agent/core';
import {
  AdjustPersonalityCommandSchema,
  AI_DEFAULTS,
  CreateMemoryCommandSchema,
  CreateProviderConnectionCommandSchema,
  DecideApprovalCommandSchema,
  IDEMPOTENCY_HEADER,
  IdempotencyKeySchema,
  LocaleSchema,
  OpenConversationCommandSchema,
  RegenerateChatCommandSchema,
  ResetPersonalityCommandSchema,
  SendChatCommandSchema,
  TraitValuesSchema,
  UpdateAiSettingsCommandSchema,
  UpdateMemoryCommandSchema,
  UuidSchema,
  type AgentTaskView,
  type AiSettings,
  type ApprovalView,
  type ChatMessageView,
  type ConversationView,
  type DeploymentEnvironment,
  type MemoryView,
  type PersonalityView,
  type ProviderConnectionView,
  type ProviderId,
  type Trait,
  type TraitValues,
  type Usage,
} from '@pet-agent/protocol';
import type {
  AiReadDb,
  ApprovalRow,
  ChangeRow,
  ChatRow,
  ConnectionRow,
  ConversationRow,
  MemoryRow,
  PersonalityRow,
  SettingsRow,
  TaskRow,
} from './ai-types';
import { authenticate, type HandlerDeps } from './handlers';
import { apiError, json, readJson, validationError } from './http';

/**
 * Phase 5 API: chat, memories, personality, AI settings and kill switch,
 * usage, BYOK providers, tasks and approvals (docs/API.md, ADR 0017).
 * Reads run under RLS as the user; writes go through the app_* functions.
 */

type Fail<R extends string> = { ok: false; reason: R | 'error' };

/** Service-role commands (phase 5 migration). */
export interface AiAdminDb {
  chatSend(
    userId: string,
    key: string,
    hash: string,
    petId: string,
    text: string,
    locale: string,
    reply: { kind: string; content: string } | null,
    place: { conversationId: string | null; replaces: string | null },
  ): Promise<
    | {
        ok: true;
        message: ChatRow;
        reply: ChatRow | null;
        taskId: string | null;
        replayed: boolean;
      }
    | Fail<'conflict' | 'not_found' | 'paused'>
  >;
  chatRegenerate(
    userId: string,
    key: string,
    hash: string,
    messageId: string,
    locale: string,
  ): Promise<{ ok: true; taskId: string } | Fail<'conflict' | 'not_found' | 'stale' | 'paused'>>;
  chatOpen(
    userId: string,
    petId: string,
    conversationId: string,
  ): Promise<{ ok: true } | Fail<'not_found'>>;
  chatDelete(userId: string, conversationId: string): Promise<{ ok: true } | Fail<'not_found'>>;
  updateSettings(
    userId: string,
    patch: Record<string, unknown>,
  ): Promise<{ ok: true; settings: SettingsRow } | Fail<'invalid'>>;
  memoryCreate(
    userId: string,
    key: string,
    hash: string,
    memory: Record<string, unknown>,
  ): Promise<
    { ok: true; memory: MemoryRow; replayed: boolean } | Fail<'conflict' | 'not_found' | 'limit'>
  >;
  memoryUpdate(
    userId: string,
    id: string,
    content: string,
    sensitivity: string,
  ): Promise<{ ok: true; memory: MemoryRow } | Fail<'not_found'>>;
  memoryDelete(userId: string, id: string): Promise<{ ok: true } | Fail<'not_found'>>;
  personalityEnsure(userId: string, petId: string, traits: TraitValues): Promise<PersonalityRow>;
  personalityCommit(
    userId: string,
    petId: string,
    expectedVersion: number,
    traits: TraitValues,
    changes: { trait: Trait; delta: number; cause: string; source: string }[],
  ): Promise<{ ok: true; row: PersonalityRow } | Fail<'stale' | 'not_found'>>;
  providerConnect(
    userId: string,
    key: string,
    hash: string,
    connection: Record<string, unknown>,
    credential: EncryptedSecret,
  ): Promise<
    { ok: true; connection: ConnectionRow; replayed: boolean } | Fail<'conflict' | 'limit'>
  >;
  providerRevoke(userId: string, id: string): Promise<{ ok: true } | Fail<'not_found'>>;
  decideApproval(
    userId: string,
    key: string,
    hash: string,
    id: string,
    decision: 'approve' | 'reject',
  ): Promise<
    | { ok: true; approval: ApprovalRow; replayed: boolean }
    | Fail<'conflict' | 'not_found' | 'stale'>
  >;
  cancelTask(userId: string, id: string): Promise<{ ok: true } | Fail<'not_found' | 'stale'>>;
}

export interface AiHandlerDeps extends HandlerDeps {
  randomUuid(): string;
  ai(): AiAdminDb | null;
  environment: DeploymentEnvironment;
  /** Current KEK for new BYOK keys; null disables BYOK. */
  kek(): Kek | null;
}

const iso = (s: string | null) => (s === null ? null : new Date(s).toISOString());

// ------------------------------------------------------------------ mappers

export function chatView(r: ChatRow): ChatMessageView {
  return {
    id: r.id,
    role: r.role,
    kind: r.kind,
    content: r.content,
    aiGenerated: r.ai_generated,
    createdAt: new Date(r.created_at).toISOString(),
    // Missing until the migration has run.
    suggestion: r.suggestion ?? null,
  };
}

export function memoryView(r: MemoryRow): MemoryView {
  return {
    id: r.id,
    petId: r.pet_id,
    kind: r.kind as MemoryView['kind'],
    content: r.content,
    source: r.source,
    relevance: r.relevance,
    trust: r.trust,
    sensitivity: r.sensitivity,
    expiresAt: iso(r.expires_at),
    createdAt: new Date(r.created_at).toISOString(),
    updatedAt: new Date(r.updated_at).toISOString(),
  };
}

export function settingsView(r: SettingsRow | null): AiSettings {
  return {
    proactiveEnabled: r?.proactive_enabled ?? AI_DEFAULTS.proactiveEnabled,
    proactiveMaxPerDay: r?.proactive_max_per_day ?? AI_DEFAULTS.proactiveMaxPerDay,
    quietStart: r?.quiet_start ?? AI_DEFAULTS.quietStart,
    quietEnd: r?.quiet_end ?? AI_DEFAULTS.quietEnd,
    timezone: r?.timezone ?? 'Europe/Berlin',
    providerMode: r?.provider_mode ?? 'managed',
    byokConnectionId: r?.byok_connection_id ?? null,
    dailyLimitMicroUsd: r?.daily_limit_micro_usd ?? AI_DEFAULTS.dailyLimitMicroUsd,
    monthlyLimitMicroUsd: r?.monthly_limit_micro_usd ?? AI_DEFAULTS.monthlyLimitMicroUsd,
    aiConsents: (Array.isArray(r?.ai_consents) ? r.ai_consents : []) as AiSettings['aiConsents'],
    killSwitch: {
      agent: r?.kill_agent ?? false,
      autonomous: r?.kill_autonomous ?? false,
      sensors: r?.kill_sensors ?? false,
      runner: r?.kill_runner ?? false,
    },
    updatedAt: r ? new Date(r.updated_at).toISOString() : null,
  };
}

export function connectionView(r: ConnectionRow): ProviderConnectionView {
  return {
    id: r.id,
    provider: r.provider as ProviderId,
    authType: r.auth_type as ProviderConnectionView['authType'],
    label: r.label,
    keyHint: r.key_hint,
    status: r.status,
    createdAt: new Date(r.created_at).toISOString(),
    lastUsedAt: iso(r.last_used_at),
  };
}

function taskView(r: TaskRow): AgentTaskView {
  return {
    id: r.id,
    petId: r.pet_id,
    type: r.type as AgentTaskView['type'],
    state: r.state as AgentTaskView['state'],
    attempt: r.attempt,
    maxAttempts: r.max_attempts,
    error: r.error,
    createdAt: new Date(r.created_at).toISOString(),
    updatedAt: new Date(r.updated_at).toISOString(),
  };
}

function approvalView(r: ApprovalRow): ApprovalView {
  return {
    id: r.id,
    taskId: r.task_id,
    petId: r.pet_id,
    action: r.action,
    summary: r.summary,
    state: r.state,
    expiresAt: new Date(r.expires_at).toISOString(),
    decidedAt: iso(r.decided_at),
    createdAt: new Date(r.created_at).toISOString(),
  };
}

// ------------------------------------------------------------------ helpers

async function setup(deps: AiHandlerDeps, request: Request) {
  const { auth, response } = await authenticate(deps, request);
  if (!auth) return { response };
  const read = auth.db.ai;
  if (!read) return { response: apiError('unavailable', 'backend not configured') };
  return { auth, read };
}

async function readCommand(request: Request) {
  const key = IdempotencyKeySchema.safeParse(request.headers.get(IDEMPOTENCY_HEADER));
  if (!key.success) {
    return { error: apiError('bad_request', `${IDEMPOTENCY_HEADER} header (UUID) is required`) };
  }
  const body = await readJson(request);
  if (body === undefined) return { error: apiError('bad_request', 'invalid JSON body') };
  return { key: key.data, body };
}

function adminOrUnavailable(deps: AiHandlerDeps) {
  const admin = deps.ai();
  return admin ? { admin } : { error: apiError('unavailable', 'backend not configured') };
}

const conflict = () => apiError('conflict', 'idempotency key was used for a different request');

// ------------------------------------------------------------------ chat

const conversationView = (c: ConversationRow): ConversationView => ({
  id: c.id,
  title: c.title,
  startedAt: new Date(c.created_at).toISOString(),
  lastMessageAt: c.last_message_at ? new Date(c.last_message_at).toISOString() : null,
});
const usedAt = (c: ConversationView) => c.lastMessageAt ?? c.startedAt;

/**
 * GET /api/v1/chat — the active conversation: its newest 50 messages (oldest first),
 * whether a reply is pending, and the list of all conversations (ADR 0038).
 */
export async function getChat(deps: AiHandlerDeps, request: Request): Promise<Response> {
  const s = await setup(deps, request);
  if (!s.read) return s.response;
  const pet = await s.read.getPet();
  if (!pet) return apiError('not_found', 'pet not found');
  // Pending first: a reply completed in between is then already in the history
  // (task completion and reply are one transaction), so "not pending" never hides it.
  const open = await s.read.listOpenChatTasks(pet.id);
  const conversations = await s.read.listConversations(pet.id, 200);
  const active = conversations[0];
  const [rows, settingsRow, pcTasks] = await Promise.all([
    active ? s.read.listChat(active.id, 50) : [],
    s.read.getSettings(),
    s.read.listPcTasks(),
  ]);
  const locale = LocaleSchema.catch('de').parse(new URL(request.url).searchParams.get('locale'));
  const hasCrisis = rows.some((r) => r.kind === 'crisis');
  const pendingTasks = open
    .filter((t) => active && t.conversationId === active.id)
    .map((t) => t.id);
  return json({
    conversation: active ? conversationView(active) : null,
    conversations: conversations
      .map(conversationView)
      .sort((a, b) => usedAt(b).localeCompare(usedAt(a))),
    messages: rows.map(chatView).reverse(),
    pending: pendingTasks.length > 0,
    pendingTasks,
    replyWaiting: open.length > 0,
    pcTasks,
    crisisResources: hasCrisis ? crisisResources(settingsView(settingsRow).timezone, locale) : null,
  });
}

/**
 * POST /api/v1/chat — command `chat.send`. Crisis, disclosure and kill-switch
 * answers are rule based and returned at once; everything else is queued.
 */
export async function sendChat(deps: AiHandlerDeps, request: Request): Promise<Response> {
  const s = await setup(deps, request);
  if (!s.read) return s.response;
  if (!deps.allow(`chat:${s.auth.user.id}`)) return apiError('rate_limited', 'too many messages');
  const cmd = await readCommand(request);
  if (cmd.error) return cmd.error;
  const parsed = SendChatCommandSchema.safeParse(cmd.body);
  if (!parsed.success) return validationError(parsed.error);
  const a = adminOrUnavailable(deps);
  if (a.error) return a.error;

  const [pet, settingsRow] = await Promise.all([s.read.getPet(), s.read.getSettings()]);
  if (!pet || pet.id !== parsed.data.petId) return apiError('not_found', 'pet not found');
  const settings = settingsView(settingsRow);
  const turn = (killAgent: boolean) =>
    planChatTurn({
      text: parsed.data.text,
      locale: parsed.data.locale,
      petName: pet.name,
      timezone: settings.timezone,
      killAgent,
    });
  const hash = await deps.sha256(stableStringify({ command: 'chat.send', body: parsed.data }));
  const send = (p: ReturnType<typeof planChatTurn>) =>
    a.admin.chatSend(
      s.auth.user.id,
      cmd.key,
      hash,
      pet.id,
      parsed.data.text,
      parsed.data.locale,
      p.kind === 'model' ? null : { kind: p.kind, content: p.reply },
      {
        conversationId: parsed.data.conversationId ?? null,
        replaces: parsed.data.replaces ?? null,
      },
    );
  let plan = turn(settings.killSwitch.agent);
  let result = await send(plan);
  if (!result.ok && result.reason === 'paused') {
    // The operator's emergency stop is on: answer like the user's own kill switch.
    plan = turn(true);
    result = await send(plan);
  }
  if (!result.ok) {
    if (result.reason === 'conflict') return conflict();
    if (result.reason === 'not_found') return apiError('not_found', 'chat_gone');
    return apiError('internal', 'could not send the message');
  }
  return json(
    {
      message: chatView(result.message),
      reply: result.reply ? chatView(result.reply) : null,
      taskId: result.taskId,
      conversationId: result.message.conversation_id,
      crisisResources:
        plan.kind === 'crisis' ? crisisResources(settings.timezone, parsed.data.locale) : null,
    },
    result.replayed ? 200 : 201,
  );
}

/** POST /api/v1/chat/regenerate — command `chat.regenerate`: another reply to the last message. */
export async function regenerateChat(deps: AiHandlerDeps, request: Request): Promise<Response> {
  const s = await setup(deps, request);
  if (!s.read) return s.response;
  // The same budget as messages: each costs a reply.
  if (!deps.allow(`chat:${s.auth.user.id}`)) return apiError('rate_limited', 'too many messages');
  const cmd = await readCommand(request);
  if (cmd.error) return cmd.error;
  const parsed = RegenerateChatCommandSchema.safeParse(cmd.body);
  if (!parsed.success) return validationError(parsed.error);
  const a = adminOrUnavailable(deps);
  if (a.error) return a.error;
  const result = await a.admin.chatRegenerate(
    s.auth.user.id,
    cmd.key,
    await deps.sha256(stableStringify({ command: 'chat.regenerate', body: parsed.data })),
    parsed.data.messageId,
    parsed.data.locale,
  );
  if (!result.ok) {
    if (result.reason === 'conflict') return conflict();
    if (result.reason === 'not_found') return apiError('not_found', 'chat_gone');
    if (result.reason === 'stale') return apiError('conflict', 'chat_changed');
    if (result.reason === 'paused') return apiError('forbidden', 'agent_paused');
    return apiError('internal', 'could not ask for another reply');
  }
  return json({ taskId: result.taskId }, 201);
}

/** PUT /api/v1/chat/conversation — opens a conversation; a new id starts one. Repeatable. */
export async function openConversation(deps: AiHandlerDeps, request: Request): Promise<Response> {
  const s = await setup(deps, request);
  if (!s.read) return s.response;
  const body = await readJson(request);
  if (body === undefined) return apiError('bad_request', 'invalid JSON body');
  const parsed = OpenConversationCommandSchema.safeParse(body);
  if (!parsed.success) return validationError(parsed.error);
  const a = adminOrUnavailable(deps);
  if (a.error) return a.error;
  const { petId, conversationId } = parsed.data;
  const result = await a.admin.chatOpen(s.auth.user.id, petId, conversationId);
  if (!result.ok) {
    return result.reason === 'not_found'
      ? apiError('not_found', 'chat_gone')
      : apiError('internal', 'failed');
  }
  return json({ conversationId });
}

/** DELETE /api/v1/chat/conversations/<id> — with all its messages. */
export async function deleteConversation(
  deps: AiHandlerDeps,
  request: Request,
  idParam: string,
): Promise<Response> {
  const id = UuidSchema.safeParse(idParam);
  if (!id.success) return apiError('not_found', 'chat_gone');
  const s = await setup(deps, request);
  if (!s.read) return s.response;
  const a = adminOrUnavailable(deps);
  if (a.error) return a.error;
  const result = await a.admin.chatDelete(s.auth.user.id, id.data);
  if (!result.ok) {
    return result.reason === 'not_found'
      ? apiError('not_found', 'chat_gone')
      : apiError('internal', 'failed');
  }
  return json({ deleted: true });
}

// ------------------------------------------------------------------ settings, usage

/** GET /api/v1/ai/settings */
export async function getAiSettings(deps: AiHandlerDeps, request: Request): Promise<Response> {
  const s = await setup(deps, request);
  if (!s.read) return s.response;
  return json({ settings: settingsView(await s.read.getSettings()) });
}

/**
 * ChatGPT plan replies are a prototype for the owner. A production release needs
 * OpenAI's answer first, so the registry entry `openai_siwc` stays unapproved (ADR 0034).
 */
export const desktopRepliesAllowed = (environment: DeploymentEnvironment) =>
  environment !== 'production';

const SETTING_COLUMNS: Record<string, string> = {
  proactiveEnabled: 'proactive_enabled',
  proactiveMaxPerDay: 'proactive_max_per_day',
  quietStart: 'quiet_start',
  quietEnd: 'quiet_end',
  timezone: 'timezone',
  providerMode: 'provider_mode',
  byokConnectionId: 'byok_connection_id',
  dailyLimitMicroUsd: 'daily_limit_micro_usd',
  monthlyLimitMicroUsd: 'monthly_limit_micro_usd',
  aiConsents: 'ai_consents',
};

function validTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** PATCH /api/v1/ai/settings — settings and the per-user kill switch (plan 24.2). Idempotent. */
export async function updateAiSettings(deps: AiHandlerDeps, request: Request): Promise<Response> {
  const s = await setup(deps, request);
  if (!s.read) return s.response;
  const body = await readJson(request);
  if (body === undefined) return apiError('bad_request', 'invalid JSON body');
  const parsed = UpdateAiSettingsCommandSchema.safeParse(body);
  if (!parsed.success) return validationError(parsed.error);
  const a = adminOrUnavailable(deps);
  if (a.error) return a.error;
  const v = parsed.data;
  if (v.timezone !== undefined && !validTimezone(v.timezone))
    return apiError('bad_request', 'unknown time zone');

  // Replies on the user's PC (ADR 0034). That mode lives and ends with the consents given
  // for it: `app_update_ai_settings` decides that on the merged settings.
  if (v.providerMode === 'desktop' && !desktopRepliesAllowed(deps.environment))
    return apiError('bad_request', 'desktop_replies_not_allowed');

  if (v.providerMode === 'byok' || v.byokConnectionId) {
    const current = settingsView(await s.read.getSettings());
    const id = v.byokConnectionId ?? current.byokConnectionId;
    const conn = (await s.read.listConnections()).find((c) => c.id === id && c.status === 'active');
    const allowed = byokProviders(
      PROVIDER_REGISTRY,
      ENVIRONMENT_PROVIDER_CONFIGS[deps.environment],
      [],
    ).map((p) => p.id);
    if (!conn || !allowed.includes(conn.provider as ProviderId))
      return apiError('bad_request', 'byok_connection_invalid');
  }

  const patch: Record<string, unknown> = {};
  for (const [k, col] of Object.entries(SETTING_COLUMNS)) {
    const value = (v as Record<string, unknown>)[k];
    if (value !== undefined) patch[col] = value;
  }
  if (v.killSwitch) {
    patch.kill_agent = v.killSwitch.agent;
    patch.kill_autonomous = v.killSwitch.autonomous;
    patch.kill_sensors = v.killSwitch.sensors;
    patch.kill_runner = v.killSwitch.runner;
  }
  const result = await a.admin.updateSettings(s.auth.user.id, patch);
  if (!result.ok) {
    return result.reason === 'invalid'
      ? apiError('bad_request', 'invalid settings')
      : apiError('internal', 'could not save');
  }
  return json({ settings: settingsView(result.settings) });
}

/** GET /api/v1/ai/usage — what used which allowance (plan 26). */
export async function getUsage(deps: AiHandlerDeps, request: Request): Promise<Response> {
  const s = await setup(deps, request);
  if (!s.read) return s.response;
  const now = deps.clock.now();
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const [runs, settingsRow] = await Promise.all([
    s.read.listRunsSince(monthStart.toISOString()),
    s.read.getSettings(),
  ]);
  const settings = settingsView(settingsRow);
  const managed = runs.filter((r) => r.auth_type === 'managed_api');
  const body: Usage = {
    todayMicroUsd: managed
      .filter((r) => new Date(r.started_at).getTime() >= dayStart.getTime())
      .reduce((sum, r) => sum + r.cost_micro_usd, 0),
    monthMicroUsd: managed.reduce((sum, r) => sum + r.cost_micro_usd, 0),
    dailyLimitMicroUsd: settings.dailyLimitMicroUsd,
    monthlyLimitMicroUsd: settings.monthlyLimitMicroUsd,
    userPaidRunsThisMonth: runs.length - managed.length,
    recent: runs.slice(0, 20).map((r) => ({
      runId: r.id,
      taskType: r.task_type,
      provider: r.provider as ProviderId,
      model: r.model,
      authType: r.auth_type as Usage['recent'][number]['authType'],
      inputTokens: r.input_tokens,
      outputTokens: r.output_tokens,
      costMicroUsd: r.cost_micro_usd,
      outcome: r.outcome,
      startedAt: new Date(r.started_at).toISOString(),
    })),
  };
  return json(body);
}

// ------------------------------------------------------------------ providers (BYOK)

function available(deps: AiHandlerDeps) {
  return byokProviders(PROVIDER_REGISTRY, ENVIRONMENT_PROVIDER_CONFIGS[deps.environment], []);
}

/** GET /api/v1/ai/providers */
export async function listProviders(deps: AiHandlerDeps, request: Request): Promise<Response> {
  const s = await setup(deps, request);
  if (!s.read) return s.response;
  const connections = await s.read.listConnections();
  return json({
    connections: connections.map(connectionView),
    available: deps.kek()
      ? available(deps).map((p) => ({
          id: p.id,
          displayName: p.displayName,
          requiredConsents: p.requiredConsents,
        }))
      : [],
  });
}

/**
 * POST /api/v1/ai/providers — command `provider.connect`. The key is encrypted
 * here (ADR 0008) and never returned or logged; only a 4-character hint stays visible.
 */
export async function connectProvider(deps: AiHandlerDeps, request: Request): Promise<Response> {
  const s = await setup(deps, request);
  if (!s.read) return s.response;
  const cmd = await readCommand(request);
  if (cmd.error) return cmd.error;
  const parsed = CreateProviderConnectionCommandSchema.safeParse(cmd.body);
  if (!parsed.success) return validationError(parsed.error);
  const a = adminOrUnavailable(deps);
  if (a.error) return a.error;
  const kek = deps.kek();
  if (!kek) return apiError('unavailable', 'byok_not_configured');
  const policy = available(deps).find((p) => p.id === parsed.data.provider);
  if (!policy) return apiError('bad_request', 'provider_not_allowed');
  const missing = policy.requiredConsents.filter((c) => !parsed.data.consents.includes(c));
  if (missing.length > 0) return apiError('bad_request', 'consent_missing');

  // The hash covers the key's hash only, so the stored command never contains the key.
  const hash = await deps.sha256(
    stableStringify({
      command: 'provider.connect',
      provider: parsed.data.provider,
      label: parsed.data.label,
      consents: [...parsed.data.consents].sort(),
      key: await deps.sha256(parsed.data.apiKey),
    }),
  );
  const id = deps.randomUuid();
  const credential = encryptSecret(
    kek,
    parsed.data.apiKey,
    credentialAad(s.auth.user.id, parsed.data.provider, id),
  );
  const result = await a.admin.providerConnect(
    s.auth.user.id,
    cmd.key,
    hash,
    {
      id,
      provider: parsed.data.provider,
      auth_type: 'user_api_key',
      label: parsed.data.label,
      key_hint: keyHint(parsed.data.apiKey),
      consents: parsed.data.consents,
    },
    credential,
  );
  if (!result.ok) {
    if (result.reason === 'conflict') return conflict();
    if (result.reason === 'limit') return apiError('conflict', 'too_many_connections');
    return apiError('internal', 'could not save the key');
  }
  return json(
    { connection: connectionView(result.connection), replayed: result.replayed },
    result.replayed ? 200 : 201,
  );
}

/** DELETE /api/v1/ai/providers/<id> — deletes the ciphertext; falls back to managed. */
export async function revokeProvider(
  deps: AiHandlerDeps,
  request: Request,
  idParam: string,
): Promise<Response> {
  const id = UuidSchema.safeParse(idParam);
  if (!id.success) return apiError('not_found', 'connection not found');
  const s = await setup(deps, request);
  if (!s.read) return s.response;
  const a = adminOrUnavailable(deps);
  if (a.error) return a.error;
  const result = await a.admin.providerRevoke(s.auth.user.id, id.data);
  if (!result.ok) {
    return result.reason === 'not_found'
      ? apiError('not_found', 'connection not found')
      : apiError('internal', 'failed');
  }
  return json({ revoked: true });
}

// ------------------------------------------------------------------ memories

/** GET /api/v1/memories */
export async function listMemories(deps: AiHandlerDeps, request: Request): Promise<Response> {
  const s = await setup(deps, request);
  if (!s.read) return s.response;
  return json({ memories: (await s.read.listMemories()).map(memoryView) });
}

function memoryRejection(reason: string): Response {
  return apiError('bad_request', `memory_${reason}`);
}

/** POST /api/v1/memories — command `memory.create`, after the rule check (plan 9). */
export async function createMemory(deps: AiHandlerDeps, request: Request): Promise<Response> {
  const s = await setup(deps, request);
  if (!s.read) return s.response;
  const cmd = await readCommand(request);
  if (cmd.error) return cmd.error;
  const parsed = CreateMemoryCommandSchema.safeParse(cmd.body);
  if (!parsed.success) return validationError(parsed.error);
  const a = adminOrUnavailable(deps);
  if (a.error) return a.error;
  const review = reviewMemory({
    kind: parsed.data.kind,
    content: parsed.data.content,
    source: 'user',
    allowSensitive: parsed.data.allowSensitive ?? false,
  });
  if (!review.ok) return memoryRejection(review.reason);
  const scores = defaultScores('user');
  const hash = await deps.sha256(stableStringify({ command: 'memory.create', body: parsed.data }));
  const result = await a.admin.memoryCreate(s.auth.user.id, cmd.key, hash, {
    id: deps.randomUuid(),
    pet_id: parsed.data.petId,
    kind: parsed.data.kind,
    content: parsed.data.content,
    sensitivity: review.sensitivity,
    relevance: scores.relevance,
    trust: scores.trust,
    expires_at: expiryFor(parsed.data.kind, deps.clock.now())?.toISOString() ?? null,
  });
  if (!result.ok) {
    if (result.reason === 'conflict') return conflict();
    if (result.reason === 'not_found') return apiError('not_found', 'pet not found');
    if (result.reason === 'limit') return apiError('conflict', 'too_many_memories');
    return apiError('internal', 'could not save the memory');
  }
  return json(
    { memory: memoryView(result.memory), replayed: result.replayed },
    result.replayed ? 200 : 201,
  );
}

/** PATCH /api/v1/memories/<id> — the user corrects a memory. Idempotent. */
export async function updateMemory(
  deps: AiHandlerDeps,
  request: Request,
  idParam: string,
): Promise<Response> {
  const id = UuidSchema.safeParse(idParam);
  if (!id.success) return apiError('not_found', 'memory not found');
  const s = await setup(deps, request);
  if (!s.read) return s.response;
  const body = await readJson(request);
  if (body === undefined) return apiError('bad_request', 'invalid JSON body');
  const parsed = UpdateMemoryCommandSchema.safeParse(body);
  if (!parsed.success) return validationError(parsed.error);
  const a = adminOrUnavailable(deps);
  if (a.error) return a.error;
  const current = await s.read.getMemory(id.data);
  if (!current) return apiError('not_found', 'memory not found');
  const review = reviewMemory({
    kind: current.kind as MemoryView['kind'],
    content: parsed.data.content,
    source: 'user',
    allowSensitive: parsed.data.allowSensitive ?? false,
  });
  if (!review.ok) return memoryRejection(review.reason);
  const result = await a.admin.memoryUpdate(
    s.auth.user.id,
    id.data,
    parsed.data.content,
    review.sensitivity,
  );
  if (!result.ok) {
    return result.reason === 'not_found'
      ? apiError('not_found', 'memory not found')
      : apiError('internal', 'failed');
  }
  return json({ memory: memoryView(result.memory) });
}

/** DELETE /api/v1/memories/<id> — the memory is gone; history keeps only the action. */
export async function deleteMemory(
  deps: AiHandlerDeps,
  request: Request,
  idParam: string,
): Promise<Response> {
  const id = UuidSchema.safeParse(idParam);
  if (!id.success) return apiError('not_found', 'memory not found');
  const s = await setup(deps, request);
  if (!s.read) return s.response;
  const a = adminOrUnavailable(deps);
  if (a.error) return a.error;
  const result = await a.admin.memoryDelete(s.auth.user.id, id.data);
  if (!result.ok) {
    return result.reason === 'not_found'
      ? apiError('not_found', 'memory not found')
      : apiError('internal', 'failed');
  }
  return json({ deleted: true });
}

// ------------------------------------------------------------------ personality

function personalityView(
  petId: string,
  row: PersonalityRow,
  changes: ChangeRow[],
): PersonalityView {
  const fallback = initialTraits(petId);
  const traits = TraitValuesSchema.safeParse(row.traits);
  const baseline = TraitValuesSchema.safeParse(row.baseline);
  return {
    petId,
    traits: traits.success ? traits.data : fallback,
    baseline: baseline.success ? baseline.data : fallback,
    version: row.version,
    history: changes.map((c) => ({
      id: c.id,
      trait: c.trait as Trait,
      delta: c.delta,
      cause: c.cause,
      source: c.source,
      createdAt: new Date(c.created_at).toISOString(),
    })),
  };
}

async function loadPersonality(
  deps: AiHandlerDeps,
  read: AiReadDb,
  admin: AiAdminDb,
  userId: string,
) {
  const pet = await read.getPet();
  if (!pet) return null;
  const existing = await read.getPersonality(pet.id);
  if (existing) return { pet, ...existing };
  const row = await admin.personalityEnsure(userId, pet.id, initialTraits(pet.id));
  return { pet, row, changes: [] as ChangeRow[] };
}

/** GET /api/v1/personality — created on first read from the pet's seed. */
export async function getPersonality(deps: AiHandlerDeps, request: Request): Promise<Response> {
  const s = await setup(deps, request);
  if (!s.read) return s.response;
  const a = adminOrUnavailable(deps);
  if (a.error) return a.error;
  const p = await loadPersonality(deps, s.read, a.admin, s.auth.user.id);
  if (!p) return apiError('not_found', 'pet not found');
  return json({ personality: personalityView(p.pet.id, p.row, p.changes) });
}

async function commitPersonality(
  deps: AiHandlerDeps,
  request: Request,
  build: (
    traits: TraitValues,
    baseline: TraitValues,
    body: unknown,
  ) =>
    | {
        expectedVersion: number;
        proposed: ProposedChange[];
        source: 'user' | 'reset';
        cause: string;
      }
    | Response,
): Promise<Response> {
  const s = await setup(deps, request);
  if (!s.read) return s.response;
  const body = await readJson(request);
  if (body === undefined) return apiError('bad_request', 'invalid JSON body');
  const a = adminOrUnavailable(deps);
  if (a.error) return a.error;
  const p = await loadPersonality(deps, s.read, a.admin, s.auth.user.id);
  if (!p) return apiError('not_found', 'pet not found');
  const view = personalityView(p.pet.id, p.row, p.changes);
  const plan = build(view.traits, view.baseline, body);
  if (plan instanceof Response) return plan;
  if (plan.expectedVersion !== view.version) return apiError('conflict', 'stale_version');
  const { traits, applied } = applyTraitChanges(
    view.traits,
    view.baseline,
    [],
    plan.proposed,
    deps.clock.now(),
    {
      ignoreWeeklyLimit: true,
    },
  );
  if (applied.length === 0) return json({ personality: view });
  const result = await a.admin.personalityCommit(
    s.auth.user.id,
    p.pet.id,
    view.version,
    traits,
    applied.map((c) => ({ ...c, cause: plan.cause, source: plan.source })),
  );
  if (!result.ok) {
    return result.reason === 'stale'
      ? apiError('conflict', 'stale_version')
      : apiError('internal', 'failed');
  }
  const fresh = await s.read.getPersonality(p.pet.id);
  return json({ personality: personalityView(p.pet.id, result.row, fresh?.changes ?? []) });
}

/** POST /api/v1/personality — small user nudges within the band around the baseline. */
export function adjustPersonality(deps: AiHandlerDeps, request: Request): Promise<Response> {
  return commitPersonality(deps, request, (_t, _b, body) => {
    const parsed = AdjustPersonalityCommandSchema.safeParse(body);
    if (!parsed.success) return validationError(parsed.error);
    return {
      expectedVersion: parsed.data.expectedVersion,
      proposed: parsed.data.changes,
      source: 'user',
      cause: 'adjusted by the user',
    };
  });
}

/** POST /api/v1/personality/reset — undo developments (plan 8). */
export function resetPersonality(deps: AiHandlerDeps, request: Request): Promise<Response> {
  return commitPersonality(deps, request, (traits, baseline, body) => {
    const parsed = ResetPersonalityCommandSchema.safeParse(body);
    if (!parsed.success) return validationError(parsed.error);
    return {
      expectedVersion: parsed.data.expectedVersion,
      proposed: resetChanges(traits, baseline, parsed.data.traits),
      source: 'reset',
      cause: 'reset by the user',
    };
  });
}

// ------------------------------------------------------------------ tasks and approvals

/** GET /api/v1/agent — recent tasks and approvals (pending first). */
export async function getAgentOverview(deps: AiHandlerDeps, request: Request): Promise<Response> {
  const s = await setup(deps, request);
  if (!s.read) return s.response;
  const [tasks, approvals] = await Promise.all([s.read.listTasks(30), s.read.listApprovals(30)]);
  const order = (a: ApprovalRow) => (a.state === 'pending' ? 0 : 1);
  return json({
    tasks: tasks.map(taskView),
    approvals: [...approvals].sort((x, y) => order(x) - order(y)).map(approvalView),
  });
}

/** POST /api/v1/agent/approvals/<id> — command `approval.decide` (criterion 12). */
export async function decideApproval(
  deps: AiHandlerDeps,
  request: Request,
  idParam: string,
): Promise<Response> {
  const id = UuidSchema.safeParse(idParam);
  if (!id.success) return apiError('not_found', 'approval not found');
  const s = await setup(deps, request);
  if (!s.read) return s.response;
  const cmd = await readCommand(request);
  if (cmd.error) return cmd.error;
  const parsed = DecideApprovalCommandSchema.safeParse(cmd.body);
  if (!parsed.success) return validationError(parsed.error);
  const a = adminOrUnavailable(deps);
  if (a.error) return a.error;
  const hash = await deps.sha256(
    stableStringify({ command: 'approval.decide', id: id.data, body: parsed.data }),
  );
  const result = await a.admin.decideApproval(
    s.auth.user.id,
    cmd.key,
    hash,
    id.data,
    parsed.data.decision,
  );
  if (!result.ok) {
    if (result.reason === 'conflict') return conflict();
    if (result.reason === 'not_found') return apiError('not_found', 'approval not found');
    if (result.reason === 'stale') return apiError('conflict', 'approval_not_pending');
    return apiError('internal', 'failed');
  }
  return json({ approval: approvalView(result.approval), replayed: result.replayed });
}

/** POST /api/v1/agent/tasks/<id>/cancel */
export async function cancelTask(
  deps: AiHandlerDeps,
  request: Request,
  idParam: string,
): Promise<Response> {
  const id = UuidSchema.safeParse(idParam);
  if (!id.success) return apiError('not_found', 'task not found');
  const s = await setup(deps, request);
  if (!s.read) return s.response;
  const a = adminOrUnavailable(deps);
  if (a.error) return a.error;
  const result = await a.admin.cancelTask(s.auth.user.id, id.data);
  if (!result.ok) {
    if (result.reason === 'not_found') return apiError('not_found', 'task not found');
    if (result.reason === 'stale') return apiError('conflict', 'task_finished');
    return apiError('internal', 'failed');
  }
  return json({ cancelled: true });
}
