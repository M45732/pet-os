import { createHash } from 'node:crypto';
import {
  createRunnerClient,
  generateEd25519KeyPair,
  pairRunner as pairClient,
  privateKeyObject,
  RunnerHttpError,
  verifyEnvelope,
  type RunnerFetch,
  type RunnerRequest,
} from '@pet-agent/agent';
import {
  PAIRING_CODE_ALPHABET,
  RUNNER_HEADERS,
  RunnerTaskPayloadSchema,
  RuntimesResponseSchema,
  type RunnerTaskEnvelope,
} from '@pet-agent/protocol';
import { describe, expect, it } from 'vitest';
import type { UserDb } from './handlers';
import {
  createPairingCode,
  listRuntimes,
  pairRunner,
  revokeRuntime,
  runnerClaim,
  runnerFail,
  runnerHeartbeat,
  runnerResult,
  type ClaimedRunnerTask,
  type RunnerAdminDb,
  type RunnerCompletion,
  type RunnerHandlerDeps,
  type RuntimeRow,
} from './runner-handlers';

const userId = '0b0e7c3e-5d1f-4a43-9a6c-1f3a3f3b2a11';
const petId = '7b0c1f7e-2a4c-4f7e-9b1a-3f2d1c0b9a88';
const taskId = '5a000000-0000-4000-8000-000000000001';
const T0 = Date.parse('2026-12-19T12:00:00.000Z');
const SERVER = 'http://localhost';
const ALL_CONSENTS = [
  'ai_processing',
  'third_country_transfer',
  'model_licence_responsibility',
  'background_execution',
];

const request = (over: Partial<RunnerRequest> = {}): RunnerRequest => ({
  locale: 'de',
  petName: 'Pip',
  maxOutputTokens: 200,
  messages: [
    { role: 'system', content: 'You are Pip.' },
    { role: 'user', content: 'Hallo!' },
  ],
  ...over,
});

interface FakeTask {
  id: string;
  type: 'chat.reply' | 'proactive.checkin';
  status: 'pending' | 'running' | 'done';
  owner: string | null;
  nonce: string | null;
  attempt: number;
  request: RunnerRequest;
}

