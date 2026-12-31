import { randomBytes, randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  createAdapter,
  createAnthropicAdapter,
  createOpenAiCompatibleAdapter,
  createStubAdapter,
  createWorker,
  credentialAad,
  decryptSecret,
  encryptSecret,
  keyHint,
  kekFromEnv,
  LeaseLostError,
  processTask,
  ProviderError,
  type AgentDb,
  type CompleteArgs,
  type FetchLike,
  type ProviderAdapter,
  type RunRecord,
  type RunDeps,
  type RunnerRequest,
  type TaskContext,
  type TaskRow,
} from './index';

const USER = '11111111-1111-4111-8111-111111111111';
const PET = '22222222-2222-4222-8222-222222222222';
const MSG = '33333333-3333-4333-8333-333333333333';
const NOW = new Date('2026-12-19T12:00:00.000Z');

describe('envelope encryption (ADR 0008, criterion 18)', () => {
  const kek = { id: 'k1', key: randomBytes(32) };
  const aad = credentialAad(USER, 'openrouter', 'c1');

  it('round-trips and never stores the plaintext', () => {
    const enc = encryptSecret(kek, 'sk-or-v1-secret-value', aad);
    expect(JSON.stringify(enc)).not.toContain('secret-value');
    expect(decryptSecret([kek], enc, aad)).toBe('sk-or-v1-secret-value');
  });

  it('fails for another owner, a tampered ciphertext or an unknown key', () => {
    const enc = encryptSecret(kek, 'sk-test-123456789', aad);
    expect(() => decryptSecret([kek], enc, credentialAad('other', 'openrouter', 'c1'))).toThrow();
    const flipped = Buffer.from(enc.ciphertext, 'base64url');
    flipped[flipped.length - 1]! ^= 1;
    expect(() =>
      decryptSecret([kek], { ...enc, ciphertext: flipped.toString('base64url') }, aad),
    ).toThrow();
    expect(() => decryptSecret([{ id: 'k2', key: randomBytes(32) }], enc, aad)).toThrow(
      /unknown key id/,
    );
  });

  it('supports rotation: old ciphertexts decrypt with the old KEK in the list', () => {
    const old = encryptSecret(kek, 'sk-old-123456789', aad);
    const next = { id: 'k2', key: randomBytes(32) };
    expect(decryptSecret([next, kek], old, aad)).toBe('sk-old-123456789');
  });

  it('parses the KEK from env and rejects wrong sizes', () => {
    expect(kekFromEnv(undefined, undefined)).toBeNull();
    expect(kekFromEnv(randomBytes(32).toString('base64'), 'k7')?.id).toBe('k7');
    expect(() => kekFromEnv(randomBytes(16).toString('base64'), 'k1')).toThrow();
    expect(keyHint('sk-or-v1-abcdwxyz')).toBe('…wxyz');
  });
});

