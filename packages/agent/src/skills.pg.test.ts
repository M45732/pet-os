/**
 * Integration test (phase 7): a tool-calling model creates a reminder through
 * the worker and the real SQL functions; the worker later delivers it and runs
 * the daily briefing. Runs only when PG_INTEGRATION_URL is set.
 */
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAgentDb, createWorker, type AgentRpc, type ProviderAdapter } from './index';

const url = process.env.PG_INTEGRATION_URL;
const USER = 'c7777777-7777-4777-8777-777777777777';
const PET = 'c7000000-0000-4000-8000-0000000000c7';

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

/** First turn asks for reminder.create, second turn answers. */
function toolModel(): ProviderAdapter {
  let turn = 0;
  return {
    id: 'openrouter',
    model: 'test/tools',
    pricing: { inputPerMTok: 0.15, outputPerMTok: 0.6 },
    capabilities: {
      streaming: false,
      toolCalling: true,
      structuredOutput: true,
      contextTokens: 8000,
      vision: false,
    },
    generate: async () => {
      turn++;
      if (turn === 1) {
        const due = new Date(Date.now() + 2 * 3_600_000).toISOString().slice(0, 16);
        return {
          text: '',
          toolCalls: [
            {
              id: 'c1',
              name: 'reminder__create',
              arguments: { text: 'Blumen gießen', due_at: due },
            },
          ],
          inputTokens: 300,
          outputTokens: 20,
          reportedCostUsd: null,
        };
      }
      return {
        text: 'Mach ich!',
        toolCalls: [],
        inputTokens: 350,
        outputTokens: 10,
        reportedCostUsd: null,
      };
    },
  };
}

describe.skipIf(!url)('skills against PostgreSQL', () => {
  const client = new pg.Client({ connectionString: url });
  const worker = () =>
    createWorker({
      db: createAgentDb(rpcOver(client)),
      workerId: 'worker-skills',
      environment: 'test',
      managed: { provider: 'openrouter', apiKey: 'k' },
      keks: [],
      now: () => new Date(),
      randomUuid: randomUUID,
      adapterFactory: () => toolModel(),
    });

  beforeAll(async () => {
    await client.connect();
    await client.query(`insert into auth.users (id, email) values ($1, 's@example.test')`, [USER]);
    await client.query(
      `select public.app_commit_pet_command($1, gen_random_uuid(), 'h', 'pet.create', $2, null,
         '{"name":"Sol","species_id":"sprout"}', null,
         jsonb_build_object('rulesVersion', 1, 'simulatedUntil', now()), '[]', '[]', '[]')`,
      [USER, PET],
    );
    await client.query(
      `select public.app_update_ai_settings($1, '{"ai_consents":["ai_processing","third_country_transfer"],"timezone":"Europe/Berlin"}')`,
      [USER],
    );
    await client.query(
      `select public.app_skill_update($1, gen_random_uuid(), 'h',
         '{"skill_id":"reminder","version":"1.0.0","default_installed":true}',
         '{"permissions":{"reminders.write":true}}')`,
      [USER],
    );
  });
  afterAll(async () => {
    await client.query('delete from auth.users where id = $1', [USER]);
    await client.end();
  });

  it('the pet creates a reminder by tool call and delivers it when due', async () => {
    await client.query(
      `select public.app_chat_send($1, gen_random_uuid(), 'h1', $2, 'Erinnere mich in 2 Stunden an die Blumen', 'de', null)`,
      [USER, PET],
    );
    const w = worker();
    expect(await w.tick()).toEqual(['completed']);
    const rem = await client.query(
      `select text, source, task_id is not null as linked, state from public.reminders where user_id = $1`,
      [USER],
    );
    expect(rem.rows).toEqual([
      { text: 'Blumen gießen', source: 'agent', linked: true, state: 'scheduled' },
    ]);
    const runs = await client.query(`select tools from public.agent_runs where user_id = $1`, [
      USER,
    ]);
    expect(runs.rows[0].tools).toEqual(['reminder.create']);
    const audit = await client.query(
      `select metadata from public.audit_logs where user_id = $1 and action = 'tool.call'`,
      [USER],
    );
    expect(audit.rows[0].metadata).toEqual({
      tool: 'reminder.create',
      decision: 'allow',
      outcome: 'ok',
    });

    await client.query(
      `update public.reminders set due_at = now() - interval '1 minute' where user_id = $1`,
      [USER],
    );
    expect(await w.processDue()).toEqual({ reminders: 1, schedules: 0 });
    const msgs = await client.query(
      `select kind, content, ai_generated from public.chat_messages where user_id = $1 and kind = 'reminder'`,
      [USER],
    );
    expect(msgs.rows).toEqual([
      { kind: 'reminder', content: 'Blumen gießen', ai_generated: false },
    ]);
  });

  it('runs the daily briefing from a schedule without AI', async () => {
    // A scheduled task has no message to take the language from: it follows the profile.
    await client.query(`update public.profiles set locale = 'de' where id = $1`, [USER]);
    await client.query(
      `select public.app_schedule_upsert($1, gen_random_uuid(), 'h',
         '{"kind":"daily_briefing","local_time":"07:30","timezone":"Europe/Berlin","weekdays":[1,2,3,4,5,6,7],"enabled":true}')`,
      [USER],
    );
    await client.query(
      `update public.schedules set next_run_at = now() - interval '1 minute' where user_id = $1`,
      [USER],
    );
    const w = worker();
    expect(await w.processDue()).toEqual({ reminders: 0, schedules: 1 });
    expect(await w.tick()).toEqual(['completed']);
    const msgs = await client.query(
      `select content, ai_generated from public.chat_messages where user_id = $1 and kind = 'briefing'`,
      [USER],
    );
    expect(msgs.rows).toHaveLength(1);
    expect(msgs.rows[0].ai_generated).toBe(false);
    expect(msgs.rows[0].content).toContain('Guten Morgen');
  });
});
