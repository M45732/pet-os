import { z } from 'zod';
import { IsoDateTimeSchema, LocaleSchema, UuidSchema } from './common';
import { PC_PAST_MAX, PcPastSchema } from './pc';

/**
 * AI companion contract (phase 5): provider policy, chat, memories,
 * personality, agent tasks, approvals, settings and usage.
 * See docs/AI_PROVIDER_ARCHITECTURE.md, docs/AGENT_ENGINE.md and ADR 0017.
 */

// ---------------------------------------------------------------------------
// Provider policy (plan 11.1, 11.4)
// ---------------------------------------------------------------------------

export const RuntimeModeSchema = z.enum([
  'managed_cloud',
  'personal_local',
  'personal_remote',
  'self_hosted',
]);
export type RuntimeMode = z.infer<typeof RuntimeModeSchema>;

export const AuthTypeSchema = z.enum([
  'managed_api',
  'user_api_key',
  'official_subscription_oauth',
  'local_inference',
]);
export type AuthType = z.infer<typeof AuthTypeSchema>;

export const PROVIDER_IDS = [
  'openrouter',
  'openai_api',
  'anthropic_api',
  'openai_siwc',
  'claude_subscription',
  'ollama',
  'lmstudio',
  'openai_compatible',
  'stub',
] as const;
export const ProviderIdSchema = z.enum(PROVIDER_IDS);
export type ProviderId = z.infer<typeof ProviderIdSchema>;

export const ReleaseStatusSchema = z.enum([
  'approved',
  'restricted',
  'requires_partner_approval',
  'experimental',
  'disabled',
]);
export type ReleaseStatus = z.infer<typeof ReleaseStatusSchema>;

export const DeploymentEnvironmentSchema = z.enum(['development', 'test', 'staging', 'production']);
export type DeploymentEnvironment = z.infer<typeof DeploymentEnvironmentSchema>;

export const ProviderConsentSchema = z.enum([
  'ai_processing',
  'third_country_transfer',
  'background_execution',
  'model_licence_responsibility',
]);
export type ProviderConsent = z.infer<typeof ProviderConsentSchema>;

const IsoDateSchema = z.iso.date();

/** One entry of the versioned provider policy registry (plan 11.4). */
export const ProviderPolicySchema = z.object({
  id: ProviderIdSchema,
  displayName: z.string().min(1),
  status: ReleaseStatusSchema,
  runtimeModes: z.array(RuntimeModeSchema),
  authTypes: z.array(AuthTypeSchema),
  background: z.object({
    allowed: z.boolean(),
    requiresConsent: z.boolean(),
  }),
  commercialUse: z.enum(['yes', 'no', 'unclear']),
  credentialStorage: z.object({
    where: z.enum(['server_encrypted', 'runner_local_only', 'none']),
    retention: z.string().min(1),
  }),
  features: z.object({
    streaming: z.boolean(),
    toolCalling: z.boolean(),
    structuredOutput: z.boolean(),
    vision: z.boolean(),
  }),
  limitations: z.array(z.string()),
  requiredConsents: z.array(ProviderConsentSchema),
  sources: z.array(z.object({ url: z.url(), checkedOn: IsoDateSchema })).min(1),
  featureFlag: z.string().regex(/^ai\.provider\.[a-z_]+$/),
});
export type ProviderPolicy = z.infer<typeof ProviderPolicySchema>;

export const ProviderRegistrySchema = z.object({
  version: z.int().min(1),
  updatedOn: IsoDateSchema,
  providers: z.array(ProviderPolicySchema),
});
export type ProviderRegistry = z.infer<typeof ProviderRegistrySchema>;

/** Which providers an environment turns on. Checked in CI (plan 11.4). */
export const EnvironmentProviderConfigSchema = z.object({
  environment: DeploymentEnvironmentSchema,
  enabled: z.array(ProviderIdSchema),
  /** `restricted` providers need an explicit entry here as well as in `enabled`. */
  allowRestricted: z.array(ProviderIdSchema),
});
export type EnvironmentProviderConfig = z.infer<typeof EnvironmentProviderConfigSchema>;

// ---------------------------------------------------------------------------
// Settings, kill switch, budgets
// ---------------------------------------------------------------------------

export const KILL_SWITCH_SCOPES = ['agent', 'autonomous', 'sensors', 'runner'] as const;
export const KillSwitchScopeSchema = z.enum(KILL_SWITCH_SCOPES);
export type KillSwitchScope = z.infer<typeof KillSwitchScopeSchema>;

const HourMinuteSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'HH:MM');