describe('provider adapters', () => {
  const signal = new AbortController().signal;
  const messages = [
    { role: 'system' as const, content: 'sys' },
    { role: 'user' as const, content: 'hi' },
  ];

  it('OpenAI-compatible: sends bearer key and reads usage and cost', async () => {
    const fetchImpl = vi.fn<FetchLike>(async () =>
      Response.json({
        choices: [{ message: { content: 'Hallo!' } }],
        usage: { prompt_tokens: 12, completion_tokens: 3, cost: 0.00042 },
      }),
    );
    const a = createOpenAiCompatibleAdapter({
      id: 'openrouter',
      baseUrl: 'https://openrouter.ai/api/v1/',
      apiKey: 'sk-test',
      model: 'm',
      pricing: null,
      fetchImpl,
    });
    const out = await a.generate({ messages, maxOutputTokens: 50, signal });
    expect(out).toEqual({
      text: 'Hallo!',
      toolCalls: [],
      inputTokens: 12,
      outputTokens: 3,
      reportedCostUsd: 0.00042,
    });
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe('https://openrouter.ai/api/v1/chat/completions');
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer sk-test');
  });

  it('rejects malformed provider responses as provider errors', async () => {
    const mk = (body: unknown) =>
      createOpenAiCompatibleAdapter({
        id: 'openrouter',
        baseUrl: 'https://x',
        apiKey: 'k',
        model: 'm',
        pricing: null,
        fetchImpl: async () => Response.json(body),
      });
    for (const body of [
      {},
      { choices: [] },
      { choices: [{ message: { content: 'x' } }], usage: { prompt_tokens: 'many' } },
      { choices: [{ message: { content: 'x' } }], usage: { cost: -1 } },
    ]) {
      await expect(mk(body).generate({ messages, maxOutputTokens: 5, signal })).rejects.toThrow(
        'invalid response',
      );
    }
    const anthropic = createAnthropicAdapter({
      apiKey: 'k',
      model: 'claude-haiku-5-5',
      pricing: null,
      fetchImpl: async () => Response.json({ content: [{ type: 'text', text: 'Hi' }] }),
    });
    await expect(anthropic.generate({ messages, maxOutputTokens: 5, signal })).rejects.toThrow(
      'invalid response',
    );
  });

  it('Anthropic: system prompt separate, turns alternate', async () => {
    const fetchImpl = vi.fn<FetchLike>(async () =>
      Response.json({
        content: [{ type: 'text', text: 'Hi' }],
        usage: { input_tokens: 9, output_tokens: 1 },
      }),
    );
    const a = createAnthropicAdapter({
      apiKey: 'k',
      model: 'claude-haiku-5-5',
      pricing: null,
      fetchImpl,
    });
    const out = await a.generate({
      messages: [
        ...messages,
        { role: 'system', content: 'more' },
        { role: 'user', content: 'again' },
      ],
      maxOutputTokens: 50,
      signal,
    });
    expect(out.text).toBe('Hi');
    const body = JSON.parse(fetchImpl.mock.calls[0]![1].body as string);
    expect(body.system).toBe('sys\n\nmore');
    expect(body.messages).toEqual([{ role: 'user', content: 'hi\n\nagain' }]);
    expect((fetchImpl.mock.calls[0]![1].headers as Record<string, string>)['x-api-key']).toBe('k');
  });

  it('classifies errors: 429/5xx/network retry, 401/400 do not', async () => {
    const mk = (f: FetchLike) =>
      createOpenAiCompatibleAdapter({
        id: 'openai_api',
        baseUrl: 'https://x',
        apiKey: 'k',
        model: 'm',
        pricing: null,
        fetchImpl: f,
      });
    const fails = async (f: FetchLike): Promise<ProviderError> => {
      try {
        await mk(f).generate({ messages, maxOutputTokens: 5, signal });
      } catch (e) {
        return e as ProviderError;
      }
      throw new Error('expected a failure');
    };
    expect((await fails(async () => new Response('', { status: 429 }))).retryable).toBe(true);
    expect((await fails(async () => new Response('', { status: 503 }))).retryable).toBe(true);
    expect((await fails(async () => new Response('', { status: 401 }))).retryable).toBe(false);
    const net = await fails(async () => {
      throw new TypeError('fetch failed sk-secret');
    });
    expect(net.retryable).toBe(true);
    expect(net.message).not.toContain('sk-secret');
  });

  it('uses default prices only for the default model', () => {
    expect(createAdapter({ provider: 'openrouter', apiKey: 'k' }).pricing).not.toBeNull();
    expect(
      createAdapter({ provider: 'openrouter', apiKey: 'k', model: 'big/expensive' }).pricing,
    ).toBeNull();
  });

  it('refuses providers that only run in a personal runner', () => {
    expect(() => createAdapter({ provider: 'ollama', apiKey: null })).toThrow(ProviderError);
    expect(() => createAdapter({ provider: 'claude_subscription', apiKey: 'x' })).toThrow(
      ProviderError,
    );
    expect(createAdapter({ provider: 'stub', apiKey: null }).id).toBe('stub');
  });

  it('local inference works inside a runner (allowLocal) with a model', () => {
    const a = createAdapter({
      provider: 'ollama',
      apiKey: null,
      model: 'llama3',
      allowLocal: true,
    });
    expect(a.id).toBe('ollama');
    expect(a.pricing).toBeNull();
    expect(() =>
      createAdapter({ provider: 'openai_compatible', apiKey: null, model: 'm', allowLocal: true }),
    ).toThrow(ProviderError);
  });
});

