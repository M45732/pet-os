/**
 * Integration test: a web session and a PC talk through the handlers of ADR 0031 and the
 * real SQL functions. Runs only with PG_INTEGRATION_URL (scripts/db-integration.sh).
 */
import { createHash, randomUUID } from 'node:crypto';
import { encodeDeviceSecret, formatDeviceToken, type PcCommandRow } from '@pet-agent/core';
import {
  PcClaimResponseSchema,
  PcCommandResponseSchema,
  PcCommandsResponseSchema,
  PcReportResponseSchema,
  type PcReport,
} from '@pet-agent/protocol';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AiReadDb } from './ai-types';
import { createDevicesDb, type RpcClient } from './device-db';
import { registerDevice } from './device-handlers';
import type { AdminDb } from './handlers';
import { createPcAdminDb } from './pc-db';
import {
  answerPcCommand,
  cancelPcCommand,
  claimPcCommand,
  createPcCommand,
  listPcCommands,
  reportPcCommand,
  type PcHandlerDeps,
} from './pc-handlers';
import { rpcOver } from './pg-rpc.testutil';

const url = process.env.PG_INTEGRATION_URL;
const user = 'c9111111-1111-4111-8111-111111111111';
const web = 'c9000000-0000-4000-8000-00000000000e';
const pcSession = 'c9000000-0000-4000-8000-00000000000f';
const secret = encodeDeviceSecret(new Uint8Array(32).fill(9));

