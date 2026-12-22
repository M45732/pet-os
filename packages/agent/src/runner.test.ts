import { randomUUID } from 'node:crypto';
import {
  RUNNER_HEADERS,
  runnerRequestSigningInput,
  type RunnerTaskPayload,
} from '@pet-agent/protocol';
import { describe, expect, it, vi } from 'vitest';
import {
  checkEnvelope,
  createRunnerClient,
  createRunnerLoop,
  generateEd25519KeyPair,
  locallyAllowed,
  privateKeyObject,
  ProviderError,
  publicKeyOf,
  RunnerHttpError,
  signEnvelope,
  signRunnerRequest,
  verifyEnvelope,
  verifyRunnerRequest,
  type ProviderAdapter,
  type RunnerAuditEntry,
  type RunnerClient,
} from './index';

const NOW = Date.parse('2026-12-19T12:00:00.000Z');
const server = generateEd25519KeyPair();
const runner = generateEd25519KeyPair();
const serverKey = privateKeyObject(server.privateKey);
const RUNTIME = randomUUID();

function payload(over: Partial<RunnerTaskPayload> = {}): RunnerTaskPayload {
  return {
    protocolVersion: 1,
    taskId: randomUUID(),
    runtimeId: RUNTIME,
    userId: randomUUID(),
    type: 'chat.reply',
    nonce: randomUUID(),
    issuedAt: new Date(NOW).toISOString(),
    expiresAt: new Date(NOW + 90_000).toISOString(),
    allowedTools: [],
    allowedProviders: ['openrouter'],
    budget: { maxOutputTokens: 200 },
    messages: [{ role: 'user', content: 'Hallo' }],
    ...over,
  };
}

