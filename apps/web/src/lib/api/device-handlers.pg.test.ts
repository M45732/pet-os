/**
 * Integration test: device handlers + createDevicesDb against the real SQL
 * functions on PostgreSQL (phase 4 migration), with RLS reads as the user.
 * Runs only when PG_INTEGRATION_URL points at a database prepared by
 * scripts/db-integration.sh; skipped otherwise.
 */
import { createHash, randomUUID } from 'node:crypto';
import { encodeDeviceSecret, formatDeviceToken, type PresenceSnapshot } from '@pet-agent/core';
import { DevicesResponseSchema, HeartbeatResponseSchema } from '@pet-agent/protocol';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDevicesDb, type RpcClient } from './device-db';
import {
  heartbeat,
  listDevices,
  registerDevice,
  revokeDevice,
  selectPresence,
  type DeviceHandlerDeps,
} from './device-handlers';
import type { AdminDb } from './handlers';

const url = process.env.PG_INTEGRATION_URL;
const userA = 'a1111111-1111-4111-8111-111111111111';
const userB = 'b2222222-2222-4222-8222-222222222222';
const petA = 'a1000000-0000-4000-8000-0000000000a1';

/** Minimal stand-in for supabase-js `rpc` on a pg connection, as service_role. */
function rpcOver(client: pg.Client): RpcClient {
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
        return { data: null, error: { code: (e as { code?: string }).code ?? 'XX000' } };
      } finally {
        await client.query('reset role');
      }
    }) as unknown as RpcClient['rpc'],
  };
}

/** RLS read of the snapshot as the user, like deps.ts does through PostgREST. */
async function readAsUser(client: pg.Client, userId: string): Promise<PresenceSnapshot> {
  await client.query('begin');
  try {
    await client.query(`select set_config('request.jwt.claim.sub', $1, true)`, [userId]);
    await client.query(`select set_config('request.jwt.claim.role', 'authenticated', true)`);
    await client.query('set local role authenticated');
    const devices = await client.query(
      `select id, user_id, platform, name, client_version, protocol_version, status, priority,
              foreground, last_seen_at::text, last_activity_at::text, created_at::text
       from public.devices order by created_at, id`,
    );
    const caps = await client.query('select device_id, capability from public.device_capabilities');
    const perms = await client.query(
      'select device_id, permission, granted from public.device_permissions',
    );
    const pet = await client.query('select id from public.pets order by created_at limit 1');
    const presence = await client.query(
      `select pet_id, primary_device_id, manual_device_id, reason, since::text, version::int,
              last_transition
       from public.presence_sessions`,
    );
    return {
      devices: devices.rows,
      capabilities: caps.rows,
      permissions: perms.rows,
      petId: pet.rows[0]?.id ?? null,
      presence: presence.rows[0] ?? null,
    };
  } finally {
    await client.query('rollback');
  }
}