/** Defaults: proactive contact off, 2 per day, quiet 21:00–08:00 (SAFETY_AND_WELLBEING.md). */
export const AI_DEFAULTS = {
  proactiveEnabled: false,
  proactiveMaxPerDay: 2,
  quietStart: '21:00',
  quietEnd: '08:00',
  /** Managed API: hard limits per user in micro-USD (1 USD = 1_000_000). */
  dailyLimitMicroUsd: 50_000,
  monthlyLimitMicroUsd: 1_000_000,
  /** Absolute ceiling a user can raise their own limits to in the MVP. */
  maxDailyLimitMicroUsd: 500_000,
  maxMonthlyLimitMicroUsd: 10_000_000,
} as const;

export const AiSettingsSchema = z.object({
  proactiveEnabled: z.boolean(),
  proactiveMaxPerDay: z.int().min(1).max(6),
  quietStart: HourMinuteSchema,
  quietEnd: HourMinuteSchema,
  timezone: z.string().min(1).max(64),
  providerMode: z.enum(['managed', 'byok', 'runner', 'desktop']),
  byokConnectionId: UuidSchema.nullable(),
  dailyLimitMicroUsd: z.int().min(0).max(AI_DEFAULTS.maxDailyLimitMicroUsd),
  monthlyLimitMicroUsd: z.int().min(0).max(AI_DEFAULTS.maxMonthlyLimitMicroUsd),
  /** Consents given in the chat onboarding; managed AI needs the provider's required consents. */
  aiConsents: z.array(ProviderConsentSchema),
  killSwitch: z.object({
    agent: z.boolean(),
    autonomous: z.boolean(),
    sensors: z.boolean(),
    runner: z.boolean(),
  }),
  updatedAt: IsoDateTimeSchema.nullable(),
});
export type AiSettings = z.infer<typeof AiSettingsSchema>;

/** Command `ai.settings.update`: partial update, at least one field. */
export const UpdateAiSettingsCommandSchema = AiSettingsSchema.omit({ updatedAt: true })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: 'nothing to update' });
export type UpdateAiSettingsCommand = z.infer<typeof UpdateAiSettingsCommandSchema>;

export const UsageSchema = z.object({
  todayMicroUsd: z.int().min(0),
  monthMicroUsd: z.int().min(0),
  dailyLimitMicroUsd: z.int().min(0),
  monthlyLimitMicroUsd: z.int().min(0),
  /** BYOK and local runs are paid by the user and listed separately. */
  userPaidRunsThisMonth: z.int().min(0),
  recent: z.array(
    z.object({
      runId: UuidSchema,
      taskType: z.string(),
      provider: ProviderIdSchema,
      model: z.string(),
      authType: AuthTypeSchema,
      inputTokens: z.int().min(0),
      outputTokens: z.int().min(0),
      costMicroUsd: z.int().min(0),
      outcome: z.enum(['ok', 'error', 'blocked']),
      startedAt: IsoDateTimeSchema,
    }),
  ),
});
export type Usage = z.infer<typeof UsageSchema>;

// ---------------------------------------------------------------------------
// Provider connections (BYOK)
// ---------------------------------------------------------------------------

/** API keys are never returned; only a short hint like `…a1b2`. */
export const ProviderConnectionViewSchema = z.object({
  id: UuidSchema,
  provider: ProviderIdSchema,
  authType: AuthTypeSchema,
  label: z.string(),
  keyHint: z.string().max(8),
  status: z.enum(['active', 'revoked']),
  createdAt: IsoDateTimeSchema,
  lastUsedAt: IsoDateTimeSchema.nullable(),
});
export type ProviderConnectionView = z.infer<typeof ProviderConnectionViewSchema>;

export const CreateProviderConnectionCommandSchema = z.object({
  provider: ProviderIdSchema,
  label: z.string().trim().min(1).max(50),
  apiKey: z
    .string()
    .trim()
    .min(8)
    .max(512)
    .regex(/^[\x21-\x7e]+$/, 'printable ASCII without spaces'),
  consents: z.array(ProviderConsentSchema),
});
export type CreateProviderConnectionCommand = z.infer<typeof CreateProviderConnectionCommandSchema>;

export const ProvidersResponseSchema = z.object({
  connections: z.array(ProviderConnectionViewSchema),
  /** Providers the user can connect with their own key in this environment. */
  available: z.array(
    z.object({
      id: ProviderIdSchema,
      displayName: z.string(),
      requiredConsents: z.array(ProviderConsentSchema),
    }),
  ),
});
export type ProvidersResponse = z.infer<typeof ProvidersResponseSchema>;

// ---------------------------------------------------------------------------
// Chat
// ---------------------------------------------------------------------------

