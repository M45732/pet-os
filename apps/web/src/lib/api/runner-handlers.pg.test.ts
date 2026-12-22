/**
 * Integration test (MVP criterion 19): a chat message is answered by a paired
 * Personal Runner. Worker hands the task off, the runner (real client and loop
 * from @pet-agent/agent) claims it through the API handlers, the handlers talk
 * to the real phase 5b SQL functions, and the reply lands in the chat.
 * Runs only when PG_INTEGRATION_URL is set (scripts/db-integration.sh).
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {
  createAgentDb,
  createRunnerClient,
  createRunnerLoop,
  createWorker,
  generateEd25519KeyPair,
  pairRunner as pairClient,
  privateKeyObject,
  type AgentRpc,
  type ProviderAdapter,
  type RunnerFetch,
} from '@pet-agent/agent';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RpcClient } from './device-db';
import type { UserDb } from './handlers';
import { createRunnerDb } from './runner-db';
import {
  createPairingCode,
  pairRunner,
  revokeRuntime,
  runnerClaim,
  runnerFail,
  runnerHeartbeat,
  runnerResult,
  type RunnerHandlerDeps,
} from './runner-handlers';

const url = process.env.PG_INTEGRATION_URL;
const USER = 'd4444444-4444-4444-8444-444444444444';
const PET = 'd4000000-0000-4000-8000-0000000000d4';
const SERVER = 'http://localhost';

/**
 * Minimal stand-in for supabase-js `rpc` as service_role. PostgREST maps JSON
 * arrays onto array parameters such as `uuid[]` and objects onto `jsonb`, so
 * this looks up the parameter types and does the same.
 */
function rpcOver(client: pg.Client) {
  const types = new Map<string, Map<string, string>>();
  async function argTypes(fn: string) {
    if (!types.has(fn)) {
      const res = await client.query(
        `select a.name, format_type(a.type, null) as type
         from pg_proc p, unnest(p.proargnames, p.proargtypes::oid[]) as a(name, type)
         where p.proname = $1 and p.pronamespace = 'public'::regnamespace`,
        [fn],
      );
      types.set(fn, new Map(res.rows.map((r: { name: string; type: string }) => [r.name, r.type])));
    }
    return types.get(fn)!;
  }
  return {
    rpc: (async (fn: string, args: Record<string, unknown>) => {
      const names = Object.keys(args);
      const typed = await argTypes(fn);
      const sql = `select public.${fn}(${names.map((n, i) => `${n} => $${i + 1}`).join(', ')}) as r`;
      const values = names.map((n) => {
        const v = args[n];
        if (Array.isArray(v) && typed.get(n)?.endsWith('[]')) return v;
        return v !== null && typeof v === 'object' ? JSON.stringify(v) : v;
      });
      try {
        await client.query('set role service_role');
        const res = await client.query(sql, values);
        return { data: res.rows[0]?.r ?? null, error: null };
      } catch (e) {
        return {
          data: null,
          error: { code: (e as { code?: string }).code ?? 'XX000', message: '' },
        };
      } finally {
        await client.query('reset role');
      }
    }) as unknown,
  };
}

