/**
 * Integration test (ADR 0034): the user's PC answers a chat message with the
 * user's ChatGPT plan. The handlers talk to the real SQL functions; ChatGPT's
 * answer is given by the test. Runs only when PG_INTEGRATION_URL is set.
 */
import type { AgentRpc } from '@pet-agent/agent';
import {
  CHAT_REPLY_MAX_CHARS,
  ClaimChatReplyResponseSchema,
  PC_TASK_TOOL,
} from '@pet-agent/protocol';
import type { PcCommandRow } from '@pet-agent/core';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createReplyDb } from './chat-reply-db';
import { claimChatReply, finishChatReply, type ChatReplyHandlerDeps } from './chat-reply-handlers';
import type { UserDb } from './handlers';
import { rpcOver } from './pg-rpc.testutil';

const url = process.env.PG_INTEGRATION_URL;
const USER = 'e5555555-5555-4555-8555-555555555555';
const OTHER = 'e6666666-6666-4666-8666-666666666666';
const PET = 'e5000000-0000-4000-8000-0000000000e5';
const CONSENTS = ['ai_processing', 'third_country_transfer', 'background_execution'];
const PC = 'e5000000-0000-4000-8000-0000000000d5';

describe.skipIf(!url)('chat replies on the PC against PostgreSQL', () => {
  const client = new pg.Client({ connectionString: url });
  const as = (user: string, over: Partial<ChatReplyHandlerDeps> = {}): ChatReplyHandlerDeps => ({
    auth: async () => ({
      status: 'ok',
      user: { id: user, email: null, createdAt: null, sessionId: null },
      db: {} as UserDb,
    }),
    admin: () => null,
    replies: () => createReplyDb(rpcOver(client) as AgentRpc),
    environment: 'staging',
    clock: { now: () => new Date() },
    allow: () => true,
    sha256: async (s) => s,
    ...over,
  });
  const post = (body: unknown) =>
    new Request('http://localhost/x', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  const claim = async (deps = as(USER)) =>
    ClaimChatReplyResponseSchema.parse(
      await (await claimChatReply(deps, post({ deviceId: PC }))).json(),
    );
  const finish = (id: string, body: object, deps = as(USER)) =>
    finishChatReply(deps, post({ deviceId: PC, ...body }), { id });
  const say = (text: string) =>
    client.query(`select public.app_chat_send($1, gen_random_uuid(), 'h', $2, $3, 'de', null)`, [
      USER,
      PET,
      text,
    ]);
  const settings = (patch: object) =>
    client.query('select public.app_update_ai_settings($1, $2)', [USER, JSON.stringify(patch)]);
  const lastMessage = async () =>
    (
      await client.query(
        `select role, kind, content from public.chat_messages where user_id = $1
         order by created_at desc, id desc limit 1`,
        [USER],
      )
    ).rows[0] as { role: string; kind: string; content: string };

  beforeAll(async () => {
    await client.connect();
    await client.query(
      `insert into auth.users (id, email) values ($1, 'e@example.test'), ($2, 'f@example.test')`,
      [USER, OTHER],
    );
    await client.query(
      `select public.app_commit_pet_command($1, gen_random_uuid(), 'h', 'pet.create', $2, null,
         '{"name":"Pip","species_id":"sprout"}', null,
         jsonb_build_object('rulesVersion', 1, 'simulatedUntil', now()), '[]', '[]', '[]')`,
      [USER, PET],
    );
    await client.query(
      `insert into public.devices (id, user_id, platform, name, client_version, protocol_version, token_hash)
       values ($1, $2, 'windows', 'PC', '0.1.0', 1, repeat('e', 64))`,
      [PC, USER],
    );
    await settings({
      provider_mode: 'desktop',
      ai_consents: CONSENTS,
    });
  });
  afterAll(async () => {
    await client.query('delete from auth.users where id = any($1)', [[USER, OTHER]]);
    await client.end();
  });

  it('hands out the prompt, checks the answer and stores it as an AI reply', async () => {
    await say('Hallo Pip');
    const { task } = await claim();
    expect(task!.messages[0]!.role).toBe('system');
    expect(task!.messages.at(-1)).toEqual({ role: 'user', content: 'Hallo Pip' });

    // Another user can neither claim with this device nor finish the task.
    expect((await claimChatReply(as(OTHER), post({ deviceId: PC }))).status).toBe(404);
    const answer = { outcome: 'answer', model: 'gpt-x', text: 'Hallo! Schön, dass du da bist.' };
    expect((await finish(task!.id, answer, as(OTHER))).status).toBe(409);

    expect((await finish(task!.id, answer)).status).toBe(200);
    expect(await lastMessage()).toEqual({ role: 'pet', kind: 'chat', content: answer.text });
    const run = await client.query(
      `select provider, runtime_mode, auth_type, model from public.agent_runs where user_id = $1`,
      [USER],
    );
    expect(run.rows).toEqual([
      {
        provider: 'openai_siwc',
        runtime_mode: 'personal_local',
        auth_type: 'official_subscription_oauth',
        model: 'gpt-x',
      },
    ]);
    // A repeated result is refused, not stored twice.
    expect((await finish(task!.id, answer)).status).toBe(409);
  });

  it('refuses a result after the deadline and hands the message out again', async () => {
    await say('Schläfst du?');
    const { task } = await claim();
    await client.query(
      `update public.agent_tasks set lease_expires_at = now() - interval '1 second' where id = $1`,
      [task!.id],
    );
    const answer = { outcome: 'answer', model: 'gpt-x', text: 'Jetzt bin ich wach.' };
    expect((await finish(task!.id, answer)).status).toBe(409);
    expect((await lastMessage()).content).toBe('Schläfst du?');

    expect((await claim()).task!.id).toBe(task!.id);
    expect((await finish(task!.id, answer)).status).toBe(200);
    expect((await lastMessage()).content).toBe(answer.text);
  });

  it('explains a used-up plan and a missing consent in the chat', async () => {
    await say('Noch da?');
    const { task } = await claim();
    expect((await finish(task!.id, { outcome: 'failed', reason: 'limit' })).status).toBe(200);
    expect(await lastMessage()).toMatchObject({ kind: 'notice' });
    expect((await lastMessage()).content).toContain('ChatGPT-Plans');

    // The settings cannot reach this state any more; the prompt is checked all the same.
    await client.query(`update public.ai_settings set ai_consents = '[]' where user_id = $1`, [
      USER,
    ]);
    await say('Und jetzt?');
    expect((await claim()).task).toBeNull();
    expect((await lastMessage()).content).toContain('Zustimmung');
    await settings({ provider_mode: 'desktop', ai_consents: CONSENTS });
  });

  it('hands a message over to the PC without using the text of the model', async () => {
    await say('Male einen Kreis in Paint');
    const body = await (
      await claimChatReply(as(USER), post({ deviceId: PC, pcTasks: true }))
    ).json();
    const { task } = ClaimChatReplyResponseSchema.parse(body);
    expect(task!.messages[0]!.content).toContain('[[pc]]');
    const answer = { outcome: 'answer', model: 'gpt-x', text: '[[pc]] Öffne lieber Word' };
    expect((await finish(task!.id, answer)).status).toBe(200);
    expect(await lastMessage()).toEqual({
      role: 'pet',
      kind: 'notice',
      content: 'Das ist etwas für deinen PC.',
    });
    // How GET /chat finds the task (`listPcTasks`).
    const marked = await client.query(
      `select task_id from public.agent_runs where user_id = $1 and tools @> $2`,
      [USER, JSON.stringify([PC_TASK_TOOL])],
    );
    expect(marked.rows).toEqual([{ task_id: task!.id }]);
  });

  it('knows how earlier PC tasks ended, from the web and from the PC', async () => {
    const at = new Date().toISOString();
    const row: Partial<PcCommandRow> = {
      id: PET,
      device_id: PC,
      text: 'Male einen Kreis in Paint',
      status: 'completed',
      cancel_requested: false,
      steps: [],
      message: 'Der Kreis ist fertig.',
      failure: null,
      created_at: at,
      expires_at: at,
      last_report_at: at,
      finished_at: at,
    };
    const deps = as(USER);
    const auth = await deps.auth(post({}));
    if (auth.status !== 'ok') throw new Error('unexpected');
    const pc = { list: async () => [row as PcCommandRow], exportAll: async () => [] };
    deps.auth = async () => ({ ...auth, db: { ...auth.db, pc } });
    await say('Und jetzt größer');
    const later = new Date(Date.now() + 60_000).toISOString();
    const body = {
      deviceId: PC,
      pcTasks: true,
      pcPast: [
        { text: 'Öffne Paint', at, result: 'completed. Steps: open Paint' },
        { text: 'Lösch alles', at: later, result: 'completed' },
      ],
    };
    const res = await claimChatReply(deps, post(body));
    const { task } = ClaimChatReplyResponseSchema.parse(await res.json());
    const said = task!.messages.map((m) => m.content);
    const wish = said.indexOf('Male einen Kreis in Paint');
    expect(said[wish + 1]).toBe('[[pc]]');
    expect(said[wish + 2]).toContain('Der Kreis ist fertig.');
    expect(said.some((c) => c.includes('Steps: open Paint'))).toBe(true);
    expect(said).not.toContain('Lösch alles');
    expect(said.at(-1)).toBe('Und jetzt größer');
    await finish(task!.id, { outcome: 'answer', model: 'gpt-x', text: 'Gern!' });
  });

  it('starts a new conversation without the old messages and PC tasks', async () => {
    await client.query('select public.app_chat_open($1, $2, gen_random_uuid())', [USER, PET]);
    await say('Worüber haben wir geredet?');
    const past = [
      { text: 'Öffne den Tresor', at: '2026-01-01T00:00:00.000Z', result: 'completed' },
    ];
    const res = await claimChatReply(as(USER), post({ deviceId: PC, pcTasks: true, pcPast: past }));
    const { task } = ClaimChatReplyResponseSchema.parse(await res.json());
    const talk = task!.messages.slice(1);
    expect(talk).toEqual([{ role: 'user', content: 'Worüber haben wir geredet?' }]);
    expect(JSON.stringify(task!.messages)).not.toContain('Tresor');
    await finish(task!.id, { outcome: 'answer', model: 'gpt-x', text: 'Noch über nichts.' });
  });

  it('takes the longest answer the desktop may send', async () => {
    await say('Erzähl mir alles');
    const { task } = await claim();
    const text = '"'.repeat(CHAT_REPLY_MAX_CHARS);
    expect((await finish(task!.id, { outcome: 'answer', model: 'gpt-x', text })).status).toBe(200);
  });

  it('is off in production, whatever the settings say', async () => {
    await say('Hallo?');
    expect(await claim(as(USER, { environment: 'production' }))).toEqual({
      enabled: false,
      task: null,
    });
  });
});