describe('runner signatures (ADR 0009)', () => {
  it('keys round-trip; the public key derives from the private key', () => {
    expect(publicKeyOf(runner.privateKey)).toBe(runner.publicKey);
    expect(runner.publicKey).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('request signatures cover method, path, runtime, sequence and body', () => {
    const parts = {
      method: 'POST',
      path: '/api/v1/runner/claim',
      runtimeId: RUNTIME,
      seq: 5,
      body: '{}',
    };
    const sig = signRunnerRequest(privateKeyObject(runner.privateKey), parts);
    expect(verifyRunnerRequest(runner.publicKey, parts, sig)).toBe(true);
    expect(verifyRunnerRequest(runner.publicKey, { ...parts, seq: 6 }, sig)).toBe(false);
    expect(verifyRunnerRequest(runner.publicKey, { ...parts, body: '{"x":1}' }, sig)).toBe(false);
    expect(
      verifyRunnerRequest(runner.publicKey, { ...parts, path: '/api/v1/runner/pair' }, sig),
    ).toBe(false);
    expect(verifyRunnerRequest(server.publicKey, parts, sig)).toBe(false);
    expect(verifyRunnerRequest('not-a-key', parts, sig)).toBe(false);
    expect(verifyRunnerRequest(runner.publicKey, parts, 'x'.repeat(86))).toBe(false);
  });

  it('envelope signatures are domain-separated from request signatures', () => {
    const env = signEnvelope(serverKey, JSON.stringify(payload()));
    expect(verifyEnvelope(server.publicKey, env)).toBe(true);
    expect(verifyEnvelope(server.publicKey, { ...env, payload: env.payload + ' ' })).toBe(false);
    expect(verifyEnvelope(runner.publicKey, env)).toBe(false);
    // A request signature over the same text does not validate as an envelope.
    const input = runnerRequestSigningInput({
      method: 'POST',
      path: '/',
      runtimeId: RUNTIME,
      seq: 1,
      bodySha256: '',
    });
    const forged = signEnvelope(serverKey, input);
    expect(verifyEnvelope(server.publicKey, { payload: input, signature: forged.signature })).toBe(
      true,
    );
    expect(
      verifyRunnerRequest(
        server.publicKey,
        { method: 'POST', path: '/', runtimeId: RUNTIME, seq: 1, body: '' },
        forged.signature,
      ),
    ).toBe(false);
  });
});

describe('envelope checks on the runner', () => {
  const opts = {
    serverPublicKey: server.publicKey,
    runtimeId: RUNTIME,
    provider: 'openrouter' as const,
    now: NOW,
  };
  const env = (p: RunnerTaskPayload) => signEnvelope(serverKey, JSON.stringify(p));

  it('accepts a valid envelope once', () => {
    const seen = new Set<string>();
    const p = payload();
    const res = checkEnvelope(env(p), opts, seen);
    expect(res.ok).toBe(true);
    seen.add(p.nonce);
    expect(checkEnvelope(env(p), opts, seen)).toMatchObject({ ok: false, reason: 'replayed' });
  });

  it('rejects forged, foreign, expired, tool-using or provider-mismatched tasks', () => {
    const seen = new Set<string>();
    const p = payload();
    const forged = {
      payload: JSON.stringify(p),
      signature: signEnvelope(privateKeyObject(runner.privateKey), JSON.stringify(p)).signature,
    };
    expect(checkEnvelope(forged, opts, seen)).toMatchObject({ ok: false, reason: 'bad_signature' });
    expect(checkEnvelope(env(payload({ runtimeId: randomUUID() })), opts, seen)).toMatchObject({
      reason: 'wrong_runtime',
    });
    expect(
      checkEnvelope(env(payload({ expiresAt: new Date(NOW - 1).toISOString() })), opts, seen),
    ).toMatchObject({ reason: 'expired' });
    expect(
      checkEnvelope(env(payload({ allowedProviders: ['anthropic_api'] })), opts, seen),
    ).toMatchObject({ reason: 'provider_not_allowed' });
    const tooled = signEnvelope(
      serverKey,
      JSON.stringify({ ...payload(), allowedTools: ['shell'] }),
    );
    expect(checkEnvelope(tooled, opts, seen)).toMatchObject({ ok: false, reason: 'bad_payload' });
  });

  it('never runs subscription logins or partner-gated providers locally', () => {
    expect(locallyAllowed('claude_subscription')).toBe(false);
    expect(locallyAllowed('openai_siwc')).toBe(false);
    expect(locallyAllowed('stub')).toBe(false);
    expect(locallyAllowed('openrouter')).toBe(true);
    expect(locallyAllowed('ollama')).toBe(true);
  });
});

describe('runner client', () => {
  it('signs each request with a growing sequence and parses errors', async () => {
    const calls: { url: string; headers: Record<string, string>; body: string }[] = [];
    const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
      calls.push({
        url,
        headers: init.headers as Record<string, string>,
        body: init.body as string,
      });
      if (calls.length === 2)
        return new Response(
          JSON.stringify({ error: { code: 'forbidden', message: 'runtime_unknown' } }),
          { status: 403 },
        );
      return new Response(JSON.stringify({ killed: false, task: null }), { status: 200 });
    });
    const client = createRunnerClient({
      serverUrl: 'https://pet.example/',
      runtimeId: RUNTIME,
      privateKey: privateKeyObject(runner.privateKey),
      fetchImpl,
      now: () => NOW,
    });
    await client.claim();
    const err = await client.claim().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RunnerHttpError);
    expect((err as RunnerHttpError).revoked).toBe(true);
    expect(calls[0]!.url).toBe('https://pet.example/api/v1/runner/claim');
    const seqs = calls.map((c) => Number(c.headers[RUNNER_HEADERS.seq]));
    expect(seqs[1]).toBeGreaterThan(seqs[0]!);
    expect(
      verifyRunnerRequest(
        runner.publicKey,
        {
          method: 'POST',
          path: '/api/v1/runner/claim',
          runtimeId: RUNTIME,
          seq: seqs[0]!,
          body: calls[0]!.body,
        },
        calls[0]!.headers[RUNNER_HEADERS.signature]!,
      ),
    ).toBe(true);
  });
});

function adapter(gen: ProviderAdapter['generate']): ProviderAdapter {
  return {
    id: 'openrouter',
    model: 'own/model',
    pricing: null,
    capabilities: {
      streaming: false,
      toolCalling: false,
      structuredOutput: false,
      contextTokens: 8000,
      vision: false,
    },
    generate: gen,
  };
}