describe.skipIf(!url)('personal runner against PostgreSQL', () => {
  const client = new pg.Client({ connectionString: url });
  const serverKeys = generateEd25519KeyPair();
  const deps: RunnerHandlerDeps = {
    auth: async () => ({
      status: 'ok',
      user: { id: USER, email: null, createdAt: null, sessionId: null },
      db: {} as UserDb,
    }),
    admin: () => null,
    runner: () => createRunnerDb(rpcOver(client) as RpcClient),
    runnerSigningKey: () => privateKeyObject(serverKeys.privateKey),
    environment: 'test',
    clock: { now: () => new Date() },
    allow: () => true,
    sha256: async (s) => createHash('sha256').update(s).digest('hex'),
    randomUuid: () => randomUUID(),
    randomBytes: (n) => new Uint8Array(randomBytes(n)),
  };
  const route: RunnerFetch = async (u, init) => {
    const req = new Request(u, init);
    const path = new URL(u).pathname;
    const task = /^\/api\/v1\/runner\/tasks\/([^/]+)\/(result|fail)$/.exec(path);
    if (path === '/api/v1/runner/pair') return pairRunner(deps, req);
    if (path === '/api/v1/runner/heartbeat') return runnerHeartbeat(deps, req);
    if (path === '/api/v1/runner/claim') return runnerClaim(deps, req);
    if (task?.[2] === 'result') return runnerResult(deps, req, { id: task[1]! });
    if (task?.[2] === 'fail') return runnerFail(deps, req, { id: task[1]! });
    return new Response('not found', { status: 404 });
  };
  const worker = () =>
    createWorker({
      db: createAgentDb(rpcOver(client) as AgentRpc),
      workerId: 'worker-it',
      environment: 'test',
      managed: { provider: 'stub', apiKey: null },
      keks: [],
      now: () => new Date(),
      randomUuid: randomUUID,
    });
  const seen: string[][] = [];
  const adapter: ProviderAdapter = {
    id: 'ollama',
    model: 'llama3.2',
    pricing: null,
    capabilities: { streaming: false, toolCalling: false } as ProviderAdapter['capabilities'],
    async generate(req) {
      seen.push(req.messages.map((m) => m.content));
      return {
        text: 'Hallo! Ich bin da.',
        inputTokens: 30,
        outputTokens: 5,
        reportedCostUsd: null,
      };
    },
  };

  beforeAll(async () => {
    await client.connect();
    await client.query(`insert into auth.users (id, email) values ($1, 'r@example.test')`, [USER]);
    await client.query(
      `select public.app_commit_pet_command($1, gen_random_uuid(), 'h', 'pet.create', $2, null,
         '{"name":"Rex","species_id":"sprout"}', null,
         jsonb_build_object('rulesVersion', 1, 'simulatedUntil', now()), '[]', '[]', '[]')`,
      [USER, PET],
    );
    await client.query(
      `select public.app_update_ai_settings($1, '{"provider_mode":"runner","ai_consents":
         ["ai_processing","third_country_transfer","model_licence_responsibility","background_execution"]}')`,
      [USER],
    );
  });
  afterAll(async () => {
    await client.query('delete from auth.users where id = $1', [USER]);
    await client.end();
  });

  it('pairs, answers a chat message through the runner, and stops after revoke', async () => {
    // Without a runner the task ends with a notice (tested in agent.test.ts); pair first.
    const codeRes = await createPairingCode(deps, new Request(`${SERVER}/x`, { method: 'POST' }));
    expect(codeRes.status).toBe(201);
    const { code } = (await codeRes.json()) as { code: string };
    const keys = generateEd25519KeyPair();
    const pairing = await pairClient(
      SERVER,
      {
        code,
        publicKey: keys.publicKey,
        name: 'Laptop',
        runtimeMode: 'personal_local',
        clientVersion: '0.1.0',
      },
      route,
    );
    const runnerClient = createRunnerClient({
      serverUrl: SERVER,
      runtimeId: pairing.runtimeId,
      privateKey: privateKeyObject(keys.privateKey),
      fetchImpl: route,
    });
    const audit: unknown[] = [];
    const loop = createRunnerLoop({
      client: runnerClient,
      runtimeId: pairing.runtimeId,
      serverPublicKey: pairing.serverPublicKey,
      clientVersion: '0.1.0',
      provider: 'ollama',
      adapter,
      limits: { maxOutputTokens: 512, maxTasksPerHour: 60 },
      isPaused: () => false,
      audit: (e) => audit.push(e),
      log: () => undefined,
    });
    expect(await loop.heartbeat()).toBe('idle');
    expect(await loop.tick()).toBe('idle');

    await client.query(
      `select public.app_chat_send($1, gen_random_uuid(), 'h1', $2, 'Hallo Rex', 'de', null)`,
      [USER, PET],
    );
    expect(await worker().tick()).toEqual(['handed_off']);
    expect(await loop.tick()).toBe('worked');
    // The runner saw the prompt the server built, with the user's message in it.
    expect(seen[0]!.join('\n')).toContain('Hallo Rex');

    const replies = await client.query(
      `select kind, content from public.chat_messages where user_id = $1 and role = 'pet'`,
      [USER],
    );
    expect(replies.rows).toEqual([{ kind: 'chat', content: 'Hallo! Ich bin da.' }]);
    const runs = await client.query(
      `select provider, runtime_mode, auth_type, cost_micro_usd::int as cost, outcome
       from public.agent_runs where user_id = $1`,
      [USER],
    );
    expect(runs.rows).toEqual([
      {
        provider: 'ollama',
        runtime_mode: 'personal_local',
        auth_type: 'local_inference',
        cost: 0,
        outcome: 'ok',
      },
    ]);
    const task = await client.query(
      `select state, runner_nonce from public.agent_tasks where user_id = $1`,
      [USER],
    );
    expect(task.rows[0]).toEqual({ state: 'completed', runner_nonce: null });
    // The local audit log never holds message content.
    expect(JSON.stringify(audit)).not.toContain('Hallo');

    const res = await revokeRuntime(deps, new Request(`${SERVER}/x`, { method: 'DELETE' }), {
      id: pairing.runtimeId,
    });
    expect(res.status).toBe(200);
    expect(await loop.heartbeat()).toBe('revoked');
  });
});