/** In-memory stand-in for the phase 5b SQL functions (the SQL tests cover the real ones). */
function fakeDb(opts: { consents?: string[]; proactiveEnabled?: boolean } = {}) {
  let now = T0;
  let nonces = 0;
  const codes = new Map<string, { used: boolean; expiresAt: string }>();
  const runtimes = new Map<string, RuntimeRow & { user_id: string; last_seq: number }>();
  const tasks: FakeTask[] = [];
  const completions: { taskId: string; worker: string; c: RunnerCompletion }[] = [];
  const failures: { taskId: string; error: string }[] = [];
  const consents = opts.consents ?? ALL_CONSENTS;

  const touch = (id: string, seq: number) => {
    const r = runtimes.get(id);
    if (!r || r.status !== 'active') return 'unauthorised' as const;
    if (seq <= r.last_seq) return 'replayed' as const;
    r.last_seq = seq;
    r.last_seen_at = new Date(now).toISOString();
    return null;
  };

  const db: RunnerAdminDb = {
    async createPairingCode(_user, hash, expiresAt) {
      codes.set(hash, { used: false, expiresAt });
      return { ok: true };
    },
    async pair(a) {
      const code = codes.get(a.codeHash);
      if (!code || code.used || Date.parse(code.expiresAt) < now) {
        return { ok: false, reason: 'invalid_code' };
      }
      if ([...runtimes.values()].some((r) => r.public_key === a.publicKey)) {
        return { ok: false, reason: 'key_in_use' };
      }
      code.used = true;
      runtimes.set(a.runtimeId, {
        id: a.runtimeId,
        user_id: userId,
        name: a.name,
        runtime_mode: a.runtimeMode,
        public_key: a.publicKey,
        status: 'active',
        client_version: a.clientVersion,
        providers: [],
        last_seen_at: null,
        created_at: new Date(now).toISOString(),
        last_seq: 0,
      });
      return { ok: true };
    },
    async lookup(id) {
      const r = runtimes.get(id);
      return r
        ? {
            id: r.id,
            user_id: r.user_id,
            public_key: r.public_key,
            status: r.status,
            runtime_mode: r.runtime_mode,
          }
        : null;
    },
    async heartbeat(id, seq, beat) {
      const bad = touch(id, seq);
      if (bad) return { ok: false, reason: bad };
      runtimes.get(id)!.providers = beat.providers;
      const renewed = tasks
        .filter((t) => t.owner === `runtime:${id}` && beat.activeTaskIds.includes(t.id))
        .map((t) => t.id);
      return { ok: true, killed: false, renewed };
    },
    async claim(id, seq) {
      const bad = touch(id, seq);
      if (bad) return { ok: false, reason: bad };
      const t = tasks.find((x) => x.status === 'pending');
      if (!t) return { ok: true, killed: false, task: null };
      t.status = 'running';
      t.owner = `runtime:${id}`;
      t.nonce = `6c000000-0000-4000-8000-${String(++nonces).padStart(12, '0')}`;
      const task: ClaimedRunnerTask = {
        id: t.id,
        user_id: userId,
        pet_id: petId,
        type: t.type,
        nonce: t.nonce,
        lease_expires_at: new Date(now + 90_000).toISOString(),
        request: t.request,
        runtime_mode: runtimes.get(id)!.runtime_mode,
        consents,
        disabled_providers: [],
        proactive: {
          enabled: opts.proactiveEnabled ?? true,
          blocked: false,
          quiet_start: '21:00',
          quiet_end: '08:00',
          timezone: 'Europe/Berlin',
        },
        providers: runtimes.get(id)!.providers as string[],
        peers: [...runtimes.values()]
          .filter(
            (r) =>
              r.id !== id &&
              r.status === 'active' &&
              r.last_seen_at !== null &&
              now - Date.parse(r.last_seen_at) < 90_000,
          )
          .map((r) => ({ runtime_mode: r.runtime_mode, providers: r.providers as string[] })),
      };
      return { ok: true, killed: false, task };
    },
    async release(id, tid) {
      const t = tasks.find((x) => x.id === tid);
      if (!t || t.status !== 'running' || t.owner !== `runtime:${id}`) return false;
      Object.assign(t, { status: 'pending', owner: null, nonce: null });
      return true;
    },
    async task(id, seq, tid, nonce) {
      const bad = touch(id, seq);
      if (bad) return { ok: false, reason: bad };
      const t = tasks.find((x) => x.id === tid);
      if (!t) return { ok: false, reason: 'not_found' };
      if (t.status !== 'running' || t.owner !== `runtime:${id}` || t.nonce !== nonce) {
        return { ok: false, reason: 'lease_lost' };
      }
      return {
        ok: true,
        task: {
          id: t.id,
          user_id: userId,
          type: t.type,
          attempt: t.attempt,
          max_attempts: 3,
          request: t.request,
          runtime_mode: runtimes.get(id)!.runtime_mode,
          consents,
          disabled_providers: [],
        },
      };
    },
    async complete(tid, worker, c) {
      const t = tasks.find((x) => x.id === tid);
      if (!t || t.owner !== worker) return false;
      t.status = 'done';
      t.nonce = null;
      completions.push({ taskId: tid, worker, c });
      return true;
    },
    async fail(tid, worker, error) {
      const t = tasks.find((x) => x.id === tid);
      if (!t || t.owner !== worker) return false;
      t.status = 'pending';
      t.owner = null;
      t.nonce = null;
      t.attempt += 1;
      failures.push({ taskId: tid, error });
      return true;
    },
    async revoke(user, id) {
      const r = runtimes.get(id);
      if (!r || r.user_id !== user) return 'not_found';
      r.status = 'revoked';
      for (const t of tasks) {
        if (t.owner === `runtime:${id}` && t.status === 'running') {
          Object.assign(t, { status: 'pending', owner: null, nonce: null });
        }
      }
      return 'ok';
    },
  };

  return {
    db,
    runtimes,
    tasks,
    completions,
    failures,
    addTask(type: FakeTask['type'] = 'chat.reply', req: RunnerRequest = request()) {
      tasks.push({
        id: taskId,
        type,
        status: 'pending',
        owner: null,
        nonce: null,
        attempt: 0,
        request: req,
      });
    },
    advance(ms: number) {
      now += ms;
    },
    now: () => now,
  };
}

