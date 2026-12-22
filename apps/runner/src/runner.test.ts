import { mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  generateEd25519KeyPair,
  privateKeyObject,
  signEnvelope,
  verifyRunnerRequest,
  type RunnerFetch,
} from '@pet-agent/agent';
import { RUNNER_HEADERS, type RunnerTaskPayload } from '@pet-agent/protocol';
import { describe, expect, it } from 'vitest';
import { main, parseArgs } from './cli';
import { checkServerUrl, loadConfig } from './config';
import { parseIdentity, serializeIdentity, type Identity } from './identity';

const RUNTIME = '4e000000-0000-4000-8000-000000000001';
const TASK = '5a000000-0000-4000-8000-000000000001';
const NONCE = '6c000000-0000-4000-8000-000000000001';

describe('runner config', () => {
  it('needs a model for local providers and a key for cloud providers', () => {
    expect(() => loadConfig({})).toThrow('PET_RUNNER_MODEL');
    expect(loadConfig({ PET_RUNNER_MODEL: 'llama3.2' }, undefined, '/home/x')).toMatchObject({
      provider: 'ollama',
      apiKey: null,
      stateDir: '/home/x/.pet-runner',
      maxTasksPerHour: 60,
    });
    expect(() => loadConfig({ PET_RUNNER_PROVIDER: 'openrouter' })).toThrow('API_KEY');
    const cfg = loadConfig(
      { PET_RUNNER_PROVIDER: 'openrouter', PET_RUNNER_API_KEY_FILE: '/run/secrets/key' },
      () => 'sk-or-secret\n',
    );
    expect(cfg.apiKey).toBe('sk-or-secret');
  });

  it('needs no provider settings for pairing and the management commands', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pet-runner-'));
    const out: string[] = [];
    const err: string[] = [];
    const io = {
      env: { PET_RUNNER_STATE_DIR: dir },
      out: (l: string) => out.push(l),
      err: (l: string) => err.push(l),
    };
    expect(await main(['status'], io)).toBe(0);
    expect(out[0]).toBe('not paired');
    expect(await main(['pause'], io)).toBe(0);
    expect(await main(['resume'], io)).toBe(0);
    expect(await main(['unpair'], io)).toBe(0);
    expect(await main(['run'], io)).toBe(1);
    expect(err.at(-1)).toContain('PET_RUNNER_MODEL');
  });

  it('refuses providers a runner may never use', () => {
    expect(() => loadConfig({ PET_RUNNER_PROVIDER: 'claude_subscription' })).toThrow(
      'cannot run in a personal runner',
    );
    expect(() => loadConfig({ PET_RUNNER_PROVIDER: 'stub' })).toThrow();
  });

  it('accepts https servers and plain http only on localhost', () => {
    expect(checkServerUrl('https://pet.example/app')).toBe('https://pet.example');
    expect(checkServerUrl('http://localhost:3000')).toBe('http://localhost:3000');
    expect(() => checkServerUrl('http://pet.example')).toThrow('https');
  });

  it('parses commands and flags', () => {
    expect(parseArgs(['pair', '--server', 'https://x', '--remote'])).toEqual({
      command: 'pair',
      flags: { server: 'https://x', remote: true },
    });
    expect(() => parseArgs(['pair', 'oops'])).toThrow('unexpected');
  });
});

describe('identity file', () => {
  const keys = generateEd25519KeyPair();
  const id: Identity = {
    version: 1,
    serverUrl: 'https://pet.example',
    runtimeId: RUNTIME,
    name: 'Home PC',
    runtimeMode: 'personal_local',
    privateKey: keys.privateKey,
    serverPublicKey: keys.publicKey,
    pairedAt: '2026-12-19T12:00:00.000Z',
  };

  it('round-trips in plain and encrypted form', () => {
    expect(parseIdentity(serializeIdentity(id, null), null)).toEqual(id);
    const sealed = serializeIdentity(id, 'correct horse');
    expect(sealed).not.toContain(keys.privateKey);
    expect(parseIdentity(sealed, 'correct horse')).toEqual(id);
    expect(() => parseIdentity(sealed, 'wrong passphrase')).toThrow('wrong passphrase');
    expect(() => parseIdentity(sealed, null)).toThrow('PET_RUNNER_PASSPHRASE');
  });
});

