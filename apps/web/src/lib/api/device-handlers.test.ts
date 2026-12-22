import {
  encodeDeviceSecret,
  formatDeviceToken,
  type DeviceRow,
  type PresenceRow,
  type PresenceSnapshot,
} from '@pet-agent/core';
import {
  DevicesResponseSchema,
  HeartbeatResponseSchema,
  PresenceResponseSchema,
  PRESENCE_TIMING,
} from '@pet-agent/protocol';
import { describe, expect, it, vi } from 'vitest';
import {
  heartbeat,
  listDevices,
  registerDevice,
  revokeDevice,
  selectPresence,
  updateDevice,
  type DeviceAdminDb,
  type DeviceHandlerDeps,
} from './device-handlers';
import type { AdminDb } from './handlers';

const userId = '0b0e7c3e-5d1f-4a43-9a6c-1f3a3f3b2a11';
const petId = '7b0c1f7e-2a4c-4f7e-9b1a-3f2d1c0b9a88';
const sessionId = '3c2b1a00-0000-4000-8000-000000000001';
const ids = ['d0000000-0000-4000-8000-00000000000a', 'd0000000-0000-4000-8000-00000000000b'];
const secretA = encodeDeviceSecret(new Uint8Array(32).fill(1));
const secretB = encodeDeviceSecret(new Uint8Array(32).fill(2));
const idem = (n: number) => `9a000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** In-memory stand-in for the phase 4 SQL functions (same rules, see 40_phase4_devices.sql). */
function fakeDevicesDb(clock: { now(): Date }) {
  const devices: (DeviceRow & { token_hash: string; last_seq: number; session: string | null })[] =
    [];
  let caps: PresenceSnapshot['capabilities'] = [];
  let perms: PresenceSnapshot['permissions'] = [];
  let presence: PresenceRow | null = null;
  const stored = new Map<string, { hash: string; command: string; response: unknown }>();
  const snapshot = (): PresenceSnapshot => ({
    devices: devices.map(({ token_hash: _t, last_seq: _s, session: _x, ...d }) => ({ ...d })),
    capabilities: [...caps],
    permissions: [...perms],
    petId,
    presence: presence ? { ...presence } : null,
  });
  const replay = (key: string, hash: string, command: string) => {
    const s = stored.get(key);
    if (!s) return null;
    if (s.hash !== hash || s.command !== command) return 'conflict' as const;
    return s.response;
  };
  const admin: DeviceAdminDb = {
    presenceSnapshot: vi.fn(async () => snapshot()),
    registerDevice: vi.fn<DeviceAdminDb['registerDevice']>(
      async (_u, key, hash, plan, tokenHash, session) => {
        const r = replay(key, hash, 'device.register');
        if (r === 'conflict') return { ok: false as const, reason: 'conflict' as const };
        if (r) return { ok: true as const, device: r as DeviceRow, replayed: true };
        if (devices.length >= 20) return { ok: false as const, reason: 'limit' as const };
        const row = {
          id: plan.deviceId,
          user_id: userId,
          platform: plan.platform,
          name: plan.name,
          client_version: plan.clientVersion,
          protocol_version: plan.protocolVersion,
          status: 'active',
          priority: 50,
          foreground: false,
          last_seen_at: null,
          last_activity_at: null,
          created_at: clock.now().toISOString(),
        };
        devices.push({ ...row, token_hash: tokenHash, last_seq: 0, session });
        caps.push(...plan.capabilities.map((c) => ({ device_id: row.id, capability: c })));
        perms.push(...plan.permissions.map((p) => ({ device_id: row.id, ...p })));
        stored.set(key, { hash, command: 'device.register', response: row });
        return { ok: true as const, device: row, replayed: false };
      },
    ),
    heartbeat: vi.fn(async (_u, deviceId, tokenHash, beat) => {
      const d = devices.find((x) => x.id === deviceId);
      if (!d || d.token_hash !== tokenHash)
        return { ok: false as const, reason: 'unauthorised' as const };
      if (beat.seq <= d.last_seq) return { ok: false as const, reason: 'replayed' as const };
      const now = clock.now().toISOString();
      Object.assign(d, {
        last_seq: beat.seq,
        foreground: beat.foreground,
        last_seen_at: now,
        last_activity_at: beat.userActive ? now : d.last_activity_at,
      });
      return { ok: true as const, snapshot: snapshot(), now };
    }),
    commitPresence: vi.fn(async (_u, pet, expected, state, command) => {
      if (command) {
        const r = replay(command.key, command.requestHash, 'presence.select');
        if (r === 'conflict') return { ok: false as const, reason: 'conflict' as const };
        if (r) return { ok: true as const, presence: r as PresenceRow, replayed: true };
      }
      if ((presence?.version ?? 0) !== expected)
        return { ok: false as const, reason: 'stale' as const };
      presence = {
        pet_id: pet,
        primary_device_id: state.primaryDeviceId,
        manual_device_id: state.manualDeviceId,
        reason: state.reason,
        since: state.since,
        version: state.version,
        last_transition: state.lastTransition,
      };
      if (command) {
        stored.set(command.key, {
          hash: command.requestHash,
          command: 'presence.select',
          response: presence,
        });
      }
      return { ok: true as const, presence, replayed: false };
    }),
    lookupStored: vi.fn(async (_u, key, hash, command) => {
      const r = replay(key, hash, command);
      if (r === 'conflict') return { status: 'conflict' as const };
      return r ? { status: 'replay' as const, response: r } : { status: 'none' as const };
    }),
    updateDevice: vi.fn(async (_u, key, hash, deviceId, plan) => {
      const r = replay(key, hash, 'device.update');
      if (r === 'conflict') return { ok: false as const, reason: 'conflict' as const };
      if (r) return { ok: true as const, device: r as DeviceRow, replayed: true };
      const d = devices.find((x) => x.id === deviceId);
      if (!d) return { ok: false as const, reason: 'not_found' as const };
      Object.assign(d, plan.patch);
      for (const p of plan.permissions) {
        perms = perms.filter((x) => !(x.device_id === deviceId && x.permission === p.permission));
        perms.push({ device_id: deviceId, ...p });
      }
      stored.set(key, { hash, command: 'device.update', response: { ...d } });
      return { ok: true as const, device: { ...d }, replayed: false };
    }),
    revokeDevice: vi.fn(async (_u, key, hash, deviceId) => {
      const r = replay(key, hash, 'device.revoke');
      if (r === 'conflict') return { ok: false as const, reason: 'conflict' as const };
      if (r) return { ok: true as const, replayed: true };
      const i = devices.findIndex((x) => x.id === deviceId);
      if (i < 0) return { ok: false as const, reason: 'not_found' as const };
      devices.splice(i, 1);
      caps = caps.filter((c) => c.device_id !== deviceId);
      perms = perms.filter((p) => p.device_id !== deviceId);
      const p: PresenceRow | null = presence;
      if (p && p.primary_device_id === deviceId) p.primary_device_id = null;
      if (p && p.manual_device_id === deviceId) p.manual_device_id = null;
      stored.set(key, { hash, command: 'device.revoke', response: true });
      return { ok: true as const, replayed: false };
    }),
  };
  return { admin, devices, getPresence: () => presence };
}

function setup(start = '2026-12-19T10:00:00Z') {
  let t = Date.parse(start);
  const clock = { now: () => new Date(t) };
  const db = fakeDevicesDb(clock);
  let next = 0;
  const deps: DeviceHandlerDeps = {
    auth: async () => ({
      status: 'ok',
      user: { id: userId, email: null, createdAt: null, sessionId },
      db: {
        getProfile: async () => null,
        listPrivacyPreferences: async () => [],
        listAuditLogs: async () => [],
        getPet: async () => null,
        listPetsForExport: async () => [],
        listPetActivities: async () => [],
        listPetExperience: async () => [],
        listEvents: async () => [],
        getPresenceSnapshot: () => db.admin.presenceSnapshot(userId),
        listDevicesForExport: async () => [],
        listPresenceForExport: async () => [],
      },
    }),
    admin: () => ({}) as AdminDb,
    devices: () => db.admin,
    clock,
    allow: () => true,
    sha256: async (s) => `h:${s}`,
    randomUuid: () => ids[next++ % ids.length]!,
  };
  return { deps, db, advance: (ms: number) => (t += ms) };
}

const request = (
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

const registration = (secret: string, platform = 'windows') => ({
  platform,
  name: platform === 'windows' ? 'Desk' : 'Phone',
  clientVersion: '0.1.0',
  protocolVersions: { min: 1, max: 2 },
  capabilities: ['render.pet', 'render.overlay', 'sensor.device_activity'],
  secret,
});

async function register(deps: DeviceHandlerDeps, n: number, secret: string, platform?: string) {
  return registerDevice(
    deps,
    request('/devices', 'POST', registration(secret, platform), { 'idempotency-key': idem(n) }),
  );
}

let seqs = new Map<string, number>();
async function beat(
  deps: DeviceHandlerDeps,
  deviceId: string,
  secret: string,
  signals: {
    foreground: boolean;
    userActive: boolean;
    activeAgoMs?: number;
    capabilities?: string[];
  },
) {
  const seq = (seqs.get(deviceId) ?? 0) + 1;
  seqs.set(deviceId, seq);
  return heartbeat(
    deps,
    request(
      '/devices/heartbeat',
      'POST',
      { seq, protocolVersion: 1, ...signals },
      { 'x-device-token': formatDeviceToken(deviceId, secret) },
    ),
  );
}

describe('device registration', () => {
  it('registers with hashed secret, negotiated protocol and session id', async () => {
    const { deps, db } = setup();
    const res = await register(deps, 1, secretA);
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body).toMatchObject({ protocolVersion: 1, replayed: false, device: { id: ids[0] } });
    expect(body.device.permissions).toEqual({
      'render.pet': true,
      'render.overlay': true,
      'sensor.device_activity': false,
    });
    expect(JSON.stringify(body)).not.toContain(secretA);
    expect(db.admin.registerDevice).toHaveBeenCalledWith(
      userId,
      idem(1),
      expect.any(String),
      expect.objectContaining({ deviceId: ids[0], protocolVersion: 1 }),
      `h:${secretA}`,
      sessionId,
    );
    const again = await register(deps, 1, secretA);
    expect(again.status).toBe(200);
    expect((await again.json()).replayed).toBe(true);
  });

  it('rejects missing keys, bad bodies and unsupported protocols', async () => {
    const { deps } = setup();
    expect(
      (await registerDevice(deps, request('/devices', 'POST', registration(secretA)))).status,
    ).toBe(400);
    expect(
      (
        await registerDevice(
          deps,
          request(
            '/devices',
            'POST',
            { ...registration(secretA), secret: 'short' },
            { 'idempotency-key': idem(1) },
          ),
        )
      ).status,
    ).toBe(400);
    const res = await registerDevice(
      deps,
      request(
        '/devices',
        'POST',
        { ...registration(secretA), protocolVersions: { min: 5, max: 6 } },
        { 'idempotency-key': idem(2) },
      ),
    );
    expect(res.status).toBe(426);
  });
});

describe('heartbeats and presence', () => {
  it('first beat makes the device primary; a more engaged device takes over', async () => {
    seqs = new Map();
    const { deps, db, advance } = setup();
    await register(deps, 1, secretA);
    await register(deps, 2, secretB, 'android');

    let res = await beat(deps, ids[0]!, secretA, { foreground: true, userActive: false });
    expect(res.status).toBe(200);
    // The current auth session is recorded with every beat (unpair ends it after a re-login).
    expect(db.admin.heartbeat).toHaveBeenLastCalledWith(
      userId,
      ids[0],
      `h:${secretA}`,
      expect.objectContaining({ foreground: true }),
      sessionId,
    );
    let body = HeartbeatResponseSchema.parse(await res.json());
    expect(body.device.role).toBe('primary');
    expect(vi.mocked(db.admin.heartbeat).mock.lastCall?.[3]).not.toHaveProperty('capabilities');
    expect(body.presence).toMatchObject({
      primaryDeviceId: ids[0],
      reason: 'first_device',
      version: 1,
    });
    expect(body.nextHeartbeatMs).toBe(PRESENCE_TIMING.heartbeatIntervalMs);

    advance(5_000);
    res = await beat(deps, ids[1]!, secretB, { foreground: true, userActive: true });
    body = HeartbeatResponseSchema.parse(await res.json());
    expect(body.device.role).toBe('primary');
    expect(body.presence.lastTransition).toMatchObject({
      fromDeviceId: ids[0],
      toDeviceId: ids[1],
    });
    expect(db.getPresence()?.version).toBe(2);

    // The PC learns about it on its next beat.
    res = await beat(deps, ids[0]!, secretA, { foreground: true, userActive: false });
    expect(HeartbeatResponseSchema.parse(await res.json()).device.role).toBe('secondary');

    const list = DevicesResponseSchema.parse(
      await (await listDevices(deps, request('/devices', 'GET'))).json(),
    );
    expect(list.devices.map((d) => d.role)).toEqual(['secondary', 'primary']);
  });

  it('rejects unknown tokens, replayed sequence numbers and unsupported protocols', async () => {
    seqs = new Map();
    const { deps } = setup();
    await register(deps, 1, secretA);
    const send = (seq: number, token: string | null, protocolVersion = 1) =>
      heartbeat(
        deps,
        request(
          '/devices/heartbeat',
          'POST',
          { seq, protocolVersion, foreground: true, userActive: true },
          token ? { 'x-device-token': token } : {},
        ),
      );
    expect((await send(1, null)).status).toBe(403);
    expect((await send(1, formatDeviceToken(ids[0]!, secretB))).status).toBe(403);
    expect((await send(1, formatDeviceToken(ids[0]!, secretA))).status).toBe(200);
    const replayed = await send(1, formatDeviceToken(ids[0]!, secretA));
    expect(replayed.status).toBe(409);
    expect((await replayed.json()).error.message).toBe('heartbeat_replayed');
    expect((await send(2, formatDeviceToken(ids[0]!, secretA), 9)).status).toBe(426);
  });

  it("passes the app's capabilities on and rejects invalid lists", async () => {
    seqs = new Map();
    const { deps, db } = setup();
    await register(deps, 1, secretA, 'android');
    const caps = ['render.pet', 'render.widget', 'render.overlay', 'sensor.notifications'];
    const res = await beat(deps, ids[0]!, secretA, {
      foreground: true,
      userActive: true,
      capabilities: caps,
    });
    expect(res.status).toBe(200);
    expect(vi.mocked(db.admin.heartbeat).mock.lastCall?.[3]).toMatchObject({ capabilities: caps });
    for (const bad of [['render.pet', 'render.pet'], ['screen.read']]) {
      const r = await beat(deps, ids[0]!, secretA, {
        foreground: true,
        userActive: true,
        capabilities: bad,
      });
      expect(r.status).toBe(400);
    }
  });

  it('passes the measured activity age, only while active', async () => {
    seqs = new Map();
    const { deps, db } = setup();
    await register(deps, 1, secretA);
    await beat(deps, ids[0]!, secretA, { foreground: true, userActive: true, activeAgoMs: 45_000 });
    expect(vi.mocked(db.admin.heartbeat).mock.lastCall?.[3]).toMatchObject({ activeAgoMs: 45_000 });
    await beat(deps, ids[0]!, secretA, { foreground: true, userActive: false, activeAgoMs: 1 });
    expect(vi.mocked(db.admin.heartbeat).mock.lastCall?.[3]).toMatchObject({ activeAgoMs: null });
    const tooOld = await beat(deps, ids[0]!, secretA, {
      foreground: true,
      userActive: true,
      activeAgoMs: PRESENCE_TIMING.activityWindowMs + 1,
    });
    expect(tooOld.status).toBe(400);
  });

  it('retries a lost presence race', async () => {
    seqs = new Map();
    const { deps, db } = setup();
    await register(deps, 1, secretA);
    const real = db.admin.commitPresence;
    db.admin.commitPresence = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, reason: 'stale' })
      .mockImplementation(real);
    const res = await beat(deps, ids[0]!, secretA, { foreground: true, userActive: true });
    expect(res.status).toBe(200);
    expect(db.admin.commitPresence).toHaveBeenCalledTimes(2);
  });
});

describe('manual choice, update and unpair', () => {
  it('pins the pet to a device, replays, and refuses offline devices', async () => {
    seqs = new Map();
    const { deps, advance } = setup();
    await register(deps, 1, secretA);
    await register(deps, 2, secretB, 'android');
    await beat(deps, ids[0]!, secretA, { foreground: true, userActive: true });
    await beat(deps, ids[1]!, secretB, { foreground: false, userActive: false });

    const put = (n: number, deviceId: string | null) =>
      selectPresence(
        deps,
        request('/presence', 'PUT', { deviceId }, { 'idempotency-key': idem(n) }),
      );
    let res = await put(10, ids[1]!);
    expect(res.status).toBe(200);
    let body = PresenceResponseSchema.parse(await res.json());
    expect(body.presence).toMatchObject({
      primaryDeviceId: ids[1],
      mode: 'manual',
      reason: 'manual',
    });
    res = await put(10, ids[1]!);
    expect((await res.json()).replayed).toBe(true);

    advance(PRESENCE_TIMING.onlineTtlMs + 1);
    await beat(deps, ids[0]!, secretA, { foreground: true, userActive: true });
    res = await put(11, ids[1]!);
    expect(res.status).toBe(409);
    expect((await res.json()).error.message).toBe('device_unavailable');

    res = await put(12, null);
    body = PresenceResponseSchema.parse(await res.json());
    expect(body.presence).toMatchObject({ mode: 'auto', primaryDeviceId: ids[0] });
    expect((await put(13, '00000000-0000-4000-8000-000000000999')).status).toBe(404);
  });

  it('disabling the primary moves the pet; permissions need a reported capability', async () => {
    seqs = new Map();
    const { deps, db } = setup();
    await register(deps, 1, secretA);
    await register(deps, 2, secretB, 'android');
    await beat(deps, ids[0]!, secretA, { foreground: true, userActive: true });
    await beat(deps, ids[1]!, secretB, { foreground: false, userActive: false });
    expect(db.getPresence()?.primary_device_id).toBe(ids[0]);

    const patch = (n: number, id: string, body: unknown) =>
      updateDevice(
        deps,
        request(`/devices/${id}`, 'PATCH', body, { 'idempotency-key': idem(n) }),
        id,
      );
    let res = await patch(20, ids[0]!, { enabled: false, name: 'Old PC' });
    expect(res.status).toBe(200);
    expect((await res.json()).device).toMatchObject({
      status: 'disabled',
      name: 'Old PC',
      role: 'secondary',
    });
    expect(db.getPresence()?.primary_device_id).toBe(ids[1]);

    res = await patch(21, ids[1]!, { permissions: { 'input.voice': true } });
    expect(res.status).toBe(400);
    res = await patch(22, ids[1]!, { permissions: { 'sensor.device_activity': true } });
    expect((await res.json()).device.permissions['sensor.device_activity']).toBe(true);
    expect((await patch(23, 'not-a-uuid', { priority: 1 })).status).toBe(404);
    expect((await patch(24, ids[1]!, {})).status).toBe(400);
  });

  it('unpairing removes the device and its body', async () => {
    seqs = new Map();
    const { deps, db } = setup();
    await register(deps, 1, secretA);
    await beat(deps, ids[0]!, secretA, { foreground: true, userActive: true });
    const del = (n: number, id: string) =>
      revokeDevice(
        deps,
        request(`/devices/${id}`, 'DELETE', undefined, { 'idempotency-key': idem(n) }),
        id,
      );
    expect(
      (await revokeDevice(deps, request(`/devices/${ids[0]}`, 'DELETE'), ids[0]!)).status,
    ).toBe(400);
    const res = await del(30, ids[0]!);
    expect(await res.json()).toEqual({ revoked: true, deviceId: ids[0], replayed: false });
    expect(db.devices).toHaveLength(0);
    expect(db.getPresence()).toMatchObject({ primary_device_id: null });
    expect((await del(31, ids[0]!)).status).toBe(404);
    expect(
      (await beat(deps, ids[0]!, secretA, { foreground: true, userActive: true })).status,
    ).toBe(403);
  });
});