// ------------------------------------------------------------------ task processing with a fake DB

function task(
  type: TaskRow['type'],
  payload: Record<string, unknown> = { messageId: MSG, locale: 'de' },
): TaskRow {
  return {
    id: randomUUID(),
    user_id: USER,
    pet_id: PET,
    type,
    state: 'running',
    payload,
    attempt: 0,
    max_attempts: 3,
  };
}

function context(t: TaskRow, over: Partial<TaskContext> = {}): TaskContext {
  return {
    task: t,
    settings: {
      proactive_enabled: true,
      proactive_max_per_day: 2,
      quiet_start: '21:00',
      quiet_end: '08:00',
      timezone: 'Europe/Berlin',
      provider_mode: 'managed',
      byok_connection_id: null,
      daily_limit_micro_usd: 50_000,
      monthly_limit_micro_usd: 1_000_000,
      kill_agent: false,
      kill_autonomous: false,
      ai_consents: ['ai_processing', 'third_country_transfer'],
    },
    pet: { id: PET, name: 'Pip', species_id: 'sprout', stage: 'baby', state: null },
    personality: null,
    personality_changes: [],
    history: [
      {
        id: MSG,
        role: 'user',
        kind: 'chat',
        content: 'Ich mag Tee',
        created_at: NOW.toISOString(),
      },
    ],
    memories: [],
    usage: { today: 0, month: 0 },
    credential: null,
    disabled_providers: [],
    proactive_sent: [],
    last_user_message_at: null,
    now: NOW.toISOString(),
    ...over,
  };
}

function fakeDb(ctx: TaskContext, runtimeAvailable = true) {
  const handedOff: RunnerRequest[] = [];
  const completed: CompleteArgs[] = [];
  const failed: { error: string; retryable: boolean }[] = [];
  const db: AgentDb = {
    claim: async () => [],
    renew: async () => true,
    context: async () => ctx,
    complete: async (_id, _w, args) => {
      completed.push(args);
    },
    fail: async (_id, _w, error, retryable) => {
      failed.push({ error, retryable });
    },
    ensurePersonality: async (_u, _p, traits) => ({ traits, baseline: traits, version: 1 }),
    recordLostRun: async () => {},
    proactiveCandidates: async () => [],
    enqueue: async () => null,
    purgeExpiredMemories: async () => 0,
    handoff: async (_id, _w, request) => {
      handedOff.push(request);
      return runtimeAvailable;
    },
    expireRunnerTasks: async () => 0,
    skillContext: async () => ({ skills: [], integrations: [], reminders: [] }),
    toolReminder: async () => ({}),
    requestToolApproval: async () => randomUUID(),
    toolAudit: async () => {},
    deliverDueReminders: async () => 0,
    fireDueSchedules: async () => 0,
    integrationCredential: async () => null,
    integrationTouch: async () => {},
  };
  return { db, completed, failed, handedOff };
}

function deps(db: AgentDb, over: Partial<RunDeps> = {}): RunDeps {
  return {
    db,
    workerId: 'w1',
    environment: 'test',
    managed: { provider: 'stub', apiKey: null },
    keks: [],
    now: () => NOW,
    randomUuid: randomUUID,
    ...over,
  };
}

function scripted(
  text: string,
  pricing = { inputPerMTok: 0.15, outputPerMTok: 0.6 },
): ProviderAdapter {
  return {
    id: 'openrouter',
    model: 'test/model',
    pricing,
    capabilities: {
      streaming: false,
      toolCalling: false,
      structuredOutput: false,
      contextTokens: 8000,
      vision: false,
    },
    generate: async () => ({ text, inputTokens: 1000, outputTokens: 100, reportedCostUsd: null }),
  };
}