describe.skipIf(!url)('PC commands on PostgreSQL', () => {
  const client = new pg.Client({ connectionString: url });
  let session = web;
  let token = '';
  let deviceId = '';
  let mode = 'desktop';
  let conversation = { id: user, created_at: '2026-01-01' };
  const db = () => rpcOver(client) as RpcClient;
  const deps: PcHandlerDeps = {
    auth: async () => ({
      status: 'ok',
      user: { id: user, email: null, createdAt: null, sessionId: session },
      db: {
        getProfile: async () => null,
        listPrivacyPreferences: async () => [],
        listAuditLogs: async () => [],
        getPet: async () => null,
        listPetsForExport: async () => [],
        listPetActivities: async () => [],
        listPetExperience: async () => [],
        listEvents: async () => [],
        getPresenceSnapshot: async () => {
          throw new Error('unused');
        },
        listDevicesForExport: async () => [],
        listPresenceForExport: async () => [],
        ai: {
          getSettings: async () => ({
            provider_mode: mode,
            ai_consents: ['ai_processing', 'third_country_transfer', 'background_execution'],
          }),
          getPet: async () => ({ id: user, name: 'Pip', stage: 'baby' }),
          listConversations: async () => [conversation],
          // Newest first, as the real one.
          listChat: async (id: string) =>
            id === user
              ? [
                  {
                    role: 'user',
                    kind: 'chat',
                    content: 'Mein Hund heißt Bello',
                    created_at: '2026-01-01',
                  },
                ]
              : [],
        } as unknown as AiReadDb,
        pc: {
          list: async () => {
            const r = await client.query(
              'select to_jsonb(c) as row from public.pc_commands c where user_id = $1 order by created_at desc',
              [user],
            );
            return r.rows.map((x: { row: PcCommandRow }) => x.row);
          },
          exportAll: async () => [],
        },
      },
    }),
    admin: () => ({}) as AdminDb,
    devices: () => createDevicesDb(db()),
    pc: () => createPcAdminDb(db()),
    clock: { now: () => new Date() },
    allow: () => true,
    sha256: async (s) => createHash('sha256').update(s).digest('hex'),
    randomUuid: () => randomUUID(),
  };
  const post = (body: unknown, headers: Record<string, string> = {}) =>
    new Request('https://x.test/api', {
      method: 'POST',
      headers: { 'idempotency-key': randomUUID(), 'x-device-token': token, ...headers },
      body: JSON.stringify(body),
    });
  const send = (text: string) => createPcCommand(deps, post({ deviceId, text }));
  const sent = async (text: string) =>
    PcCommandResponseSchema.parse(await (await send(text)).json()).command;
  const claim = async () =>
    PcClaimResponseSchema.parse(await (await claimPcCommand(deps, post({}))).json()).command;
  const report = async (id: string, r: Partial<PcReport>) =>
    PcReportResponseSchema.parse(
      await (
        await reportPcCommand(
          deps,
          post({
            status: 'running',
            steps: [],
            question: null,
            message: null,
            failure: null,
            ...r,
          }),
          id,
        )
      ).json(),
    );
  const newest = async () =>
    PcCommandsResponseSchema.parse(await (await listPcCommands(deps, post({}))).json())
      .commands[0]!;
  const refusal = async (r: Response) => [
    r.status,
    ((await r.json()) as { error: { message: string } }).error.message,
  ];

  beforeAll(async () => {
    await client.connect();
    await client.query(`insert into auth.users (id, email) values ($1, 'pc@it.test')`, [user]);
    session = pcSession;
    const res = await registerDevice(
      deps,
      post({
        platform: 'windows',
        name: 'Desk',
        clientVersion: '0.1.0',
        protocolVersions: { min: 1, max: 1 },
        capabilities: ['render.pet', 'action.execute_approved_task'],
        secret,
      }),
    );
    deviceId = ((await res.json()) as { device: { id: string } }).device.id;
    token = formatDeviceToken(deviceId, secret);
    session = web;
  });
  afterAll(async () => {
    await client.query('delete from auth.users where id = $1', [user]);
    await client.end();
  });

  it('refuses until the PC allows it and is online', async () => {
    expect(await refusal(await send('Öffne Paint'))).toEqual([403, 'pc_remote_off']);
    await client.query('update public.device_permissions set granted = true where device_id = $1', [
      deviceId,
    ]);
    expect(await refusal(await send('Öffne Paint'))).toEqual([409, 'pc_offline']);
    await client.query('update public.devices set last_seen_at = now() where id = $1', [deviceId]);
    session = pcSession;
    expect(await refusal(await send('Öffne Paint'))).toEqual([403, 'pc_own_session']);
    session = web;
  });

  it('runs a command with a question that the browser answers', async () => {
    const { id } = await sent('Öffne Paint');
    expect(await refusal(await send('Öffne Word'))).toEqual([409, 'pc_busy']);
    expect(await claim()).toEqual({
      id,
      browser: web,
      text: 'Öffne Paint',
      plan: [{ type: 'open', app: 'Paint' }],
      context: 'User: Mein Hund heißt Bello',
    });
    expect(await claim()).toBeNull();

    const question = { id: randomUUID(), text: 'Darf dein Pet „Paint“ öffnen?' };
    const action = { type: 'open' as const, app: 'Paint' };
    expect(await report(id, { question, steps: [{ action, state: { kind: 'running' } }] })).toEqual(
      { stop: false, answer: null },
    );
    expect((await newest()).question).toMatchObject(question);
    const yes = () => answerPcCommand(deps, post({ questionId: question.id, approve: true }), id);
    session = 'c9000000-0000-4000-8000-00000000000d';
    expect(await refusal(await yes())).toEqual([403, 'pc_other_browser']);
    session = web;
    expect((await yes()).status).toBe(200);
    expect(await refusal(await yes())).toEqual([409, 'pc_question_closed']);
    expect((await newest()).question).toBeNull();
    expect((await report(id, { question })).answer).toBe(true);
    await report(id, {
      status: 'completed',
      steps: [{ action, state: { kind: 'done', outcome: 'opened' } }],
    });
    expect(await newest()).toMatchObject({ status: 'completed', question: null });
  });

  it('leaves free sentences to ChatGPT on the PC and stops on request', async () => {
    const { id } = await sent('Male mir etwas Schönes');
    const command = await claim();
    expect(command?.plan).toBeNull();
    // What was said and done before, but not the command itself (ADR 0037).
    expect(command?.context).toBe(
      'User: Mein Hund heißt Bello\nUser: Öffne Paint\nResult on the PC: completed. Steps: open Paint',
    );
    expect((await cancelPcCommand(deps, post({}), id)).status).toBe(200);
    expect(await newest()).toMatchObject({ status: 'running', stopping: true });
    expect((await report(id, {})).stop).toBe(true);
    const action = { type: 'tool' as const, server: 'files', tool: 'read_file' };
    const steps = [{ action, state: { kind: 'failed' as const, failure: 'mcp_failed' as const } }];
    await report(id, { status: 'cancelled', steps });
    expect(await newest()).toMatchObject({ status: 'cancelled', steps });
  });

  it('gives each PC its own rate limit', async () => {
    const keys: string[] = [];
    const limited: PcHandlerDeps = { ...deps, allow: (key) => keys.push(key) === 0 };
    expect((await claimPcCommand(limited, post({}))).status).toBe(429);
    expect(keys).toEqual([`pc:${user}:${deviceId}`]);
  });

  it('keeps the chat to itself unless ChatGPT also writes the chat replies', async () => {
    mode = 'managed';
    const { id } = await sent('Und noch eins');
    const context = (await claim())?.context;
    expect(context).toContain('Öffne Paint');
    expect(context).not.toContain('Bello');
    await report(id, { status: 'completed' });
    mode = 'desktop';
  });

  it('tells a task of a new conversation nothing of the old one', async () => {
    const before = conversation;
    conversation = { id: randomUUID(), created_at: new Date().toISOString() };
    const first = await sent('Male einen Baum');
    expect((await claim())?.context).toBeNull();
    await report(first.id, { status: 'completed' });
    const second = await sent('Und jetzt ein Haus');
    expect((await claim())?.context).toBe('User: Male einen Baum\nResult on the PC: completed');
    await report(second.id, { status: 'completed' });
    conversation = before;
  });

  it('keeps a task where it was said, also when another conversation is open by then', async () => {
    const said = randomUUID();
    const res = await createPcCommand(
      deps,
      post({ deviceId, text: 'Male einen Fluss', conversationId: said }),
    );
    expect(res.status).toBe(201);
    const { command } = PcCommandResponseSchema.parse(await res.json());
    expect(command.conversationId).toBe(said);
    expect((await claim())?.context).toBeNull();
    await report(command.id, { status: 'completed' });
  });

  it('refuses a wrong device token and malformed reports', async () => {
    const { id } = await sent('Pausiere die Musik');
    const bad = formatDeviceToken(deviceId, encodeDeviceSecret(new Uint8Array(32)));
    expect(await refusal(await claimPcCommand(deps, post({}, { 'x-device-token': bad })))).toEqual([
      403,
      'device_unknown',
    ]);
    expect((await reportPcCommand(deps, post({ status: 'pending' }), id)).status).toBe(400);
    await cancelPcCommand(deps, post({}), id);
    expect(await claim()).toBeNull();
  });
});