/** A tiny pet-agent stand-in: pairs once, hands out one signed task, records the result. */
function fakeServer() {
  const server = generateEd25519KeyPair();
  const serverKey = privateKeyObject(server.privateKey);
  let runnerKey: string | null = null;
  let handed = false;
  let revoked = false;
  const results: unknown[] = [];
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  const fetchImpl: RunnerFetch = async (url, init) => {
    const path = new URL(url).pathname;
    const body = String(init.body ?? '');
    if (path === '/api/v1/runner/pair') {
      runnerKey = (JSON.parse(body) as { publicKey: string }).publicKey;
      return json(201, {
        runtimeId: RUNTIME,
        protocolVersion: 1,
        serverPublicKey: server.publicKey,
        heartbeatIntervalMs: 30000,
        pollIntervalMs: 5000,
      });
    }
    // The local model server (Ollama, OpenAI-compatible API).
    if (url.startsWith('http://localhost:11434/v1/chat/completions')) {
      return json(200, {
        choices: [{ message: { content: 'Hallo zurück!' } }],
        usage: { prompt_tokens: 12, completion_tokens: 4 },
      });
    }
    const h = new Headers(init.headers);
    const ok =
      runnerKey !== null &&
      !revoked &&
      verifyRunnerRequest(
        runnerKey,
        {
          method: 'POST',
          path,
          runtimeId: h.get(RUNNER_HEADERS.runtimeId) ?? '',
          seq: Number(h.get(RUNNER_HEADERS.seq)),
          body,
        },
        h.get(RUNNER_HEADERS.signature) ?? '',
      );
    if (!ok) return json(403, { error: { code: 'forbidden', message: 'runtime_unknown' } });
    if (path === '/api/v1/runner/heartbeat') {
      return json(200, {
        status: 'active',
        killed: false,
        renewedTaskIds: [],
        heartbeatIntervalMs: 30000,
      });
    }
    if (path === '/api/v1/runner/claim') {
      if (handed) return json(200, { killed: false, task: null });
      handed = true;
      const now = Date.now();
      const payload: RunnerTaskPayload = {
        protocolVersion: 1,
        taskId: TASK,
        runtimeId: RUNTIME,
        userId: '0b0e7c3e-5d1f-4a43-9a6c-1f3a3f3b2a11',
        type: 'chat.reply',
        nonce: NONCE,
        issuedAt: new Date(now).toISOString(),
        expiresAt: new Date(now + 90_000).toISOString(),
        allowedTools: [],
        allowedProviders: ['ollama'],
        budget: { maxOutputTokens: 200 },
        messages: [{ role: 'user', content: 'Hallo' }],
      };
      return json(200, { killed: false, task: signEnvelope(serverKey, JSON.stringify(payload)) });
    }
    if (path === `/api/v1/runner/tasks/${TASK}/result`) {
      results.push(JSON.parse(body));
      revoked = true; // the user disconnects the runner afterwards
      return json(200, { accepted: true });
    }
    return json(404, { error: { code: 'not_found', message: path } });
  };
  return { fetchImpl, results };
}

describe('pet-runner CLI', () => {
  it('pairs, answers one task with the local model, and stops when revoked', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pet-runner-'));
    const env = { PET_RUNNER_STATE_DIR: dir, PET_RUNNER_MODEL: 'llama3.2' };
    const out: string[] = [];
    const err: string[] = [];
    const srv = fakeServer();
    // Safety net: a run that never ends is stopped after a few idle polls.
    let release: () => void = () => undefined;
    const stopped = new Promise<void>((r) => {
      release = r;
    });
    let sleeps = 0;
    const io = {
      stopped,
      env,
      out: (l: string) => out.push(l),
      err: (l: string) => err.push(l),
      fetchImpl: srv.fetchImpl,
      sleep: async () => {
        if (++sleeps > 20) release();
      },
    };

    expect(await main(['run'], io)).toBe(1);
    expect(err.at(-1)).toContain('not paired');

    const code = await main(
      ['pair', '--server', 'https://pet.example', '--code', 'ABCD2345', '--name', 'Box'],
      io,
    );
    expect(code).toBe(0);
    expect(statSync(join(dir, 'identity.json')).mode & 0o777).toBe(0o600);
    expect(statSync(dir).mode & 0o777).toBe(0o700);
    expect(await main(['pair', '--server', 'https://pet.example', '--code', 'X'], io)).toBe(1);

    expect(await main(['pause'], io)).toBe(0);
    await main(['status'], io);
    expect(out.slice(-2)).toEqual([
      `paired as "Box" with https://pet.example (${RUNTIME})`,
      'paused',
    ]);
    await main(['resume'], io);

    // Answers the task, then the next heartbeat is refused: exit code 3.
    expect(await main(['run'], io)).toBe(3);
    expect(srv.results).toEqual([
      expect.objectContaining({
        nonce: NONCE,
        text: 'Hallo zurück!',
        provider: 'ollama',
        authType: 'local_inference',
      }),
    ]);
    const audit = readFileSync(join(dir, 'audit.jsonl'), 'utf8');
    expect(audit).toContain('"event":"completed"');
    expect(audit).not.toContain('Hallo');

    expect(await main(['unpair'], io)).toBe(0);
    await main(['status'], io);
    expect(out.at(-2)).toBe('not paired');
  });
});
