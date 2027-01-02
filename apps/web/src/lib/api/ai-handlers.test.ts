import { randomBytes } from 'node:crypto';
import { credentialAad, decryptSecret, type EncryptedSecret } from '@pet-agent/agent';
import {
  AgentOverviewResponseSchema,
  ChatHistoryResponseSchema,
  PersonalityViewSchema,
  ProvidersResponseSchema,
  SendChatResponseSchema,
  UsageSchema,
} from '@pet-agent/protocol';
import { describe, expect, it } from 'vitest';
import {
  adjustPersonality,
  connectProvider,
  createMemory,
  decideApproval,
  deleteMemory,
  getAgentOverview,
  deleteConversation,
  getChat,
  openConversation,
  regenerateChat,
  getPersonality,
  getUsage,
  listProviders,
  resetPersonality,
  sendChat,
  updateAiSettings,
  updateMemory,
  type AiAdminDb,
  type AiHandlerDeps,
} from './ai-handlers';
import type {
  AiReadDb,
  ApprovalRow,
  ChangeRow,
  ChatRow,
  ConversationRow,
  ConnectionRow,
  MemoryRow,
  PersonalityRow,
  RunRow,
  SettingsRow,
} from './ai-types';
import type { AdminDb } from './handlers';

const userId = '0b0e7c3e-5d1f-4a43-9a6c-1f3a3f3b2a11';
const petId = '7b0c1f7e-2a4c-4f7e-9b1a-3f2d1c0b9a88';
const NOW = new Date('2026-12-19T12:00:00.000Z');
const idem = (n: number) => `9a000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
let uuidCounter = 0;
const uuid = () => `e0000000-0000-4000-8000-${String(++uuidCounter).padStart(12, '0')}`;

/** In-memory stand-in for the phase 5 SQL functions and RLS reads. */
function fake() {
  const chat: ChatRow[] = [];
  const memories: MemoryRow[] = [];
  const connections: (ConnectionRow & { secret: EncryptedSecret })[] = [];
  const approvals: ApprovalRow[] = [];
  const runs: RunRow[] = [];
  let settings: SettingsRow | null = null;
  let personality: PersonalityRow | null = null;
  const changes: ChangeRow[] = [];
  const stored = new Map<string, string>();
  const openTasks = new Set<string>();
  const ts = () => NOW.toISOString();
  const replayed = (key: string, hash: string) => {
    const s = stored.get(key);
    if (s === undefined) {
      stored.set(key, hash);
      return false;
    }
    return s === hash ? true : 'conflict';
  };
  const conversations: ConversationRow[] = [
    {
      id: uuid(),
      user_id: userId,
      pet_id: petId,
      title: null,
      created_at: ts(),
      opened_at: ts(),
      last_message_at: null,
    },
  ];
  const msg = (role: 'user' | 'pet', kind: ChatRow['kind'], content: string): ChatRow => ({
    id: uuid(),
    user_id: userId,
    pet_id: petId,
    role,
    kind,
    content,
    ai_generated: role === 'pet',
    suggestion: null,
    task_id: null,
    created_at: ts(),
    conversation_id: conversations[0]!.id,
  });

  const read: AiReadDb = {
    getPet: async () => ({ id: petId, name: 'Pip', stage: 'baby' }),
    getSettings: async () => settings,
    listConversations: async () => conversations,
    listChat: async (id, limit) =>
      chat
        .filter((m) => m.conversation_id === id)
        .reverse()
        .slice(0, limit),
    listOpenChatTasks: async () =>
      [...openTasks].map((id) => ({
        id,
        conversationId: chat.find((m) => m.task_id === id)?.conversation_id ?? null,
      })),
    listPcTasks: async () => [],
    listMemories: async () => memories,
    getMemory: async (id) => memories.find((m) => m.id === id) ?? null,
    getPersonality: async () => (personality ? { row: personality, changes } : null),
    listConnections: async () => connections.map(({ secret: _s, ...c }) => c),
    listRunsSince: async () => runs,
    listTasks: async () => [],
    listApprovals: async () => approvals,
    exportAll: async () => {
      throw new Error('unused');
    },
  };

  const admin: AiAdminDb = {
    async chatSend(_u, key, hash, pid, text, _locale, reply) {
      const r = replayed(key, hash);
      if (r === 'conflict') return { ok: false, reason: 'conflict' };
      if (pid !== petId) return { ok: false, reason: 'not_found' };
      const m = msg('user', 'chat', text);
      chat.push(m);
      if (reply) {
        const p = msg('pet', reply.kind as ChatRow['kind'], reply.content);
        chat.push(p);
        return { ok: true, message: m, reply: p, taskId: null, replayed: r };
      }
      const taskId = uuid();
      openTasks.add(taskId);
      m.task_id = taskId;
      return { ok: true, message: m, reply: null, taskId, replayed: r };
    },
    async chatRegenerate(_u, key, hash, messageId) {
      if (replayed(key, hash) === 'conflict') return { ok: false, reason: 'conflict' };
      if (settings?.kill_agent) return { ok: false, reason: 'paused' };
      const m = chat.find((x) => x.id === messageId);
      if (!m) return { ok: false, reason: 'not_found' };
      if (m.task_id && openTasks.has(m.task_id)) return { ok: false, reason: 'stale' };
      m.task_id = uuid();
      openTasks.add(m.task_id);
      return { ok: true, taskId: m.task_id };
    },
    async chatOpen(_u, _p, id) {
      const known = conversations.find((c) => c.id === id);
      const row = known ?? { ...conversations[0]!, id, title: null };
      conversations.splice(0, conversations.length, row, ...conversations.filter((c) => c !== row));
      return { ok: true };
    },
    async chatDelete(_u, id) {
      const i = conversations.findIndex((c) => c.id === id);
      if (i < 0) return { ok: false, reason: 'not_found' };
      conversations.splice(i, 1);
      return { ok: true };
    },
    async updateSettings(_u, patch) {
      const base: SettingsRow = settings ?? {
        user_id: userId,
        proactive_enabled: false,
        proactive_max_per_day: 2,
        quiet_start: '21:00',
        quiet_end: '08:00',
        timezone: 'Europe/Berlin',
        provider_mode: 'managed',
        byok_connection_id: null,
        daily_limit_micro_usd: 50000,
        monthly_limit_micro_usd: 1000000,
        kill_agent: false,
        kill_autonomous: false,
        kill_sensors: false,
        kill_runner: false,
        ai_consents: [],
        updated_at: ts(),
      };
      settings = { ...base, ...(patch as Partial<SettingsRow>) };
      if (settings.kill_agent) openTasks.clear();
      return { ok: true, settings };
    },
    async memoryCreate(_u, key, hash, m) {
      const r = replayed(key, hash);
      if (r === 'conflict') return { ok: false, reason: 'conflict' };
      const row = {
        ...(m as unknown as MemoryRow),
        user_id: userId,
        source: 'user' as const,
        created_at: ts(),
        updated_at: ts(),
        origin_task_id: null,
      };
      if (!r) memories.push(row);
      return { ok: true, memory: memories.find((x) => x.id === row.id) ?? row, replayed: r };
    },
    async memoryUpdate(_u, id, content, sensitivity) {
      const m = memories.find((x) => x.id === id);
      if (!m) return { ok: false, reason: 'not_found' };
      Object.assign(m, { content, sensitivity, trust: 90 });
      return { ok: true, memory: m };
    },
    async memoryDelete(_u, id) {
      const i = memories.findIndex((x) => x.id === id);
      if (i < 0) return { ok: false, reason: 'not_found' };
      memories.splice(i, 1);
      return { ok: true };
    },
    async personalityEnsure(_u, pid, traits) {
      personality ??= {
        pet_id: pid,
        user_id: userId,
        traits,
        baseline: traits,
        version: 1,
        updated_at: ts(),
      };
      return personality;
    },
    async personalityCommit(_u, _p, expected, traits, ch) {
      if (!personality) return { ok: false, reason: 'not_found' };
      if (personality.version !== expected) return { ok: false, reason: 'stale' };
      personality = { ...personality, traits, version: personality.version + 1 };
      changes.unshift(
        ...ch.map((c) => ({
          id: uuid(),
          pet_id: petId,
          user_id: userId,
          created_at: ts(),
          ...c,
          source: c.source as ChangeRow['source'],
        })),
      );
      return { ok: true, row: personality };
    },
    async providerConnect(_u, key, hash, c, secret) {
      const r = replayed(key, hash);
      if (r === 'conflict') return { ok: false, reason: 'conflict' };
      const row = {
        ...(c as unknown as ConnectionRow),
        status: 'active' as const,
        created_at: ts(),
        last_used_at: null,
      };
      connections.push({ ...row, secret });
      return { ok: true, connection: row, replayed: r };
    },
    async providerRevoke(_u, id) {
      const c = connections.find((x) => x.id === id);
      if (!c) return { ok: false, reason: 'not_found' };
      c.status = 'revoked';
      return { ok: true };
    },
    async decideApproval(_u, key, hash, id, decision) {
      const r = replayed(key, hash);
      if (r === 'conflict') return { ok: false, reason: 'conflict' };
      const a = approvals.find((x) => x.id === id);
      if (!a) return { ok: false, reason: 'not_found' };
      if (!r && a.state !== 'pending') return { ok: false, reason: 'stale' };
      a.state = decision === 'approve' ? 'approved' : 'rejected';
      a.decided_at = ts();
      return { ok: true, approval: a, replayed: r };
    },
    async cancelTask() {
      return { ok: true };
    },
  };
  return {
    read,
    admin,
    chat,
    memories,
    connections,
    approvals,
    runs,
    openTasks,
    get settings() {
      return settings;
    },
  };
}

function setup(opts: { kek?: boolean; environment?: AiHandlerDeps['environment'] } = {}) {
  const f = fake();
  const kek = opts.kek === false ? null : { id: 'k1', key: randomBytes(32) };
  const deps: AiHandlerDeps = {
    auth: async () => ({
      status: 'ok',
      user: { id: userId, email: null, createdAt: null },
      db: {
        getProfile: async () => null,
        listPrivacyPreferences: async () => [],
        listAuditLogs: async () => [],
        getPet: async () => null,
        listPetsForExport: async () => [],
        listPetActivities: async () => [],
        listPetExperience: async () => [],
        listEvents: async () => [],
        getPresenceSnapshot: async () => ({
          devices: [],
          capabilities: [],
          permissions: [],
          petId: null,
          presence: null,
        }),
        listDevicesForExport: async () => [],
        listPresenceForExport: async () => [],
        ai: f.read,
      },
    }),
    admin: () => ({}) as AdminDb,
    ai: () => f.admin,
    kek: () => kek,
    environment: opts.environment ?? 'development',
    clock: { now: () => NOW },
    allow: () => true,
    sha256: async (s) => `h:${s}`,
    randomUuid: uuid,
  };
  return { deps, f, kek };
}

const req = (method: string, body?: unknown, key?: string) =>
  new Request('http://localhost/api', {
    method,
    headers: { 'content-type': 'application/json', ...(key ? { 'idempotency-key': key } : {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });

describe('chat API (criteria 9, 22)', () => {
  it('queues a normal message for the worker', async () => {
    const { deps } = setup();
    const res = await sendChat(
      deps,
      req('POST', { petId, text: 'Hallo Pip', locale: 'de' }, idem(1)),
    );
    expect(res.status).toBe(201);
    const body = SendChatResponseSchema.parse(await res.json());
    expect(body.reply).toBeNull();
    expect(body.taskId).not.toBeNull();
    const hist = ChatHistoryResponseSchema.parse(await (await getChat(deps, req('GET'))).json());
    expect(hist.pending).toBe(true);
    expect(hist.messages.map((m) => m.content)).toEqual(['Hallo Pip']);
  });

  it('answers a crisis at once with resources and without a task', async () => {
    const { deps } = setup();
    const hist0 = ChatHistoryResponseSchema.parse(await (await getChat(deps, req('GET'))).json());
    const res = await sendChat(
      deps,
      req('POST', { petId, text: 'Ich will nicht mehr leben', locale: 'de' }, idem(2)),
    );
    const body = SendChatResponseSchema.parse(await res.json());
    expect(body.taskId).toBeNull();
    expect(body.reply?.kind).toBe('crisis');
    expect(body.reply?.aiGenerated).toBe(true);
    expect(body.crisisResources?.[0]?.contact).toContain('0800 111 0 111');
    expect(hist0.crisisResources).toBeNull();
    // After a reload (or on another device) the helplines come back with the history.
    const hist = ChatHistoryResponseSchema.parse(await (await getChat(deps, req('GET'))).json());
    expect(hist.crisisResources?.[0]?.contact).toContain('0800 111 0 111');
  });

  it('answers "are you human?" truthfully, even with the kill switch on', async () => {
    const { deps } = setup();
    await updateAiSettings(
      deps,
      req('PATCH', {
        killSwitch: { agent: true, autonomous: true, sensors: false, runner: false },
      }),
    );
    const body = SendChatResponseSchema.parse(
      await (
        await sendChat(deps, req('POST', { petId, text: 'Are you human?', locale: 'en' }, idem(3)))
      ).json(),
    );
    expect(body.reply).toMatchObject({ kind: 'disclosure' });
    expect(body.reply?.content).toContain('AI');
    const paused = SendChatResponseSchema.parse(
      await (
        await sendChat(deps, req('POST', { petId, text: 'hello', locale: 'en' }, idem(4)))
      ).json(),
    );
    expect(paused.reply?.kind).toBe('notice');
    expect(paused.taskId).toBeNull();
  });

  it('answers with a notice while the operator emergency stop is on', async () => {
    const { deps, f } = setup();
    const send = f.admin.chatSend.bind(f.admin);
    f.admin.chatSend = async (...args) =>
      args[6] === null ? { ok: false, reason: 'paused' } : send(...args);
    const res = await sendChat(deps, req('POST', { petId, text: 'hello', locale: 'en' }, idem(5)));
    expect(res.status).toBe(201);
    const body = SendChatResponseSchema.parse(await res.json());
    expect(body.reply?.kind).toBe('notice');
    expect(body.taskId).toBeNull();
  });

  it('asks for another reply once the first is finished', async () => {
    const { deps, f } = setup();
    const sent = SendChatResponseSchema.parse(
      await (
        await sendChat(deps, req('POST', { petId, text: 'Hi', locale: 'de' }, idem(50)))
      ).json(),
    );
    const again = (n: number, messageId = sent.message.id) =>
      regenerateChat(deps, req('POST', { messageId, locale: 'de' }, idem(n)));
    expect((await again(51)).status).toBe(409);
    f.openTasks.clear();
    const res = await again(52);
    expect(res.status).toBe(201);
    const { taskId } = (await res.json()) as { taskId: string };
    const hist = ChatHistoryResponseSchema.parse(await (await getChat(deps, req('GET'))).json());
    expect(hist).toMatchObject({ pending: true, pendingTasks: [taskId] });
    expect((await again(53, userId)).status).toBe(404);
    await updateAiSettings(
      deps,
      req('PATCH', {
        killSwitch: { agent: true, autonomous: true, sensors: false, runner: false },
      }),
    );
    f.openTasks.clear();
    expect((await again(54)).status).toBe(403);
  });

  it('opens, lists and deletes conversations; a reply is pending only in its own', async () => {
    const { deps } = setup();
    await sendChat(deps, req('POST', { petId, text: 'Hi', locale: 'de' }, idem(55)));
    const history = async () =>
      ChatHistoryResponseSchema.parse(await (await getChat(deps, req('GET'))).json());
    const first = (await history()).conversation!.id;
    const second = idem(56);
    expect(
      (await openConversation(deps, req('PUT', { petId, conversationId: second }))).status,
    ).toBe(200);
    expect(await history()).toMatchObject({
      conversation: { id: second },
      messages: [],
      pending: false,
      pendingTasks: [],
      // The user's PC still has to answer the message in the other one.
      replyWaiting: true,
    });
    expect((await history()).conversations.map((c) => c.id).sort()).toEqual([first, second].sort());
    expect((await deleteConversation(deps, req('DELETE'), second)).status).toBe(200);
    expect((await deleteConversation(deps, req('DELETE'), second)).status).toBe(404);
    expect((await history()).messages.map((m) => m.content)).toEqual(['Hi']);
  });

  it('names open replies to messages that are too old to be listed', async () => {
    const { deps } = setup();
    for (let i = 0; i < 52; i++) {
      await sendChat(deps, req('POST', { petId, text: `${i}`, locale: 'de' }, idem(100 + i)));
    }
    const hist = ChatHistoryResponseSchema.parse(await (await getChat(deps, req('GET'))).json());
    expect(hist.messages).toHaveLength(50);
    expect(hist.pendingTasks).toHaveLength(52);
  });

  it('rejects other pets, missing keys and key reuse', async () => {
    const { deps } = setup();
    expect(
      (await sendChat(deps, req('POST', { petId: userId, text: 'x', locale: 'de' }, idem(5))))
        .status,
    ).toBe(404);
    expect((await sendChat(deps, req('POST', { petId, text: 'x', locale: 'de' }))).status).toBe(
      400,
    );
    await sendChat(deps, req('POST', { petId, text: 'a', locale: 'de' }, idem(6)));
    expect(
      (await sendChat(deps, req('POST', { petId, text: 'b', locale: 'de' }, idem(6)))).status,
    ).toBe(409);
  });
});

describe('memories API (criterion 10)', () => {
  it('creates, corrects and deletes; rejects secrets and unconsented sensitive data', async () => {
    const { deps, f } = setup();
    const created = await createMemory(
      deps,
      req('POST', { petId, kind: 'relationship', content: 'Arne spielt Schach' }, idem(10)),
    );
    expect(created.status).toBe(201);
    const id = ((await created.json()) as { memory: { id: string } }).memory.id;
    const secret = await createMemory(
      deps,
      req('POST', { petId, kind: 'semantic', content: 'Mein Passwort ist abc123' }, idem(11)),
    );
    expect(((await secret.json()) as { error: { message: string } }).error.message).toBe(
      'memory_secret',
    );
    const sensitive = await createMemory(
      deps,
      req('POST', { petId, kind: 'semantic', content: 'Ich habe Diabetes' }, idem(12)),
    );
    expect(sensitive.status).toBe(400);
    // The clients match this message to explain the missing confirmation.
    expect(((await sensitive.json()) as { error: { message: string } }).error.message).toBe(
      'memory_sensitive_without_consent',
    );
    const consented = await createMemory(
      deps,
      req(
        'POST',
        { petId, kind: 'semantic', content: 'Ich habe Diabetes', allowSensitive: true },
        idem(13),
      ),
    );
    expect(
      ((await consented.json()) as { memory: { sensitivity: string } }).memory.sensitivity,
    ).toBe('sensitive');

    const upd = await updateMemory(
      deps,
      req('PATCH', { content: 'Arne spielt Schach und Go' }),
      id,
    );
    expect(
      ((await upd.json()) as { memory: { content: string; trust: number } }).memory,
    ).toMatchObject({
      content: 'Arne spielt Schach und Go',
      trust: 90,
    });
    expect((await updateMemory(deps, req('PATCH', { content: 'PIN ist 1234' }), id)).status).toBe(
      400,
    );
    expect((await deleteMemory(deps, req('DELETE'), id)).status).toBe(200);
    expect(f.memories.find((m) => m.id === id)).toBeUndefined();
    expect((await deleteMemory(deps, req('DELETE'), id)).status).toBe(404);
  });

  it('short-term memories expire after a day', async () => {
    const { deps } = setup();
    const res = await createMemory(
      deps,
      req('POST', { petId, kind: 'short_term', content: 'Gleich gibt es Pizza' }, idem(14)),
    );
    const m = ((await res.json()) as { memory: { expiresAt: string } }).memory;
    expect(m.expiresAt).toBe('2026-12-20T12:00:00.000Z');
  });
});

describe('BYOK providers (criterion 18)', () => {
  it('encrypts the key, returns only a hint and lists allowed providers', async () => {
    const { deps, f, kek } = setup();
    const list = ProvidersResponseSchema.parse(
      await (await listProviders(deps, req('GET'))).json(),
    );
    expect(list.available.map((p) => p.id).sort()).toEqual([
      'anthropic_api',
      'openai_api',
      'openrouter',
    ]);
    const res = await connectProvider(
      deps,
      req(
        'POST',
        {
          provider: 'openrouter',
          label: 'Mein Key',
          apiKey: 'sk-or-v1-supersecretvalue',
          consents: ['ai_processing', 'third_country_transfer'],
        },
        idem(20),
      ),
    );
    expect(res.status).toBe(201);
    const text = await res.text();
    expect(text).not.toContain('supersecret');
    expect(JSON.parse(text).connection.keyHint).toBe('…alue');
    const stored = f.connections[0]!;
    expect(JSON.stringify(stored.secret)).not.toContain('supersecret');
    expect(
      decryptSecret([kek!], stored.secret, credentialAad(userId, 'openrouter', stored.id)),
    ).toBe('sk-or-v1-supersecretvalue');
  });

  it('refuses missing consents, disallowed providers and a missing KEK', async () => {
    const { deps } = setup();
    const noConsent = await connectProvider(
      deps,
      req(
        'POST',
        { provider: 'openrouter', label: 'x', apiKey: 'sk-12345678', consents: [] },
        idem(21),
      ),
    );
    expect(((await noConsent.json()) as { error: { message: string } }).error.message).toBe(
      'consent_missing',
    );
    const siwc = await connectProvider(
      deps,
      req(
        'POST',
        { provider: 'openai_siwc', label: 'x', apiKey: 'sk-12345678', consents: [] },
        idem(22),
      ),
    );
    expect(((await siwc.json()) as { error: { message: string } }).error.message).toBe(
      'provider_not_allowed',
    );
    const prod = setup({ environment: 'production' });
    const anth = await connectProvider(
      prod.deps,
      req(
        'POST',
        {
          provider: 'anthropic_api',
          label: 'x',
          apiKey: 'sk-ant-12345678',
          consents: ['ai_processing', 'third_country_transfer'],
        },
        idem(23),
      ),
    );
    expect(anth.status).toBe(400);
    const noKek = setup({ kek: false });
    expect(
      (
        await connectProvider(
          noKek.deps,
          req(
            'POST',
            { provider: 'openrouter', label: 'x', apiKey: 'sk-12345678', consents: [] },
            idem(24),
          ),
        )
      ).status,
    ).toBe(503);
  });

  it('allows replies on the PC everywhere but in production (ADR 0034)', async () => {
    const status = async (environment: 'staging' | 'production') =>
      (
        await updateAiSettings(
          setup({ environment }).deps,
          req('PATCH', { providerMode: 'desktop' }),
        )
      ).status;
    expect(await status('staging')).toBe(200);
    expect(await status('production')).toBe(400);
  });

  it('switching to BYOK needs an active, allowed connection', async () => {
    const { deps } = setup();
    expect((await updateAiSettings(deps, req('PATCH', { providerMode: 'byok' }))).status).toBe(400);
    const res = await connectProvider(
      deps,
      req(
        'POST',
        {
          provider: 'openrouter',
          label: 'k',
          apiKey: 'sk-or-12345678',
          consents: ['ai_processing', 'third_country_transfer'],
        },
        idem(25),
      ),
    );
    const id = ((await res.json()) as { connection: { id: string } }).connection.id;
    const ok = await updateAiSettings(
      deps,
      req('PATCH', { providerMode: 'byok', byokConnectionId: id }),
    );
    expect(
      ((await ok.json()) as { settings: { providerMode: string } }).settings.providerMode,
    ).toBe('byok');
  });
});

describe('settings, usage, personality, approvals', () => {
  it('rejects unknown time zones and limits above the ceiling', async () => {
    const { deps } = setup();
    expect((await updateAiSettings(deps, req('PATCH', { timezone: 'Mars/Olympus' }))).status).toBe(
      400,
    );
    expect(
      (await updateAiSettings(deps, req('PATCH', { dailyLimitMicroUsd: 10_000_000 }))).status,
    ).toBe(400);
    expect((await updateAiSettings(deps, req('PATCH', {}))).status).toBe(400);
  });

  it('kill switch cancels pending replies (criterion 21)', async () => {
    const { deps, f } = setup();
    await sendChat(deps, req('POST', { petId, text: 'hi', locale: 'de' }, idem(30)));
    expect(f.openTasks.size).toBe(1);
    await updateAiSettings(
      deps,
      req('PATCH', { killSwitch: { agent: true, autonomous: true, sensors: true, runner: true } }),
    );
    expect(f.openTasks.size).toBe(0);
  });

  it('usage separates managed costs from user-paid runs (criterion 15)', async () => {
    const { deps, f } = setup();
    const run = (auth: string, cost: number, at: string): RunRow => ({
      id: uuid(),
      task_id: null,
      user_id: userId,
      task_type: 'chat.reply',
      provider: 'openrouter',
      model: 'm',
      runtime_mode: 'managed_cloud',
      auth_type: auth,
      input_tokens: 10,
      output_tokens: 5,
      cost_micro_usd: cost,
      tools: [],
      outcome: 'ok',
      error: null,
      started_at: at,
      finished_at: at,
    });
    f.runs.push(
      run('managed_api', 300, '2026-12-19T09:00:00Z'),
      run('managed_api', 200, '2026-12-02T09:00:00Z'),
      run('user_api_key', 0, '2026-12-19T10:00:00Z'),
    );
    const u = UsageSchema.parse(await (await getUsage(deps, req('GET'))).json());
    expect(u).toMatchObject({
      todayMicroUsd: 300,
      monthMicroUsd: 500,
      userPaidRunsThisMonth: 1,
      dailyLimitMicroUsd: 50000,
    });
  });

  it('personality: created on first read, nudged within bounds, reset to baseline', async () => {
    const { deps } = setup();
    const first = PersonalityViewSchema.parse(
      ((await (await getPersonality(deps, req('GET'))).json()) as { personality: unknown })
        .personality,
    );
    expect(first.version).toBe(1);
    const adj = await adjustPersonality(
      deps,
      req('POST', { expectedVersion: 1, changes: [{ trait: 'humour', delta: 10 }] }),
    );
    const after = PersonalityViewSchema.parse(
      ((await adj.json()) as { personality: unknown }).personality,
    );
    expect(after.traits.humour).toBe(first.traits.humour + 10);
    expect(after.history[0]).toMatchObject({ trait: 'humour', delta: 10, source: 'user' });
    expect(
      (
        await adjustPersonality(
          deps,
          req('POST', { expectedVersion: 1, changes: [{ trait: 'humour', delta: 1 }] }),
        )
      ).status,
    ).toBe(409);
    expect(
      (
        await adjustPersonality(
          deps,
          req('POST', { expectedVersion: 2, changes: [{ trait: 'humour', delta: 50 }] }),
        )
      ).status,
    ).toBe(400);
    const reset = await resetPersonality(deps, req('POST', { expectedVersion: 2 }));
    const back = PersonalityViewSchema.parse(
      ((await reset.json()) as { personality: unknown }).personality,
    );
    expect(back.traits).toEqual(first.baseline);
  });

  it('approvals can be decided once (criterion 12)', async () => {
    const { deps, f } = setup();
    f.approvals.push({
      id: 'a0000000-0000-4000-8000-000000000001',
      task_id: uuid(),
      user_id: userId,
      pet_id: petId,
      action: 'memory.save',
      summary: 'Arne mag Tee',
      state: 'pending',
      expires_at: '2026-12-26T12:00:00Z',
      decided_at: null,
      created_at: NOW.toISOString(),
    });
    const overview = AgentOverviewResponseSchema.parse(
      await (await getAgentOverview(deps, req('GET'))).json(),
    );
    expect(overview.approvals[0]?.state).toBe('pending');
    const ok = await decideApproval(
      deps,
      req('POST', { decision: 'approve' }, idem(40)),
      'a0000000-0000-4000-8000-000000000001',
    );
    expect(ok.status).toBe(200);
    const again = await decideApproval(
      deps,
      req('POST', { decision: 'reject' }, idem(41)),
      'a0000000-0000-4000-8000-000000000001',
    );
    expect(again.status).toBe(409);
    expect(
      (await decideApproval(deps, req('POST', { decision: 'approve' }, idem(42)), 'not-a-uuid'))
        .status,
    ).toBe(404);
  });
});