export const CHAT_MAX_CHARS = 2000;

export const ChatRoleSchema = z.enum(['user', 'pet']);
export const ChatKindSchema = z.enum([
  'chat',
  'crisis',
  'disclosure',
  'proactive',
  'notice',
  // Phase 7: delivered reminders and scheduled briefings.
  'reminder',
  'briefing',
]);
export type ChatKind = z.infer<typeof ChatKindSchema>;

export const ChatMessageViewSchema = z.object({
  id: UuidSchema,
  role: ChatRoleSchema,
  kind: ChatKindSchema,
  content: z.string(),
  /** Every pet message is AI generated or rule based; clients always mark it (plan 25). */
  aiGenerated: z.boolean(),
  createdAt: IsoDateTimeSchema,
  /** What the user might say next, in their words (ADR 0042); older servers omit it. */
  suggestion: z.string().nullish(),
});
export type ChatMessageView = z.infer<typeof ChatMessageViewSchema>;

export const SendChatCommandSchema = z.object({
  petId: UuidSchema,
  text: z.string().trim().min(1).max(CHAT_MAX_CHARS),
  locale: LocaleSchema,
  /** The conversation the user sees; it becomes the active one. Without: the active one. */
  conversationId: UuidSchema.optional(),
  /** An edited message of the user: it and everything after it are replaced. */
  replaces: UuidSchema.optional(),
});
export type SendChatCommand = z.infer<typeof SendChatCommandSchema>;

export const CrisisResourceSchema = z.object({
  name: z.string(),
  contact: z.string(),
  url: z.url().nullable(),
  note: z.string().nullable(),
});
export type CrisisResource = z.infer<typeof CrisisResourceSchema>;

export const SendChatResponseSchema = z.object({
  message: ChatMessageViewSchema,
  /** Set when the reply was produced without a model call (crisis, disclosure, kill switch). */
  reply: ChatMessageViewSchema.nullable(),
  /** Task that will produce the pet's reply; null when `reply` is set. */
  taskId: UuidSchema.nullable(),
  /** Where the message went; older servers omit it. */
  conversationId: UuidSchema.nullish(),
  crisisResources: z.array(CrisisResourceSchema).nullable(),
});
export type SendChatResponse = z.infer<typeof SendChatResponseSchema>;

/** POST /chat/regenerate: another reply to the user's last message. */
export const RegenerateChatCommandSchema = z.object({
  messageId: UuidSchema,
  locale: LocaleSchema,
});
export type RegenerateChatCommand = z.infer<typeof RegenerateChatCommandSchema>;
export const RegenerateChatResponseSchema = z.object({ taskId: UuidSchema });
export type RegenerateChatResponse = z.infer<typeof RegenerateChatResponseSchema>;

/** PUT /chat/conversation: opens a conversation on every device; a new id starts one. */
export const OpenConversationCommandSchema = z.object({
  petId: UuidSchema,
  conversationId: UuidSchema,
});
export type OpenConversationCommand = z.infer<typeof OpenConversationCommandSchema>;

export const ConversationViewSchema = z.object({
  id: UuidSchema,
  /** The beginning of the user's first message; null before it. */
  title: z.string().nullable(),
  startedAt: IsoDateTimeSchema,
  lastMessageAt: IsoDateTimeSchema.nullable(),
});
export type ConversationView = z.infer<typeof ConversationViewSchema>;

/** The active conversation: every device shows the one opened last (ADR 0038). */
export const ChatHistoryResponseSchema = z.object({
  /** Null before the first message. */
  conversation: ConversationViewSchema.nullable().default(null),
  /** All of them, the last used first. */
  conversations: z.array(ConversationViewSchema).default([]),
  messages: z.array(ChatMessageViewSchema),
  pending: z.boolean(),
  /** Open reply tasks of this conversation; cancelling them stops the reply. */
  pendingTasks: z.array(UuidSchema).default([]),
  /** A reply is open in any conversation: a PC that writes replies has work (ADR 0034). */
  replyWaiting: z.boolean().default(false),
  /** Tasks (`SendChatResponse.taskId`) whose message the pet handed over to the PC (ADR 0036). */
  pcTasks: z.array(UuidSchema).default([]),
  /** Helplines, when the loaded history contains a crisis reply (shown again after reload). */
  crisisResources: z.array(CrisisResourceSchema).nullable(),
});
export type ChatHistoryResponse = z.infer<typeof ChatHistoryResponseSchema>;