describe.skipIf(!url)('device handlers on PostgreSQL', () => {
  const client = new pg.Client({ connectionString: url });
  let currentUser = userA;
  let n = 0;
  const deps: DeviceHandlerDeps = {
    auth: async () => ({
      status: 'ok',
      user: { id: currentUser, email: null, createdAt: null, sessionId: null },
      db: {
        getProfile: async () => null,
        listPrivacyPreferences: async () => [],
        listAuditLogs: async () => [],
        getPet: async () => null,
        listPetsForExport: async () => [],
        listPetActivities: async () => [],
        listPetExperience: async () => [],
        listEvents: async () => [],
        getPresenceSnapshot: () => readAsUser(client, currentUser),
        listDevicesForExport: async () => [],
        listPresenceForExport: async () => [],
      },
    }),
    admin: () => ({}) as AdminDb,
    devices: () => createDevicesDb(rpcOver(client)),
    clock: { now: () => new Date() },
    allow: () => true,
    sha256: async (s) => createHash('sha256').update(s).digest('hex'),
    randomUuid: () => randomUUID(),
  };
  const key = () => `c0000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
  const req = (
    path: string,
    method: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ) =>
    new Request(`https://x.test/api/v1${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });

  beforeAll(async () => {
    await client.connect();
    await client.query(
      `insert into auth.users (id, email) values ($1, 'a@it.test'), ($2, 'b@it.test')`,
      [userA, userB],
    );
    await client.query(
      `select public.app_commit_pet_command($1, gen_random_uuid(), 'h', 'pet.create', $2, null,
        '{"name":"Ito","species_id":"sprout"}', null,
        jsonb_build_object('rulesVersion', 1, 'simulatedUntil', now()), '[]', '[]', '[]')`,
      [userA, petA],
    );
  });
  afterAll(async () => {
    await client.query('delete from auth.users where id in ($1, $2)', [userA, userB]);
    await client.end();
  });

  it('registers, beats, moves the pet, pins it and unpairs, all through SQL', async () => {
    const secrets = [1, 2].map((b) => encodeDeviceSecret(new Uint8Array(32).fill(b)));
    const ids: string[] = [];
    for (const [i, secret] of secrets.entries()) {
      const res = await registerDevice(
        deps,
        req(
          '/devices',
          'POST',
          {
            platform: i === 0 ? 'windows' : 'android',
            name: i === 0 ? 'Desk' : 'Phone',
            clientVersion: '0.1.0',
            protocolVersions: { min: 1, max: 1 },
            capabilities: ['render.pet'],
            secret,
          },
          { 'idempotency-key': key() },
        ),
      );
      expect(res.status).toBe(201);
      ids.push((await res.json()).device.id);
    }
    const beat = (i: number, seq: number, userActive: boolean) =>
      heartbeat(
        deps,
        req(
          '/devices/heartbeat',
          'POST',
          { seq, protocolVersion: 1, foreground: true, userActive },
          { 'x-device-token': formatDeviceToken(ids[i]!, secrets[i]!) },
        ),
      );

    let res = await beat(0, 1, false);
    expect(res.status).toBe(200);
    expect(HeartbeatResponseSchema.parse(await res.json()).device.role).toBe('primary');
    res = await beat(1, 1, true);
    const body = HeartbeatResponseSchema.parse(await res.json());
    expect(body.device.role).toBe('primary');
    expect(body.presence).toMatchObject({ reason: 'more_active', version: 2 });
    expect((await beat(1, 1, true)).status).toBe(409);

    // Phase 6: an app update reports new capabilities with its heartbeat.
    res = await heartbeat(
      deps,
      req(
        '/devices/heartbeat',
        'POST',
        {
          seq: 5,
          protocolVersion: 1,
          foreground: true,
          userActive: true,
          capabilities: ['render.pet', 'render.widget', 'sensor.notifications'],
        },
        { 'x-device-token': formatDeviceToken(ids[1]!, secrets[1]!) },
      ),
    );
    expect(res.status).toBe(200);
    const synced = await client.query(
      `select c.capability, p.granted from device_capabilities c
         join device_permissions p on p.device_id = c.device_id and p.permission = c.capability
        where c.device_id = $1 order by c.capability`,
      [ids[1]],
    );
    expect(synced.rows).toEqual([
      { capability: 'render.pet', granted: true },
      { capability: 'render.widget', granted: true },
      { capability: 'sensor.notifications', granted: false },
    ]);

    const event = await client.query(
      `select payload from realtime.messages where topic = $1 and event = 'device.presence.changed'
       order by id desc limit 1`,
      [`pet:${petA}`],
    );
    expect(event.rows[0].payload).toMatchObject({ presenceVersion: 2, stateVersion: 0 });

    res = await selectPresence(
      deps,
      req('/presence', 'PUT', { deviceId: ids[0] }, { 'idempotency-key': key() }),
    );
    expect(res.status).toBe(200);
    expect((await res.json()).presence).toMatchObject({ primaryDeviceId: ids[0], mode: 'manual' });

    const list = DevicesResponseSchema.parse(
      await (await listDevices(deps, req('/devices', 'GET'))).json(),
    );
    expect(list.devices.map((d) => d.role).sort()).toEqual(['primary', 'secondary']);

    // Another user sees nothing and cannot beat for A's device.
    currentUser = userB;
    const other = DevicesResponseSchema.parse(
      await (await listDevices(deps, req('/devices', 'GET'))).json(),
    );
    expect(other.devices).toHaveLength(0);
    expect((await beat(0, 50, true)).status).toBe(403);
    currentUser = userA;

    res = await revokeDevice(
      deps,
      req(`/devices/${ids[0]}`, 'DELETE', undefined, { 'idempotency-key': key() }),
      ids[0]!,
    );
    expect(res.status).toBe(200);
    expect((await beat(0, 99, true)).status).toBe(403);
    const after = DevicesResponseSchema.parse(
      await (await listDevices(deps, req('/devices', 'GET'))).json(),
    );
    expect(after.presence).toMatchObject({ primaryDeviceId: ids[1], mode: 'auto' });
  });
});