function fakeClient(tasks: (RunnerTaskPayload | null)[], killed = false) {
  const results: unknown[] = [];
  const failures: unknown[] = [];
  const heartbeats: unknown[] = [];
  const client: RunnerClient = {
    heartbeat: async (b) => {
      heartbeats.push(b);
      return { status: 'active', killed, renewedTaskIds: [], heartbeatIntervalMs: 30_000 };
    },
    claim: async () => {
      const p = tasks.shift() ?? null;
      return { killed, task: p ? signEnvelope(serverKey, JSON.stringify(p)) : null };
    },
    result: async (_id, b) => {
      results.push(b);
      return { accepted: true };
    },
    fail: async (_id, b) => {
      failures.push(b);
      return { accepted: true };
    },
  };
  return { client, results, failures, heartbeats };
}

describe('runner loop', () => {
  function loop(client: RunnerClient, over: Partial<Parameters<typeof createRunnerLoop>[0]> = {}) {
    const audit: RunnerAuditEntry[] = [];
    const l = createRunnerLoop({
      client,
      runtimeId: RUNTIME,
      serverPublicKey: server.publicKey,
      clientVersion: '0.1.0',
      provider: 'openrouter',
      adapter: adapter(async (req) => ({
        text: `Antwort (${req.maxOutputTokens})`,
        inputTokens: 12,
        outputTokens: 4,
        reportedCostUsd: null,
      })),
      limits: { maxOutputTokens: 100, maxTasksPerHour: 2 },
      isPaused: () => false,
      audit: (e) => audit.push(e),
      log: () => undefined,
      now: () => NOW,
      ...over,
    });
    return { l, audit };
  }

  it('runs a signed task with the local key and reports a user-paid result; audit has no content', async () => {
    const f = fakeClient([payload()]);
    const { l, audit } = loop(f.client);
    expect(await l.tick()).toBe('worked');
    expect(f.results[0]).toMatchObject({
      text: 'Antwort (100)',
      authType: 'user_api_key',
      inputTokens: 12,
    });
    expect(audit[0]).toMatchObject({ event: 'completed', provider: 'openrouter' });
    expect(JSON.stringify(audit)).not.toContain('Hallo');
  });

  it('local limits: tasks per hour, paused flag, server kill switch', async () => {
    const f = fakeClient([payload(), payload(), payload()]);
    const { l } = loop(f.client);
    await l.tick();
    await l.tick();
    expect(await l.tick()).toBe('idle');
    expect(f.results).toHaveLength(2);

    expect(await loop(fakeClient([payload()]).client, { isPaused: () => true }).l.tick()).toBe(
      'paused',
    );
    const killed = fakeClient([payload()], true);
    expect(await loop(killed.client).l.tick()).toBe('killed');
    expect(killed.results).toHaveLength(0);
  });

  it('rejects a task for another provider and reports it as failed', async () => {
    const f = fakeClient([payload({ allowedProviders: ['openai_api'] })]);
    const gen = vi.fn();
    const { l, audit } = loop(f.client, { adapter: adapter(gen) });
    await l.tick();
    expect(gen).not.toHaveBeenCalled();
    expect(f.failures[0]).toMatchObject({
      retryable: false,
      error: 'rejected: provider_not_allowed',
    });
    expect(audit[0]).toMatchObject({ event: 'rejected' });
  });

  it('provider errors become failure reports with the retry hint', async () => {
    const f = fakeClient([payload()]);
    const { l } = loop(f.client, {
      adapter: adapter(async () => {
        throw new ProviderError('rate limited', true, 429);
      }),
    });
    await l.tick();
    expect(f.failures[0]).toMatchObject({ retryable: true, error: 'rate limited' });
  });

  it('stops when the runtime was revoked', async () => {
    const client: RunnerClient = {
      ...fakeClient([]).client,
      heartbeat: async () => {
        throw new RunnerHttpError(403, 'forbidden', 'runtime_unknown');
      },
    };
    expect(await loop(client).l.heartbeat()).toBe('revoked');
  });
});