/** `desktop`: the user's PC writes the chat replies with the user's ChatGPT plan (ADR 0034). */
export const DESKTOP_REPLY_CONSENTS = [
  'ai_processing',
  'third_country_transfer',
  'background_execution',
] as const satisfies readonly ProviderConsent[];

/** `agent_runs.tools` of a reply that handed the message over to the PC (ADR 0036). */
export const PC_TASK_TOOL = 'pc.task';

/** POST /chat/replies/claim */
export const ClaimChatReplyCommandSchema = z
  .object({
    deviceId: UuidSchema,
    /** PC control is on there: the pet may hand a message over to the PC (ADR 0036). */
    pcTasks: z.boolean().default(false),
    /** Tasks given at that PC; the server does not know them (ADR 0037). */
    pcPast: z.array(PcPastSchema).max(PC_PAST_MAX).default([]),
  })
  .strict();
export type ClaimChatReplyCommand = z.infer<typeof ClaimChatReplyCommandSchema>;

export const ClaimChatReplyResponseSchema = z.object({
  /** False: replies are no longer written on a PC. */
  enabled: z.boolean(),
  task: z
    .object({
      id: UuidSchema,
      expiresAt: IsoDateTimeSchema,
      messages: z.array(
        z.object({ role: z.enum(['system', 'user', 'assistant']), content: z.string() }),
      ),
    })
    .nullable(),
});
export type ClaimChatReplyResponse = z.infer<typeof ClaimChatReplyResponseSchema>;

/** What ChatGPT may send at most; the pet's own limit is applied by the output filter. */
export const CHAT_REPLY_MAX_CHARS = 20_000;

/** POST /chat/replies/<taskId> */
export const FinishChatReplyCommandSchema = z.discriminatedUnion('outcome', [
  z.object({
    outcome: z.literal('answer'),
    deviceId: UuidSchema,
    model: z.string().min(1).max(100),
    text: z.string().max(CHAT_REPLY_MAX_CHARS),
  }),
  z.object({
    outcome: z.literal('failed'),
    deviceId: UuidSchema,
    reason: z.enum(['limit', 'unavailable']),
  }),
]);
export type FinishChatReplyCommand = z.infer<typeof FinishChatReplyCommandSchema>;

// ---------------------------------------------------------------------------
// Memories (plan 9)
// ---------------------------------------------------------------------------

export const MEMORY_KINDS = [
  'short_term',
  'episodic',
  'semantic',
  'procedural',
  'relationship',
  'working',
] as const;
export const MemoryKindSchema = z.enum(MEMORY_KINDS);
export type MemoryKind = z.infer<typeof MemoryKindSchema>;

export const MemorySourceSchema = z.enum(['user', 'model', 'system']);
export const MemorySensitivitySchema = z.enum(['normal', 'sensitive']);
export type MemorySensitivity = z.infer<typeof MemorySensitivitySchema>;

export const MEMORY_MAX_CHARS = 500;

export const MemoryViewSchema = z.object({
  id: UuidSchema,
  petId: UuidSchema,
  kind: MemoryKindSchema,
  content: z.string(),
  source: MemorySourceSchema,
  relevance: z.int().min(0).max(100),
  trust: z.int().min(0).max(100),
  sensitivity: MemorySensitivitySchema,
  expiresAt: IsoDateTimeSchema.nullable(),
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
});
export type MemoryView = z.infer<typeof MemoryViewSchema>;

export const CreateMemoryCommandSchema = z.object({
  petId: UuidSchema,
  kind: MemoryKindSchema,
  content: z.string().trim().min(1).max(MEMORY_MAX_CHARS),
  /** Needed to store a memory the rule check classifies as sensitive. */
  allowSensitive: z.boolean().optional(),
});
export type CreateMemoryCommand = z.infer<typeof CreateMemoryCommandSchema>;

export const UpdateMemoryCommandSchema = z.object({
  content: z.string().trim().min(1).max(MEMORY_MAX_CHARS),
  allowSensitive: z.boolean().optional(),
});
export type UpdateMemoryCommand = z.infer<typeof UpdateMemoryCommandSchema>;

export const MemoriesResponseSchema = z.object({ memories: z.array(MemoryViewSchema) });

// ---------------------------------------------------------------------------
// Personality (plan 8)
// ---------------------------------------------------------------------------

export const TRAITS = [
  'curiosity',
  'playfulness',
  'calmness',
  'independence',
  'courage',
  'sociability',
  'caringness',
  'humour',
  'creativity',
  'conscientiousness',
] as const;
export const TraitSchema = z.enum(TRAITS);
export type Trait = z.infer<typeof TraitSchema>;