function setup(opts: { consents?: string[]; signed?: boolean; proactiveEnabled?: boolean } = {}) {
  const f = fakeDb(opts);
  const serverKeys = generateEd25519KeyPair();
  const serverKey = privateKeyObject(serverKeys.privateKey);
  let ids = 0;
  const deps: RunnerHandlerDeps = {
    auth: async () => ({
      status: 'ok',
      user: { id: userId, email: null, createdAt: null },
      db: {
        listRuntimes: async () => [...f.runtimes.values()],
      } as unknown as UserDb,
    }),
    admin: () => null,
    runner: () => f.db,
    runnerSigningKey: () => (opts.signed === false ? null : serverKey),
    environment: 'development',
    clock: { now: () => new Date(f.now()) },
    allow: () => true,
    sha256: async (s) => createHash('sha256').update(s).digest('hex'),
    randomUuid: () => `4e000000-0000-4000-8000-${String(++ids).padStart(12, '0')}`,
    randomBytes: (n) => Uint8Array.from({ length: n }, (_, i) => i * 37),
  };
  const sent: { url: string; init: RequestInit }[] = [];
  /** Routes client requests to the handlers, like the Next.js route files do. */
  const route: RunnerFetch = async (url, init) => {
    sent.push({ url, init });
    const req = new Request(url, init);
    const path = new URL(url).pathname;
    const task = /^\/api\/v1\/runner\/tasks\/([^/]+)\/(result|fail)$/.exec(path);
    if (path === '/api/v1/runner/pair') return pairRunner(deps, req);
    if (path === '/api/v1/runner/heartbeat') return runnerHeartbeat(deps, req);
    if (path === '/api/v1/runner/claim') return runnerClaim(deps, req);
    if (task?.[2] === 'result') return runnerResult(deps, req, { id: task[1]! });
    if (task?.[2] === 'fail') return runnerFail(deps, req, { id: task[1]! });
    return new Response('not found', { status: 404 });
  };
  const user = (method = 'POST') => new Request(`${SERVER}/api/v1/runtimes`, { method });

  async function paired(runtimeMode: 'personal_local' | 'personal_remote' = 'personal_local') {
    const codeRes = await createPairingCode(deps, user());
    const { code } = (await codeRes.json()) as { code: string };
    const keys = generateEd25519KeyPair();
    const pairing = await pairClient(
      SERVER,
      {
        code,
        publicKey: keys.publicKey,
        name: 'Home PC',
        runtimeMode,
        clientVersion: '0.1.0',
      },
      route,
    );
    const client = createRunnerClient({
      serverUrl: SERVER,
      runtimeId: pairing.runtimeId,
      privateKey: privateKeyObject(keys.privateKey),
      fetchImpl: route,
      now: f.now,
    });
    return { pairing, client, keys, serverPublicKey: serverKeys.publicKey };
  }

  return { f, deps, route, sent, user, paired, serverKeys };
}

function payloadOf(env: RunnerTaskEnvelope) {
  return RunnerTaskPayloadSchema.parse(JSON.parse(env.payload));
}