describe('processTask', () => {
  it('answers a chat with the stub, records the run and costs nothing', async () => {
    const t = task('chat.reply');
    const { db, completed } = fakeDb(context(t));
    expect(await processTask(t, deps(db))).toBe('completed');
    expect(completed[0]!.reply?.kind).toBe('chat');
    expect(completed[0]!.reply?.content).toContain('Ich mag Tee');
    expect(completed[0]!.run).toMatchObject({ provider: 'stub', outcome: 'ok', cost_micro_usd: 0 });
  });

  it('runner mode: builds the prompt and hands it to the personal runner (phase 5b)', async () => {
    const t = task('chat.reply');
    const ctx = context(t);
    ctx.settings.provider_mode = 'runner';
    const factory = vi.fn();
    const { db, completed, handedOff } = fakeDb(ctx);
    expect(await processTask(t, deps(db, { adapterFactory: factory }))).toBe('handed_off');
    expect(factory).not.toHaveBeenCalled();
    expect(completed).toEqual([]);
    expect(handedOff[0]!.petName).toBe('Pip');
    expect(handedOff[0]!.messages.at(-1)).toEqual({ role: 'user', content: 'Ich mag Tee' });
    expect(handedOff[0]!.messages[0]!.role).toBe('system');
  });

  it('desktop mode: nothing goes to the managed provider (ADR 0033)', async () => {
    const factory = vi.fn();
    const chat = context(task('chat.reply'));
    const checkin = context(task('proactive.checkin'));
    chat.settings.provider_mode = checkin.settings.provider_mode = 'desktop';
    expect(await processTask(chat.task, deps(fakeDb(chat).db, { adapterFactory: factory }))).toBe(
      'retry',
    );
    const { db, completed } = fakeDb(checkin);
    await processTask(checkin.task, deps(db, { adapterFactory: factory }));
    expect(completed[0]!.reply).toBeNull();
    expect(factory).not.toHaveBeenCalled();
  });

  it('runner mode without a paired runner tells the user', async () => {
    const t = task('chat.reply');
    const ctx = context(t);
    ctx.settings.provider_mode = 'runner';
    const { db, completed } = fakeDb(ctx, false);
    expect(await processTask(t, deps(db))).toBe('completed');
    expect(completed[0]!.reply?.kind).toBe('notice');
    expect(completed[0]!.result).toEqual({ blocked: 'no_runtime' });
  });

  it('turns remember tags into approval proposals, never direct memories', async () => {
    const t = task('chat.reply');
    const { db, completed } = fakeDb(context(t));
    await processTask(
      t,
      deps(db, {
        managed: { provider: 'openrouter', apiKey: 'k' },
        adapterFactory: () =>
          scripted('Lecker! [[remember: Arne mag Tee]] [[remember: Passwort ist geheim123]]'),
      }),
    );
    expect(completed[0]!.reply?.content).toBe('Lecker!');
    expect(completed[0]!.memories).toEqual([]);
    expect(completed[0]!.proposals).toEqual([{ kind: 'semantic', content: 'Arne mag Tee' }]);
    expect(completed[0]!.run?.cost_micro_usd).toBe(210);
  });

  it('enforces the daily limit before calling the model', async () => {
    const t = task('chat.reply');
    const generate = vi.fn();
    const { db, completed } = fakeDb(context(t, { usage: { today: 49_990, month: 49_990 } }));
    await processTask(
      t,
      deps(db, {
        managed: { provider: 'openrouter', apiKey: 'k' },
        adapterFactory: () => ({ ...scripted('x'), generate }),
      }),
    );
    expect(generate).not.toHaveBeenCalled();
    expect(completed[0]!.reply?.kind).toBe('notice');
    expect(completed[0]!.run).toMatchObject({ outcome: 'blocked', error: 'daily_limit' });
  });

  it('blocks providers the environment does not allow (default deny)', async () => {
    const t = task('chat.reply');
    const { db, completed } = fakeDb(context(t));
    await processTask(
      t,
      deps(db, { environment: 'production', managed: { provider: 'stub', apiKey: null } }),
    );
    expect(completed[0]!.run).toMatchObject({
      outcome: 'blocked',
      error: 'not_enabled_in_environment',
    });
  });

  it('asks for consent when managed AI consents are missing', async () => {
    const t = task('chat.reply');
    const ctx = context(t);
    ctx.settings.ai_consents = [];
    const { db, completed } = fakeDb(ctx);
    await processTask(
      t,
      deps(db, {
        managed: { provider: 'openrouter', apiKey: 'k' },
        adapterFactory: () => scripted('x'),
      }),
    );
    expect(completed[0]!.run?.error).toBe('consent_missing');
    expect(completed[0]!.reply?.content).toContain('Zustimmung');
  });

  it('replaces a human claim by the disclosure', async () => {
    const t = task('chat.reply');
    const { db, completed } = fakeDb(context(t));
    await processTask(
      t,
      deps(db, {
        managed: { provider: 'openrouter', apiKey: 'k' },
        adapterFactory: () => scripted('Ich bin ein Mensch.'),
      }),
    );
    expect(completed[0]!.reply?.content).toContain('KI');
    expect(completed[0]!.result).toEqual({ filtered: true, toolCalls: 0 });
  });

  it('decrypts a BYOK key, does not charge the user budget', async () => {
    const kek = { id: 'k1', key: randomBytes(32) };
    const enc = encryptSecret(
      kek,
      'sk-user-key-123456',
      credentialAad(USER, 'openrouter', 'conn1'),
    );
    const t = task('chat.reply');
    const ctx = context(t, {
      usage: { today: 999_999, month: 999_999 },
      credential: {
        connection_id: 'conn1',
        provider: 'openrouter',
        auth_type: 'user_api_key',
        consents: ['ai_processing', 'third_country_transfer'],
        key_id: enc.keyId,
        wrapped_key: enc.wrappedKey,
        nonce: enc.nonce,
        ciphertext: enc.ciphertext,
      },
    });
    ctx.settings.provider_mode = 'byok';
    const { db, completed } = fakeDb(ctx);
    const factory = vi.fn(() => scripted('Hi'));
    await processTask(t, deps(db, { keks: [kek], adapterFactory: factory }));
    expect(factory).toHaveBeenCalledWith(
      expect.objectContaining({ provider: 'openrouter', apiKey: 'sk-user-key-123456' }),
    );
    expect(completed[0]!.run).toMatchObject({
      auth_type: 'user_api_key',
      cost_micro_usd: 0,
      outcome: 'ok',
      connection_id: 'conn1',
    });
    // Withdrawing consent in the AI settings stops BYOK runs too.
    ctx.settings.ai_consents = [];
    const again = fakeDb(ctx);
    factory.mockClear();
    await processTask(t, deps(again.db, { keks: [kek], adapterFactory: factory }));
    expect(factory).not.toHaveBeenCalled();
    expect(again.completed[0]?.run?.outcome).not.toBe('ok');
  });

  it('retries transient provider errors, then tells the user', async () => {
    const t = task('chat.reply');
    const failing = {
      ...scripted('x'),
      generate: async () => Promise.reject(new ProviderError('http 503', true, 503)),
    };
    const a = fakeDb(context(t));
    expect(
      await processTask(
        t,
        deps(a.db, {
          managed: { provider: 'openrouter', apiKey: 'k' },
          adapterFactory: () => failing,
        }),
      ),
    ).toBe('retry');
    expect(a.failed).toEqual([{ error: 'http 503', retryable: true }]);
    const lastTry = { ...t, attempt: 2 };
    const b = fakeDb(context(lastTry));
    expect(
      await processTask(
        lastTry,
        deps(b.db, {
          managed: { provider: 'openrouter', apiKey: 'k' },
          adapterFactory: () => failing,
        }),
      ),
    ).toBe('failed');
    expect(b.completed[0]!.reply?.kind).toBe('notice');
  });

  it('proactive check-ins re-check quiet hours when they run', async () => {
    const t = task('proactive.checkin', {});
    const { db, completed } = fakeDb(context(t));
    await processTask(t, deps(db, { now: () => new Date('2026-12-19T22:30:00Z') }));
    expect(completed[0]).toMatchObject({ result: { skipped: 'quiet_hours' }, reply: null });
    const ok = fakeDb(context(t));
    await processTask(t, deps(ok.db));
    expect(ok.completed[0]!.reply?.kind).toBe('proactive');
  });

  it('applies the plan when billing is enforced (phase 9)', async () => {
    const free = { enforce: true, entitlements: [] };
    // Proactive check-ins need a paid plan.
    const p = task('proactive.checkin', {});
    const a = fakeDb(context(p));
    a.db.billingState = async () => free;
    await processTask(p, deps(a.db));
    expect(a.completed[0]).toMatchObject({ result: { skipped: 'plan' }, reply: null });
    // Managed chat on the free plan is capped at its daily budget.
    const t = task('chat.reply');
    const b = fakeDb(context(t, { usage: { today: 19_999, month: 0 } }));
    b.db.billingState = async () => free;
    await processTask(
      t,
      deps(b.db, {
        managed: { provider: 'openrouter', apiKey: 'k' },
        adapterFactory: () => scripted('Hi'),
      }),
    );
    expect(b.completed[0]!.run).toMatchObject({ outcome: 'blocked', error: 'daily_limit' });
    // With billing off the same usage is fine.
    const c = fakeDb(context(t, { usage: { today: 19_999, month: 0 } }));
    c.db.billingState = async () => ({ enforce: false, entitlements: [] });
    await processTask(
      t,
      deps(c.db, {
        managed: { provider: 'openrouter', apiKey: 'k' },
        adapterFactory: () => scripted('Hi'),
      }),
    );
    expect(c.completed[0]!.run).toMatchObject({ outcome: 'ok' });
  });

  it('memory.save re-runs the rule check and stores only clean memories', async () => {
    const good = task('memory.save', { kind: 'semantic', content: 'Arne mag Tee' });
    const a = fakeDb(context(good));
    await processTask(good, deps(a.db));
    expect(a.completed[0]!.memories).toHaveLength(1);
    expect(a.completed[0]!.memories[0]).toMatchObject({
      source: 'model',
      sensitivity: 'normal',
      expires_at: null,
    });
    const bad = task('memory.save', { kind: 'semantic', content: 'Die PIN ist 1234' });
    const b = fakeDb(context(bad));
    await processTask(bad, deps(b.db));
    expect(b.completed[0]).toMatchObject({ memories: [], result: { skipped: 'secret' } });
  });

  it('uses the profile locale when the task carries none (scheduled check-ins)', async () => {
    const t = task('chat.reply', { messageId: MSG });
    const { db, completed } = fakeDb(
      context(t, { locale: 'en', usage: { today: 49_990, month: 49_990 } }),
    );
    await processTask(t, deps(db, { managed: { provider: 'openrouter', apiKey: 'k' } }));
    expect(completed[0]!.reply?.content).toMatch(/^My AI allowance/);
  });

  it('admits a model call only within an upper bound of the prompt size', async () => {
    // 2,000 emoji: about 500 tokens by the rough estimate, but up to 8,000 bytes.
    const t = task('chat.reply');
    const ctx = context(t);
    ctx.history[0]!.content = '🐣'.repeat(2000);
    const generate = vi.fn();
    // 1 USD per million tokens = 1 micro-USD per token; 5,000 micro-USD remain today.
    // The rough estimate (~1,000 tokens) would pass, the bound (> 8,000) does not.
    const { db, completed } = fakeDb({ ...ctx, usage: { today: 45_000, month: 45_000 } });
    await processTask(
      t,
      deps(db, {
        managed: { provider: 'openrouter', apiKey: 'k' },
        adapterFactory: () => ({
          ...scripted('x', { inputPerMTok: 1, outputPerMTok: 1 }),
          generate,
        }),
      }),
    );
    expect(generate).not.toHaveBeenCalled();
    expect(completed[0]!.run).toMatchObject({ outcome: 'blocked', error: 'daily_limit' });
  });

  it('records the spend of a call whose task was cancelled while it ran', async () => {
    const t = task('chat.reply');
    const { db } = fakeDb(context(t));
    const lost: { cost_micro_usd: number }[] = [];
    db.complete = async () => {
      throw new LeaseLostError();
    };
    db.recordLostRun = async (_id, _w, run) => {
      lost.push(run);
    };
    const outcome = await processTask(
      t,
      deps(db, {
        managed: { provider: 'openrouter', apiKey: 'k' },
        adapterFactory: () => scripted('Hallo'),
      }),
    );
    expect(outcome).toBe('lease_lost');
    expect(lost).toHaveLength(1);
    expect(lost[0]!.cost_micro_usd).toBe(210);
  });

  it('keeps the usage of a paid call when saving the reply fails', async () => {
    const t = task('chat.reply');
    const { db, failed } = fakeDb(context(t));
    const runs: (RunRecord | null)[] = [];
    db.complete = async () => {
      throw new Error('connection reset');
    };
    db.fail = async (_id, _w, error, retryable, run) => {
      failed.push({ error, retryable });
      runs.push(run);
    };
    const outcome = await processTask(
      t,
      deps(db, {
        managed: { provider: 'openrouter', apiKey: 'k' },
        adapterFactory: () => scripted('Hallo'),
      }),
    );
    expect(outcome).toBe('retry');
    expect(failed).toEqual([{ error: 'saving the reply failed', retryable: true }]);
    expect(runs[0]?.cost_micro_usd).toBe(210);
  });

  it('the stub adapter is deterministic', async () => {
    const s = createStubAdapter();
    const r = await s.generate({
      messages: [{ role: 'user', content: 'x' }],
      maxOutputTokens: 10,
      signal: new AbortController().signal,
    });
    expect(r.text).toContain('x');
  });
});

