import {
  ProgressCommandResponseSchema,
  ProgressResponseSchema,
  type AdventureId,
  type InventorySlot,
  type ItemId,
  type ProgressCommandResponse,
  type ProgressResponse,
} from '@pet-agent/protocol';
import {
  ActivityResponseSchema,
  IntegrationsResponseSchema,
  InstalledSkillViewSchema,
  RemindersResponseSchema,
  ReminderViewSchema,
  ScheduleViewSchema,
  SchedulesResponseSchema,
  SkillsResponseSchema,
  type ActivityEntry,
  type CreateReminderCommand,
  type InstalledSkillView,
  type IntegrationProvider,
  type IntegrationsResponse,
  type ReminderView,
  type ScheduleView,
  type SkillId,
  type UpdateSkillCommand,
  type UpsertScheduleCommand,
} from '@pet-agent/protocol';
import {
  AgentOverviewResponseSchema,
  AiSettingsSchema,
  ApprovalViewSchema,
  ChatHistoryResponseSchema,
  ClaimChatReplyResponseSchema,
  MemoriesResponseSchema,
  MemoryViewSchema,
  PersonalityViewSchema,
  ProviderConnectionViewSchema,
  ProvidersResponseSchema,
  RegenerateChatResponseSchema,
  SendChatResponseSchema,
  UsageSchema,
  type AdjustPersonalityCommand,
  type AgentOverviewResponse,
  type AiSettings,
  type ApprovalView,
  type ChatHistoryResponse,
  type ClaimChatReplyResponse,
  type FinishChatReplyCommand,
  type CreateMemoryCommand,
  type CreateProviderConnectionCommand,
  type MemoryView,
  type PersonalityView,
  type ProviderConnectionView,
  type ProvidersResponse,
  type ResetPersonalityCommand,
  type RegenerateChatCommand,
  type RegenerateChatResponse,
  type SendChatCommand,
  type SendChatResponse,
  type UpdateAiSettingsCommand,
  type UpdateMemoryCommand,
  type Usage,
  PcCommandResponseSchema,
  PcCommandsResponseSchema,
  type AnswerPcCommand,
  type CreatePcCommand,
  type PcCommandView,
  type PcPast,
  API_VERSION,
  DEVICE_TOKEN_HEADER,
  DeviceResponseSchema,
  DevicesResponseSchema,
  HeartbeatResponseSchema,
  PresenceResponseSchema,
  RegisterDeviceResponseSchema,
  type DevicesResponse,
  type DeviceView,
  type HeartbeatCommand,
  type HeartbeatResponse,
  type PresenceView,
  type RegisterDeviceCommand,
  type UpdateDeviceCommand,
  ApiErrorSchema,
  BillingOverviewSchema,
  SocialOverviewSchema,
  SocialCommandResponseSchema,
  DevicePairingCodeResponseSchema,
  SignInCodeResponseSchema,
  type SignInCodeResponse,
  type SocialOverview,
  type SocialCommand,
  type SocialCommandResponse,
  type DevicePairingCodeResponse,
  RedirectResponseSchema,
  type BillingOverview,
  type PaidPlanId,
  DataExportSchema,
  IDEMPOTENCY_HEADER,
  MeResponseSchema,
  PetResponseSchema,
  PetViewSchema,
  ProfileSchema,
  type ApiErrorCode,
  type CreatePetCommand,
  type PetAction,
  type PetView,
  type DataExport,
  type MeResponse,
  type Profile,
  type UpdateProfileCommand,
  PairingCodeResponseSchema,
  RuntimesResponseSchema,
  type PairingCodeResponse,
  type RuntimeView,
} from '@pet-agent/protocol';
import { z } from 'zod';

export class ApiClientError extends Error {
  constructor(
    readonly status: number,
    readonly code: ApiErrorCode | 'network' | 'invalid_response',
    message: string,
  ) {
    super(message);
    this.name = 'ApiClientError';
  }
}

export interface ApiClientOptions {
  /** e.g. https://app.example.org — no trailing slash needed. */
  baseUrl: string;
  /** Returns the current Supabase access token, or null when signed out. */
  getAccessToken: () => Promise<string | null> | string | null;
  fetch?: typeof fetch;
  /** UUID generator for idempotency keys (inject expo-crypto on React Native). */
  newId?: () => string;
}