const TraitValue = z.int().min(0).max(100);
export const TraitValuesSchema = z.object({
  curiosity: TraitValue,
  playfulness: TraitValue,
  calmness: TraitValue,
  independence: TraitValue,
  courage: TraitValue,
  sociability: TraitValue,
  caringness: TraitValue,
  humour: TraitValue,
  creativity: TraitValue,
  conscientiousness: TraitValue,
});
export type TraitValues = z.infer<typeof TraitValuesSchema>;

export const PersonalityChangeViewSchema = z.object({
  id: UuidSchema,
  trait: TraitSchema,
  delta: z.int(),
  cause: z.string(),
  source: z.enum(['user', 'experience', 'reset', 'system']),
  createdAt: IsoDateTimeSchema,
});
export type PersonalityChangeView = z.infer<typeof PersonalityChangeViewSchema>;

export const PersonalityViewSchema = z.object({
  petId: UuidSchema,
  traits: TraitValuesSchema,
  baseline: TraitValuesSchema,
  version: z.int().min(1),
  history: z.array(PersonalityChangeViewSchema),
});
export type PersonalityView = z.infer<typeof PersonalityViewSchema>;

/** User adjustment: small, bounded nudges (plan 8: "teilweise konfigurieren"). */
export const AdjustPersonalityCommandSchema = z.object({
  expectedVersion: z.int().min(1),
  changes: z
    .array(z.object({ trait: TraitSchema, delta: z.int().min(-10).max(10) }))
    .min(1)
    .max(TRAITS.length),
});
export type AdjustPersonalityCommand = z.infer<typeof AdjustPersonalityCommandSchema>;

export const ResetPersonalityCommandSchema = z.object({
  expectedVersion: z.int().min(1),
  /** Omit to reset every trait to its baseline. */
  traits: z.array(TraitSchema).min(1).optional(),
});
export type ResetPersonalityCommand = z.infer<typeof ResetPersonalityCommandSchema>;

// ---------------------------------------------------------------------------
// Agent tasks and approvals (plan 10)
// ---------------------------------------------------------------------------

export const AGENT_TASK_STATES = [
  'pending',
  'running',
  'waiting_for_approval',
  'completed',
  'failed',
  'cancelled',
] as const;
export const AgentTaskStateSchema = z.enum(AGENT_TASK_STATES);
export type AgentTaskState = z.infer<typeof AgentTaskStateSchema>;

export const AGENT_TASK_TYPES = [
  'chat.reply',
  'proactive.checkin',
  'memory.save',
  // Phase 7: a scheduled task (daily briefing) and an approved tool call.
  'schedule.run',
  'tool.execute',
] as const;
export const AgentTaskTypeSchema = z.enum(AGENT_TASK_TYPES);
export type AgentTaskType = z.infer<typeof AgentTaskTypeSchema>;

export const AgentTaskViewSchema = z.object({
  id: UuidSchema,
  petId: UuidSchema,
  type: AgentTaskTypeSchema,
  state: AgentTaskStateSchema,
  attempt: z.int().min(0),
  maxAttempts: z.int().min(1),
  error: z.string().nullable(),
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
});
export type AgentTaskView = z.infer<typeof AgentTaskViewSchema>;

export const ApprovalStateSchema = z.enum(['pending', 'approved', 'rejected', 'expired']);
export type ApprovalState = z.infer<typeof ApprovalStateSchema>;

export const ApprovalViewSchema = z.object({
  id: UuidSchema,
  taskId: UuidSchema,
  petId: UuidSchema,
  action: z.string(),
  summary: z.string(),
  state: ApprovalStateSchema,
  expiresAt: IsoDateTimeSchema,
  decidedAt: IsoDateTimeSchema.nullable(),
  createdAt: IsoDateTimeSchema,
});
export type ApprovalView = z.infer<typeof ApprovalViewSchema>;

export const DecideApprovalCommandSchema = z.object({
  decision: z.enum(['approve', 'reject']),
});
export type DecideApprovalCommand = z.infer<typeof DecideApprovalCommandSchema>;

export const AgentOverviewResponseSchema = z.object({
  tasks: z.array(AgentTaskViewSchema),
  approvals: z.array(ApprovalViewSchema),
});
export type AgentOverviewResponse = z.infer<typeof AgentOverviewResponseSchema>;

/** Realtime hints that the chat must be fetched again (private topic pet:<id>). */
export const CHAT_HINTS: readonly string[] = ['chat.message.created', 'chat.changed'];

/** Realtime broadcast `chat.message.created` (private topic pet:<id>). */
export const ChatBroadcastSchema = z.object({
  type: z.literal('chat.message.created'),
  messageId: UuidSchema,
});