describe('runner pairing', () => {
  it('pairs with a one-time code and returns the server key', async () => {
    const s = setup();
    const res = await createPairingCode(s.deps, s.user());
    expect(res.status).toBe(201);
    const { code } = (await res.json()) as { code: string };
    expect(code).toHaveLength(8);
    for (const ch of code) expect(PAIRING_CODE_ALPHABET).toContain(ch);

    const keys = generateEd25519KeyPair();
    const body = {
      code: code.toLowerCase().replace(/(.{4})/, '$1-'),
      publicKey: keys.publicKey,
      name: 'Home PC',
      runtimeMode: 'personal_local' as const,
      clientVersion: '0.1.0',
    };
    const pairing = await pairClient(SERVER, body, s.route);
    expect(pairing.serverPublicKey).toBe(s.serverKeys.publicKey);
    // Single use: the same code does not pair a second runner.
    const again = pairClient(
      SERVER,
      { ...body, publicKey: generateEd25519KeyPair().publicKey },
      s.route,
    );
    await expect(again).rejects.toMatchObject({ status: 404, code: 'not_found' });
  });

  it('rejects unknown codes, unsupported protocols and disabled runners', async () => {
    const s = setup();
    const keys = generateEd25519KeyPair();
    const base = {
      code: 'ABCDEFGH',
      publicKey: keys.publicKey,
      name: 'X',
      runtimeMode: 'personal_local',
      clientVersion: '0.1.0',
    };
    await expect(pairClient(SERVER, base as never, s.route)).rejects.toMatchObject({
      status: 404,
    });
    const old = await s.route(`${SERVER}/api/v1/runner/pair`, {
      method: 'POST',
      body: JSON.stringify({ ...base, protocolVersions: { min: 7, max: 9 } }),
    });
    expect(old.status).toBe(426);

    const off = setup({ signed: false });
    expect((await createPairingCode(off.deps, off.user())).status).toBe(503);
  });
});

