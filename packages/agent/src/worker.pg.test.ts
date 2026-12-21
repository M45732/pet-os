/**
 * Integration test (MVP criterion 11): a chat task survives a worker crash.
 * Worker A claims the task and dies without finishing; after the lease expires
 * worker B recovers it and answers, against the real SQL functions.
 * Runs only when PG_INTEGRATION_URL is set (scripts/db-integration.sh).
 */
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAgentDb, createWorker, type AgentRpc } from './index';

const url = process.env.PG_INTEGRATION_URL;
const USER = 'c3333333-3333-4333-8333-333333333333';
const PET = 'c3000000-0000-4000-8000-0000000000c3';

function rpcOver(client: pg.Client): AgentRpc {
  return {
    rpc: (async (fn: string, args: Record<string, unknown>) => {
      const names = Object.keys(args);
      const sql = `select public.${fn}(${names.map((n, i) => `${n} => $${i + 1}`).join(', ')}) as r`;
      const values = names.map((n) => {
        const v = args[n];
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
    }) as AgentRpc['rpc'],
  };
}

describe.skipIf(!url)('worker against PostgreSQL', () => {
  const client = new pg.Client({ connectionString: url });
  const db = () => createAgentDb(rpcOver(client));
  const workerDeps = (id: string) => ({
    db: db(),
    workerId: id,
    environment: 'test' as const,
    managed: { provider: 'stub' as const, apiKey: null },
    keks: [],
    now: () => new Date(),
    randomUuid: randomUUID,
  });

  beforeAll(async () => {
    await client.connect();
    await client.query(`insert into auth.users (id, email) values ($1, 'w@example.test')`, [USER]);
    await client.query(
      `select public.app_commit_pet_command($1, gen_random_uuid(), 'h', 'pet.create', $2, null,
         '{"name":"Wim","species_id":"sprout"}', null,
         jsonb_build_object('rulesVersion', 1, 'simulatedUntil', now()), '[]', '[]', '[]')`,
      [USER, PET],
    );
    await client.query(
      `select public.app_update_ai_settings($1, '{"ai_consents":["ai_processing","third_country_transfer"]}')`,
      [USER],
    );
  });
  afterAll(async () => {
    await client.query('delete from auth.users where id = $1', [USER]);
    await client.end();
  });

  it('recovers a task after a worker crash and answers exactly once', async () => {
    await client.query(
      `select public.app_chat_send($1, gen_random_uuid(), 'h1', $2, 'Hallo Wim', 'de', null)`,
      [USER, PET],
    );

    // Worker A claims and "crashes" (never completes, never renews).
    const claimed = await db().claim('worker-a', 4, 30);
    expect(claimed).toHaveLength(1);
    await client.query(
      `update public.agent_tasks set lease_expires_at = now() - interval '1 second' where lease_owner = 'worker-a'`,
    );

    // Worker B starts: the first claim recovers the task (with backoff), the next one runs it.
    const b = createWorker(workerDeps('worker-b'));
    expect(await b.tick()).toEqual([]);
    await client.query(`update public.agent_tasks set run_after = now() where user_id = $1`, [
      USER,
    ]);
    expect(await b.tick()).toEqual(['completed']);

    const replies = await client.query(
      `select kind, ai_generated from public.chat_messages where user_id = $1 and role = 'pet'`,
      [USER],
    );
    expect(replies.rows).toEqual([{ kind: 'chat', ai_generated: true }]);
    const task = await client.query(
      `select state, attempt from public.agent_tasks where user_id = $1`,
      [USER],
    );
    expect(task.rows[0]).toEqual({ state: 'completed', attempt: 1 });
    const runs = await client.query(
      `select provider, outcome from public.agent_runs where user_id = $1`,
      [USER],
    );
    expect(runs.rows).toEqual([{ provider: 'stub', outcome: 'ok' }]);

    // The crashed worker can no longer write.
    await expect(
      db().complete(claimed[0]!.id, 'worker-a', {
        result: {},
        reply: null,
        memories: [],
        proposals: [],
        run: null,
      }),
    ).rejects.toThrow('lease lost');
  });

  it('schedules a proactive check-in once and only after opt-in', async () => {
    const w = createWorker(workerDeps('worker-c'));
    await client.query(`update public.pets set stage = 'baby' where id = $1`, [PET]);
    expect(await w.scheduleProactive()).toBe(0);
    await client.query(
      `select public.app_update_ai_settings($1, '{"proactive_enabled":true,"timezone":"UTC","quiet_start":"00:00","quiet_end":"00:00"}')`,
      [USER],
    );
    await client.query(
      `update public.chat_messages set created_at = now() - interval '2 hours' where user_id = $1`,
      [USER],
    );
    expect(await w.scheduleProactive()).toBe(1);
    expect(await w.scheduleProactive()).toBe(0);
    expect(await w.tick()).toEqual(['completed']);
    const msgs = await client.query(
      `select count(*)::int as n from public.chat_messages where user_id = $1 and kind = 'proactive'`,
      [USER],
    );
    expect(msgs.rows[0].n).toBe(1);
  });
});