describe('proactive scheduling', () => {
  it('walks every page of opted-in users, skipping eggs', async () => {
    const users = Array.from({ length: 450 }, (_, i) => ({
      user_id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
      pet_id: i % 10 === 0 ? null : PET,
    }));
    const seen: (string | null)[] = [];
    const enqueued: string[] = [];
    const { db } = fakeDb(context(task('chat.reply')));
    db.proactiveCandidates = async (limit, after) => {
      seen.push(after ?? null);
      const from = after ? users.findIndex((u) => u.user_id === after) + 1 : 0;
      return users.slice(from, from + limit).map((u) => ({
        ...u,
        settings: context(task('chat.reply')).settings,
        sent: [],
        last_user_message_at: null,
      }));
    };
    db.enqueue = async (userId) => {
      enqueued.push(userId);
      return randomUUID();
    };
    const w = createWorker(deps(db));
    expect(await w.scheduleProactive()).toBe(405);
    expect(seen).toEqual([null, users[199]!.user_id, users[399]!.user_id]);
    expect(new Set(enqueued).size).toBe(405);
  });
});

describe('worker retention', () => {
  it('sweeps memories and social data', async () => {
    const { db } = fakeDb(context(task('chat.reply')));
    const purgeSocial = vi.fn(async () => ({ visits: 0 }));
    const purgeMemories = vi.spyOn(db, 'purgeExpiredMemories');
    db.purgeSocial = purgeSocial;
    await createWorker(deps(db)).purge();
    expect(purgeMemories).toHaveBeenCalledOnce();
    expect(purgeSocial).toHaveBeenCalledOnce();
  });
});