describe('runner protocol', () => {
  it('heartbeat, claim, signed envelope, result: the server writes the reply', async () => {
    const s = setup();
    const { client, pairing, serverPublicKey } = await s.paired();
    const beat = await client.heartbeat({
      clientVersion: '0.1.0',
      providers: ['ollama'],
      activeTaskIds: [],
      paused: false,
    });
    expect(beat).toMatchObject({ status: 'active', killed: false });

    expect(await client.claim()).toEqual({ killed: false, task: null });
    s.f.addTask();
    const claim = await client.claim();
    expect(claim.task).not.toBeNull();
    const env = claim.task!;
    expect(verifyEnvelope(serverPublicKey, env)).toBe(true);
    // A changed payload no longer verifies.
    expect(verifyEnvelope(serverPublicKey, { ...env, payload: env.payload + ' ' })).toBe(false);
    const payload = payloadOf(env);
    expect(payload).toMatchObject({
      taskId,
      runtimeId: pairing.runtimeId,
      userId,
      allowedTools: [],
      budget: { maxOutputTokens: 200 },
    });
    expect(payload.allowedProviders).toContain('ollama');
    // Managed-only providers never reach a runner.
    expect(payload.allowedProviders).not.toContain('stub');

    const ack = await client.result(taskId, {
      nonce: payload.nonce,
      text: 'Hallo! Schön, dass du da bist.',
      provider: 'ollama',
      model: 'llama3.2',
      authType: 'local_inference',
      inputTokens: 40,
      outputTokens: 12,
      durationMs: 800,
    });
    expect(ack).toEqual({ accepted: true });
    const done = s.f.completions[0]!;
    expect(done.worker).toBe(`runtime:${pairing.runtimeId}`);
    expect(done.c.reply).toEqual({
      kind: 'chat',
      content: 'Hallo! Schön, dass du da bist.',
      suggestion: null,
    });
    expect(done.c.run).toMatchObject({
      provider: 'ollama',
      runtime_mode: 'personal_local',
      auth_type: 'local_inference',
      cost_micro_usd: 0,
      outcome: 'ok',
    });

    // The nonce is single use: a second result for the same task is refused.
    await expect(
      client.result(taskId, {
        nonce: payload.nonce,
        text: 'again',
        provider: 'ollama',
        model: 'm',
        authType: 'local_inference',
        inputTokens: 1,
        outputTokens: 1,
        durationMs: 1,
      }),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('refuses replays, bad signatures, clock skew and revoked runtimes', async () => {
    const s = setup();
    const { client, pairing } = await s.paired();
    await client.claim();
    const last = s.sent.at(-1)!;
    // Same signed request again: same sequence number.
    const replay = await s.route(last.url, last.init);
    expect(replay.status).toBe(409);

    // Signed with another key: same answer as an unknown runtime.
    const stranger = createRunnerClient({
      serverUrl: SERVER,
      runtimeId: pairing.runtimeId,
      privateKey: privateKeyObject(generateEd25519KeyPair().privateKey),
      fetchImpl: s.route,
      now: s.f.now,
    });
    await expect(stranger.claim()).rejects.toMatchObject({ status: 403 });

    const skewed = createRunnerClient({
      serverUrl: SERVER,
      runtimeId: pairing.runtimeId,
      privateKey: privateKeyObject(generateEd25519KeyPair().privateKey),
      fetchImpl: s.route,
      now: () => s.f.now() - 10 * 60_000,
    });
    await expect(skewed.claim()).rejects.toMatchObject({ status: 400 });

    const missing = await s.route(`${SERVER}/api/v1/runner/claim`, {
      method: 'POST',
      headers: { [RUNNER_HEADERS.runtimeId]: pairing.runtimeId },
      body: '{}',
    });
    expect(missing.status).toBe(403);

    // Revoked from the account: the runner gets 403 and must stop.
    s.f.addTask();
    await client.claim();
    const res = await revokeRuntime(s.deps, s.user('DELETE'), { id: pairing.runtimeId });
    expect(res.status).toBe(200);
    expect(s.f.tasks[0]!.status).toBe('pending');
    const err = await client.claim().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RunnerHttpError);
    expect((err as RunnerHttpError).revoked).toBe(true);
  });

  it('answers with a notice instead of leaking the prompt when no provider is allowed', async () => {
    const s = setup({ consents: [] });
    const { client } = await s.paired();
    s.f.addTask();
    expect(await client.claim()).toEqual({ killed: false, task: null });
    expect(s.f.completions[0]!.c).toMatchObject({
      result: { blocked: 'no_allowed_provider' },
      reply: { kind: 'notice' },
      run: null,
    });
  });

  it('drops a queued check-in when proactive messages were turned off meanwhile', async () => {
    const s = setup({ proactiveEnabled: false });
    const { client } = await s.paired();
    s.f.addTask('proactive.checkin');
    expect(await client.claim()).toEqual({ killed: false, task: null });
    expect(s.f.completions[0]!.c).toMatchObject({
      result: { skipped: 'disabled' },
      reply: null,
      run: null,
    });
  });

  it('leaves a task to another online runner whose provider fits it', async () => {
    const s = setup({ consents: ['model_licence_responsibility', 'background_execution'] });
    const a = await s.paired();
    const b = await s.paired();
    const beat = { clientVersion: '0.1.0', activeTaskIds: [], paused: false };
    await a.client.heartbeat({ ...beat, providers: ['openrouter'] });
    await b.client.heartbeat({ ...beat, providers: ['ollama'] });
    s.f.addTask();
    // Runner a may not use openrouter without the cloud consents; runner b can run it.
    expect(await a.client.claim()).toEqual({ killed: false, task: null });
    expect(s.f.tasks[0]).toMatchObject({ status: 'pending', owner: null });
    expect(s.f.completions).toHaveLength(0);
    const payload = payloadOf((await b.client.claim()).task!);
    expect(payload.allowedProviders).toContain('ollama');
  });

  it('blocks results from providers the runner was not allowed to use', async () => {
    const s = setup({ consents: ['model_licence_responsibility', 'background_execution'] });
    const { client } = await s.paired();
    s.f.addTask();
    const payload = payloadOf((await client.claim()).task!);
    expect(payload.allowedProviders).not.toContain('openrouter');
    const ack = await client.result(taskId, {
      nonce: payload.nonce,
      text: 'hi',
      provider: 'openrouter',
      model: 'x',
      authType: 'user_api_key',
      inputTokens: 1,
      outputTokens: 1,
      durationMs: 1,
    });
    expect(ack).toEqual({ accepted: false });
    expect(s.f.completions[0]!.c.run).toMatchObject({
      outcome: 'blocked',
      error: 'provider_not_allowed',
    });
    expect(s.f.completions[0]!.c.reply?.kind).toBe('notice');
  });

  it('filters the model output like the managed worker', async () => {
    const s = setup();
    const { client } = await s.paired();
    s.f.addTask('proactive.checkin');
    const payload = payloadOf((await client.claim()).task!);
    await client.result(taskId, {
      nonce: payload.nonce,
      text: 'Ich habe an dich gedacht. [[remember: mag Katzen]]',
      provider: 'ollama',
      model: 'm',
      authType: 'local_inference',
      inputTokens: 1,
      outputTokens: 1,
      durationMs: 1,
    });
    const c = s.f.completions[0]!.c;
    expect(c.reply?.kind).toBe('proactive');
    expect(c.reply?.content).toBe('Ich habe an dich gedacht.');
    // Memory tags become proposals the user approves, never direct writes.
    expect(c.proposals).toEqual([{ kind: 'semantic', content: 'mag Katzen' }]);
  });

  it('retries retryable failures and ends others with a notice', async () => {
    const s = setup();
    const { client } = await s.paired();
    s.f.addTask();
    let payload = payloadOf((await client.claim()).task!);
    await client.fail(taskId, {
      nonce: payload.nonce,
      error: 'timeout',
      retryable: true,
      provider: 'ollama',
    });
    expect(s.f.failures).toHaveLength(1);
    expect(s.f.tasks[0]!.status).toBe('pending');

    payload = payloadOf((await client.claim()).task!);
    await client.fail(taskId, {
      nonce: payload.nonce,
      error: 'rejected:tools',
      retryable: false,
      provider: null,
    });
    expect(s.f.completions[0]!.c).toMatchObject({
      reply: { kind: 'notice' },
      run: { outcome: 'blocked', error: 'rejected:tools' },
    });
  });
});

describe('runtime management', () => {
  it('lists runtimes without secrets and revokes only own ones', async () => {
    const s = setup();
    const { pairing, keys, client } = await s.paired('personal_remote');
    await client.heartbeat({
      clientVersion: '0.1.0',
      providers: ['openrouter'],
      activeTaskIds: [],
      paused: false,
    });
    const res = await listRuntimes(s.deps, s.user('GET'));
    const { runtimes } = RuntimesResponseSchema.parse(await res.json());
    expect(runtimes).toHaveLength(1);
    expect(runtimes[0]).toMatchObject({
      id: pairing.runtimeId,
      runtimeMode: 'personal_remote',
      providers: ['openrouter'],
      keyFingerprint: keys.publicKey.slice(0, 8),
      online: true,
    });
    expect(JSON.stringify(runtimes)).not.toContain(keys.publicKey);

    const other = '4e000000-0000-4000-8000-00000000ffff';
    expect((await revokeRuntime(s.deps, s.user('DELETE'), { id: other })).status).toBe(404);
    expect((await revokeRuntime(s.deps, s.user('DELETE'), { id: 'x' })).status).toBe(404);
  });
});