const UpdateProfileResponseSchema = z.object({ profile: ProfileSchema, replayed: z.boolean() });
const PetCommandResponseSchema = z.object({
  pet: PetViewSchema,
  replayed: z.boolean(),
  /** Achievements unlocked by this command (phase 8); older servers omit it. */
  unlocked: z.array(z.string()).default([]),
});
const DeleteResponseSchema = z.object({ deleted: z.literal(true) });
const RevokeResponseSchema = z.object({
  revoked: z.literal(true),
  deviceId: z.string(),
  replayed: z.boolean(),
});

const SettingsResponseSchema = z.object({ settings: AiSettingsSchema });
const ConnectionResponseSchema = z.object({ connection: ProviderConnectionViewSchema });
const MemoryResponseSchema = z.object({ memory: MemoryViewSchema });
const PersonalityResponseSchema = z.object({ personality: PersonalityViewSchema });
const ApprovalResponseSchema = z.object({ approval: ApprovalViewSchema });

export function createApiClient(options: ApiClientOptions) {
  const base = `${options.baseUrl.replace(/\/+$/, '')}/api/${API_VERSION}`;
  const doFetch = options.fetch ?? globalThis.fetch.bind(globalThis);
  const newId =
    options.newId ??
    (() => {
      const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
      if (!c?.randomUUID) throw new Error('crypto.randomUUID unavailable: pass options.newId');
      return c.randomUUID();
    });

  async function request<T>(
    path: string,
    schema: z.ZodType<T>,
    init: { method: string; body?: unknown; headers?: Record<string, string> },
  ): Promise<T> {
    const token = await options.getAccessToken();
    const headers: Record<string, string> = { accept: 'application/json', ...init.headers };
    if (token) headers.authorization = `Bearer ${token}`;
    if (init.body !== undefined) headers['content-type'] = 'application/json';

    let res: Response;
    try {
      res = await doFetch(`${base}${path}`, {
        method: init.method,
        headers,
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
      });
    } catch (e) {
      throw new ApiClientError(0, 'network', e instanceof Error ? e.message : 'network error');
    }

    const json: unknown = await res.json().catch(() => null);
    if (!res.ok) {
      const parsed = ApiErrorSchema.safeParse(json);
      if (parsed.success) {
        throw new ApiClientError(res.status, parsed.data.error.code, parsed.data.error.message);
      }
      throw new ApiClientError(res.status, 'invalid_response', `HTTP ${res.status}`);
    }
    const parsed = schema.safeParse(json);
    if (!parsed.success)
      throw new ApiClientError(res.status, 'invalid_response', 'unexpected response shape');
    return parsed.data;
  }

  return {
    /** Commands to a PC from the web (ADR 0031), newest first. */
    listPcCommands(): Promise<{ commands: PcCommandView[]; browser: string | null }> {
      return request('/pc-commands', PcCommandsResponseSchema, { method: 'GET' });
    },
    /** Pass the same key to retry safely. */
    createPcCommand(
      cmd: CreatePcCommand,
      idempotencyKey: string = newId(),
    ): Promise<{ command: PcCommandView }> {
      return request('/pc-commands', PcCommandResponseSchema, {
        method: 'POST',
        body: cmd,
        headers: { [IDEMPOTENCY_HEADER]: idempotencyKey },
      });
    },
    answerPcCommand(id: string, cmd: AnswerPcCommand): Promise<{ command: PcCommandView }> {
      return request(`/pc-commands/${encodeURIComponent(id)}/answer`, PcCommandResponseSchema, {
        method: 'POST',
        body: cmd,
      });
    },
    cancelPcCommand(id: string): Promise<{ command: PcCommandView }> {
      return request(`/pc-commands/${encodeURIComponent(id)}/cancel`, PcCommandResponseSchema, {
        method: 'POST',
        body: {},
      });
    },
    getMe(): Promise<MeResponse> {
      return request('/me', MeResponseSchema, { method: 'GET' });
    },
    /** Pass the same key to retry safely; a new key is generated otherwise. */
    updateProfile(
      cmd: UpdateProfileCommand,
      idempotencyKey: string = newId(),
    ): Promise<{ profile: Profile; replayed: boolean }> {
      return request('/me/profile', UpdateProfileResponseSchema, {
        method: 'PATCH',
        body: cmd,
        headers: { [IDEMPOTENCY_HEADER]: idempotencyKey },
      });
    },
    exportData(): Promise<DataExport> {
      return request('/me/export', DataExportSchema, { method: 'GET' });
    },
    /** The caller's pet evaluated now, or null before onboarding. */
    async getPet(): Promise<PetView | null> {
      return (await request('/pet', PetResponseSchema, { method: 'GET' })).pet;
    },
    createPet(
      cmd: Pick<CreatePetCommand, 'name'> & Partial<CreatePetCommand>,
      idempotencyKey: string = newId(),
    ): Promise<{ pet: PetView; replayed: boolean }> {
      return request('/pet', PetCommandResponseSchema, {
        method: 'POST',
        body: cmd,
        headers: { [IDEMPOTENCY_HEADER]: idempotencyKey },
      });
    },
    /** Refusals (e.g. `pet_asleep`) arrive as ApiClientError with code `conflict` and the reason as message. */
    petAction(
      petId: string,
      action: PetAction,
      idempotencyKey: string = newId(),
    ): Promise<{ pet: PetView; replayed: boolean; unlocked: string[] }> {
      return request(`/pet/actions/${action}`, PetCommandResponseSchema, {
        method: 'POST',
        body: { petId },
        headers: { [IDEMPOTENCY_HEADER]: idempotencyKey },
      });
    },
    listDevices(): Promise<DevicesResponse> {
      return request('/devices', DevicesResponseSchema, { method: 'GET' });
    },
    /** Registers this client as a device. Keep `cmd.secret` locally; it is the device's key. */
    registerDevice(
      cmd: RegisterDeviceCommand,
      idempotencyKey: string = newId(),
    ): Promise<{ device: DeviceView; protocolVersion: number; replayed: boolean }> {
      return request('/devices', RegisterDeviceResponseSchema, {
        method: 'POST',
        body: cmd,
        headers: { [IDEMPOTENCY_HEADER]: idempotencyKey },
      });
    },
    /** `deviceToken` = `<deviceId>.<secret>`. 403 `device_unknown` means the device was removed. */
    heartbeat(deviceToken: string, beat: HeartbeatCommand): Promise<HeartbeatResponse> {
      return request('/devices/heartbeat', HeartbeatResponseSchema, {
        method: 'POST',
        body: beat,
        headers: { [DEVICE_TOKEN_HEADER]: deviceToken },
      });
    },
    updateDevice(
      deviceId: string,
      cmd: UpdateDeviceCommand,
      idempotencyKey: string = newId(),
    ): Promise<{ device: DeviceView; replayed: boolean }> {
      return request(`/devices/${encodeURIComponent(deviceId)}`, DeviceResponseSchema, {
        method: 'PATCH',
        body: cmd,
        headers: { [IDEMPOTENCY_HEADER]: idempotencyKey },
      });
    },
    /** Unpair: the device loses its key and its sign-in session. */
    revokeDevice(
      deviceId: string,
      idempotencyKey: string = newId(),
    ): Promise<{ revoked: true; deviceId: string; replayed: boolean }> {
      return request(`/devices/${encodeURIComponent(deviceId)}`, RevokeResponseSchema, {
        method: 'DELETE',
        headers: { [IDEMPOTENCY_HEADER]: idempotencyKey },
      });
    },
    async getPresence(): Promise<PresenceView> {
      return (await request('/presence', PresenceResponseSchema, { method: 'GET' })).presence;
    },
    /** A device id pins the pet there; null returns to automatic choice. */
    async selectPresence(
      deviceId: string | null,
      idempotencyKey: string = newId(),
    ): Promise<PresenceView> {
      return (
        await request('/presence', PresenceResponseSchema, {
          method: 'PUT',
          body: { deviceId },
          headers: { [IDEMPOTENCY_HEADER]: idempotencyKey },
        })
      ).presence;
    },
    // ---------------------------------------------------------------- AI companion (phase 5)
    /** `locale` picks the language of the helplines returned with a crisis reply. */
    getChat(locale?: 'de' | 'en'): Promise<ChatHistoryResponse> {
      const query = locale ? `?locale=${locale}` : '';
      return request(`/chat${query}`, ChatHistoryResponseSchema, { method: 'GET' });
    },
    /** Crisis and disclosure answers come back at once in `reply`; others arrive via realtime/refetch. */
    sendChat(cmd: SendChatCommand, idempotencyKey: string = newId()): Promise<SendChatResponse> {
      return request('/chat', SendChatResponseSchema, {
        method: 'POST',
        body: cmd,
        headers: { [IDEMPOTENCY_HEADER]: idempotencyKey },
      });
    },
    /** Another reply to the user's last message; the old one is deleted. */
    regenerateChat(
      cmd: RegenerateChatCommand,
      idempotencyKey: string = newId(),
    ): Promise<RegenerateChatResponse> {
      return request('/chat/regenerate', RegenerateChatResponseSchema, {
        method: 'POST',
        body: cmd,
        headers: { [IDEMPOTENCY_HEADER]: idempotencyKey },
      });
    },
    /** Opens a conversation on every device; a new id starts one (ADR 0038). */
    async openConversation(petId: string, conversationId: string): Promise<void> {
      await request('/chat/conversation', z.object({ conversationId: z.string() }), {
        method: 'PUT',
        body: { petId, conversationId },
      });
    },
    async deleteConversation(id: string): Promise<void> {
      await request(`/chat/conversations/${id}`, z.object({ deleted: z.boolean() }), {
        method: 'DELETE',
      });
    },
    /** Nobody waits for this task any more; `conflict` = it has already finished. */
    async cancelAgentTask(id: string): Promise<void> {
      await request(
        `/agent/tasks/${encodeURIComponent(id)}/cancel`,
        z.object({ cancelled: z.literal(true) }),
        { method: 'POST' },
      );
    },
    /** Desktop app only: the next chat message this PC should answer (ADR 0034). */
    claimChatReply(
      deviceId: string,
      pcTasks: boolean,
      pcPast: readonly PcPast[],
    ): Promise<ClaimChatReplyResponse> {
      return request('/chat/replies/claim', ClaimChatReplyResponseSchema, {
        method: 'POST',
        body: { deviceId, pcTasks, pcPast },
      });
    },
    async finishChatReply(taskId: string, cmd: FinishChatReplyCommand): Promise<void> {
      await request(`/chat/replies/${taskId}`, z.object({ accepted: z.boolean() }), {
        method: 'POST',
        body: cmd,
      });
    },
    async getAiSettings(): Promise<AiSettings> {
      return (await request('/ai/settings', SettingsResponseSchema, { method: 'GET' })).settings;
    },
    async updateAiSettings(patch: UpdateAiSettingsCommand): Promise<AiSettings> {
      return (
        await request('/ai/settings', SettingsResponseSchema, { method: 'PATCH', body: patch })
      ).settings;
    },
    getUsage(): Promise<Usage> {
      return request('/ai/usage', UsageSchema, { method: 'GET' });
    },
    listProviders(): Promise<ProvidersResponse> {
      return request('/ai/providers', ProvidersResponseSchema, { method: 'GET' });
    },
    async connectProvider(
      cmd: CreateProviderConnectionCommand,
      idempotencyKey: string = newId(),
    ): Promise<ProviderConnectionView> {
      return (
        await request('/ai/providers', ConnectionResponseSchema, {
          method: 'POST',
          body: cmd,
          headers: { [IDEMPOTENCY_HEADER]: idempotencyKey },
        })
      ).connection;
    },
    async revokeProvider(id: string): Promise<void> {
      await request(
        `/ai/providers/${encodeURIComponent(id)}`,
        z.object({ revoked: z.literal(true) }),
        {
          method: 'DELETE',
        },
      );
    },
    async listMemories(): Promise<MemoryView[]> {
      return (await request('/memories', MemoriesResponseSchema, { method: 'GET' })).memories;
    },
    async createMemory(
      cmd: CreateMemoryCommand,
      idempotencyKey: string = newId(),
    ): Promise<MemoryView> {
      return (
        await request('/memories', MemoryResponseSchema, {
          method: 'POST',
          body: cmd,
          headers: { [IDEMPOTENCY_HEADER]: idempotencyKey },
        })
      ).memory;
    },
    async updateMemory(id: string, cmd: UpdateMemoryCommand): Promise<MemoryView> {
      return (
        await request(`/memories/${encodeURIComponent(id)}`, MemoryResponseSchema, {
          method: 'PATCH',
          body: cmd,
        })
      ).memory;
    },
    async deleteMemory(id: string): Promise<void> {
      await request(`/memories/${encodeURIComponent(id)}`, z.object({ deleted: z.literal(true) }), {
        method: 'DELETE',
      });
    },
    async getPersonality(): Promise<PersonalityView> {
      return (await request('/personality', PersonalityResponseSchema, { method: 'GET' }))
        .personality;
    },
    async adjustPersonality(cmd: AdjustPersonalityCommand): Promise<PersonalityView> {
      return (
        await request('/personality', PersonalityResponseSchema, { method: 'POST', body: cmd })
      ).personality;
    },
    async resetPersonality(cmd: ResetPersonalityCommand): Promise<PersonalityView> {
      return (
        await request('/personality/reset', PersonalityResponseSchema, {
          method: 'POST',
          body: cmd,
        })
      ).personality;
    },
    getAgentOverview(): Promise<AgentOverviewResponse> {
      return request('/agent', AgentOverviewResponseSchema, { method: 'GET' });
    },
    async decideApproval(
      id: string,
      decision: 'approve' | 'reject',
      idempotencyKey: string = newId(),
    ): Promise<ApprovalView> {
      return (
        await request(`/agent/approvals/${encodeURIComponent(id)}`, ApprovalResponseSchema, {
          method: 'POST',
          body: { decision },
          headers: { [IDEMPOTENCY_HEADER]: idempotencyKey },
        })
      ).approval;
    },
    // ---------------------------------------------------------------- personal runners (5b)
    async listRuntimes(): Promise<RuntimeView[]> {
      return (await request('/runtimes', RuntimesResponseSchema, { method: 'GET' })).runtimes;
    },
    /** One-time code for `pet-runner pair`, valid for 10 minutes. */
    createPairingCode(): Promise<PairingCodeResponse> {
      return request('/runtimes/pairing', PairingCodeResponseSchema, { method: 'POST' });
    },
    async revokeRuntime(id: string): Promise<void> {
      await request(`/runtimes/${encodeURIComponent(id)}`, z.object({ revoked: z.literal(true) }), {
        method: 'DELETE',
      });
    },
    // ---------------------------------------------------------------- skills (phase 7)
    async listSkills(): Promise<InstalledSkillView[]> {
      return (await request('/skills', SkillsResponseSchema, { method: 'GET' })).skills;
    },
    async updateSkill(
      id: SkillId,
      cmd: UpdateSkillCommand,
      idempotencyKey: string = newId(),
    ): Promise<InstalledSkillView> {
      return (
        await request(
          `/skills/${encodeURIComponent(id)}`,
          z.object({ skill: InstalledSkillViewSchema, replayed: z.boolean() }),
          { method: 'PATCH', body: cmd, headers: { [IDEMPOTENCY_HEADER]: idempotencyKey } },
        )
      ).skill;
    },
    async listReminders(): Promise<ReminderView[]> {
      return (await request('/reminders', RemindersResponseSchema, { method: 'GET' })).reminders;
    },
    async createReminder(
      cmd: CreateReminderCommand,
      idempotencyKey: string = newId(),
    ): Promise<ReminderView> {
      return (
        await request(
          '/reminders',
          z.object({ reminder: ReminderViewSchema, replayed: z.boolean() }),
          { method: 'POST', body: cmd, headers: { [IDEMPOTENCY_HEADER]: idempotencyKey } },
        )
      ).reminder;
    },
    async cancelReminder(id: string): Promise<void> {
      await request(
        `/reminders/${encodeURIComponent(id)}`,
        z.object({ cancelled: z.literal(true) }),
        { method: 'DELETE' },
      );
    },
    async listSchedules(): Promise<ScheduleView[]> {
      return (await request('/schedules', SchedulesResponseSchema, { method: 'GET' })).schedules;
    },
    async upsertSchedule(
      cmd: UpsertScheduleCommand,
      idempotencyKey: string = newId(),
    ): Promise<ScheduleView> {
      return (
        await request(
          '/schedules',
          z.object({ schedule: ScheduleViewSchema, replayed: z.boolean() }),
          { method: 'PUT', body: cmd, headers: { [IDEMPOTENCY_HEADER]: idempotencyKey } },
        )
      ).schedule;
    },
    listIntegrations(): Promise<IntegrationsResponse> {
      return request('/integrations', IntegrationsResponseSchema, { method: 'GET' });
    },
    /** Returns the provider's consent URL; open it in the browser. */
    async startIntegration(provider: IntegrationProvider): Promise<string> {
      return (
        await request(`/integrations/${provider}`, z.object({ url: z.url() }), { method: 'POST' })
      ).url;
    },
    async removeIntegration(provider: IntegrationProvider): Promise<void> {
      await request(
        `/integrations/${provider}`,
        z.object({ removed: z.literal(true), revokedAtProvider: z.boolean() }),
        { method: 'DELETE' },
      );
    },
    // ---------------------------------------------------------------- phase 8
    getProgress(): Promise<ProgressResponse> {
      return request('/progress', ProgressResponseSchema, { method: 'GET' });
    },
    /** `slot: null` takes the item off or puts it away. Refusals: conflict + ProgressRefusal. */
    equipItem(
      petId: string,
      itemId: ItemId,
      slot: InventorySlot | null,
      idempotencyKey: string = newId(),
    ): Promise<ProgressCommandResponse> {
      return request('/inventory/equip', ProgressCommandResponseSchema, {
        method: 'POST',
        body: { petId, itemId, slot },
        headers: { [IDEMPOTENCY_HEADER]: idempotencyKey },
      });
    },
    startAdventure(
      petId: string,
      adventureId: AdventureId,
      idempotencyKey: string = newId(),
    ): Promise<ProgressCommandResponse> {
      return request('/adventures', ProgressCommandResponseSchema, {
        method: 'POST',
        body: { petId, adventureId },
        headers: { [IDEMPOTENCY_HEADER]: idempotencyKey },
      });
    },
    claimAdventure(
      petId: string,
      idempotencyKey: string = newId(),
    ): Promise<ProgressCommandResponse> {
      return request('/adventures/claim', ProgressCommandResponseSchema, {
        method: 'POST',
        body: { petId },
        headers: { [IDEMPOTENCY_HEADER]: idempotencyKey },
      });
    },
    // ---------------------------------------------------------------- phase 9
    getBilling(): Promise<BillingOverview> {
      return request('/billing', BillingOverviewSchema, { method: 'GET' });
    },
    /** Stripe Checkout URL (web only). 503 `billing_not_configured` when Stripe is not set up. */
    async startCheckout(plan: PaidPlanId): Promise<string> {
      return (
        await request('/billing/checkout', RedirectResponseSchema, {
          method: 'POST',
          body: { plan },
        })
      ).url;
    },
    async openBillingPortal(): Promise<string> {
      return (
        await request('/billing/portal', RedirectResponseSchema, { method: 'POST', body: {} })
      ).url;
    },
    /** Phase 10 (ADR 0024): friends page; reading marks received visits as seen. */
    getSocial(): Promise<SocialOverview> {
      return request('/social', SocialOverviewSchema, { method: 'GET' });
    },
    /** One social command. Refusals: conflict + SocialRefusal. */
    socialCommand(
      command: SocialCommand,
      idempotencyKey: string = newId(),
    ): Promise<SocialCommandResponse> {
      return request('/social', SocialCommandResponseSchema, {
        method: 'POST',
        body: command,
        headers: { [IDEMPOTENCY_HEADER]: idempotencyKey },
      });
    },
    /** One-time code to sign in another app; web session cookie only (ADR 0030). */
    createSignInCode(): Promise<SignInCodeResponse> {
      return request('/me/sign-in-code', SignInCodeResponseSchema, { method: 'POST', body: {} });
    },
    /** One-time code (10 minutes) to pair a physical pet body (ADR 0025). */
    createDevicePairingCode(): Promise<DevicePairingCodeResponse> {
      return request('/devices/pairing-codes', DevicePairingCodeResponseSchema, {
        method: 'POST',
        body: {},
      });
    },
    async listActivity(): Promise<ActivityEntry[]> {
      return (await request('/activity', ActivityResponseSchema, { method: 'GET' })).entries;
    },
    deleteAccount(): Promise<{ deleted: true }> {
      return request('/me', DeleteResponseSchema, {
        method: 'DELETE',
        body: { confirm: 'DELETE' },
      });
    },
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;

/** Maps API errors to the device session's failure kinds (`@pet-agent/core` createDeviceSession). */
export function classifyDeviceFailure(
  error: unknown,
): 'revoked' | 'replayed' | 'unsupported' | 'transient' {
  if (error instanceof ApiClientError) {
    if (error.status === 403 && error.message === 'device_unknown') return 'revoked';
    if (error.status === 409 && error.message === 'heartbeat_replayed') return 'replayed';
    if (error.status === 426) return 'unsupported';
  }
  return 'transient';
}
