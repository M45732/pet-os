import { describe, expect, it, vi } from 'vitest';
import {
  createDevicePairingCode,
  getBodyState,
  pairBody,
  type BodyAdminDb,
  type BodyHandlerDeps,
} from './body-handlers';
import type { DeviceAdminDb } from './device-handlers';
import type { UserDb } from './handlers';

const USER = '0b0e7c3e-5d1f-4a43-9a6c-1f3a3f3b2a11';
const DEVICE = '2b0e7c3e-5d1f-4a43-9a6c-1f3a3f3b2a22';
const SECRET = 'a'.repeat(43);

function setup(bodies: Partial<BodyAdminDb> = {}, devices: Partial<DeviceAdminDb> = {}) {
  const body: BodyAdminDb = {
    createPairingCode: vi.fn(async () => 'ok' as const),
    pair: vi.fn(async () => ({
      ok: true as const,
      deviceId: DEVICE,
      userId: USER,
      protocolVersion: 1,
    })),
    owner: vi.fn(async () => USER),
    getPet: vi.fn(async () => null),
    awayOnAdventure: vi.fn(async () => false),
    ...bodies,
  };
  const deps: BodyHandlerDeps = {
    auth: async () => ({
      status: 'ok',
      user: { id: USER, email: null, createdAt: null },
      db: {} as UserDb,
    }),
    admin: () => null,
    clock: { now: () => new Date('2026-12-20T12:00:00Z') },
    allow: () => true,
    sha256: async (s) => `h(${s})`,
    randomUuid: () => DEVICE,
    randomBytes: (n) => Uint8Array.from({ length: n }, (_, i) => i),
    devices: () => devices as DeviceAdminDb,
    bodies: () => body,
  };
  return { deps, body };
}

const pairRequest = (over: object = {}) =>
  new Request('http://localhost/x', {
    method: 'POST',
    body: JSON.stringify({
      code: 'abcde-fghjk',
      name: 'Shelf body',
      clientVersion: '0.1.0',
      protocolVersions: { min: 1, max: 1 },
      capabilities: ['render.pet', 'sensor.device_activity'],
      secret: SECRET,
      ...over,
    }),
  });

describe('body handlers', () => {
  it('creates a 10-character pairing code and stores only its hash', async () => {
    const { deps, body } = setup();
    const res = await createDevicePairingCode(
      deps,
      new Request('http://localhost/x', { method: 'POST' }),
    );
    expect(res.status).toBe(201);
    const { code, expiresAt } = (await res.json()) as { code: string; expiresAt: string };
    expect(code).toBe('ABCDE-FGHJK');
    expect(expiresAt).toBe('2026-12-20T12:10:00.000Z');
    expect(body.createPairingCode).toHaveBeenCalledWith(USER, 'h(ABCDEFGHJK)', expiresAt);
  });

  it('pairs as an embedded device with sensors off by default', async () => {
    const { deps, body } = setup();
    const res = await pairBody(deps, pairRequest());
    expect(res.status).toBe(201);
    expect(body.pair).toHaveBeenCalledWith(
      'h(ABCDEFGHJK)',
      expect.objectContaining({
        platform: 'embedded',
        permissions: [
          { permission: 'render.pet', granted: true },
          { permission: 'sensor.device_activity', granted: false },
        ],
      }),
      `h(${SECRET})`,
    );
  });

  it('answers 404 for unknown, used or expired codes and 426 for old protocols', async () => {
    const { deps } = setup({ pair: async () => ({ ok: false, reason: 'invalid_code' }) });
    expect((await pairBody(deps, pairRequest())).status).toBe(404);
    expect(
      (await pairBody(deps, pairRequest({ protocolVersions: { min: 9, max: 9 } }))).status,
    ).toBe(426);
    expect((await pairBody(deps, pairRequest({ code: 'short' }))).status).toBe(400);
  });

  it('refuses a body without a valid token', async () => {
    const { deps } = setup({ owner: async () => null });
    const noHeader = await getBodyState(deps, new Request('http://localhost/x'));
    expect(noHeader.status).toBe(403);
    const wrong = await getBodyState(
      deps,
      new Request('http://localhost/x', { headers: { 'x-device-token': `${DEVICE}.${SECRET}` } }),
    );
    expect(wrong.status).toBe(403);
  });

  it('limits by address before the token is checked, by device only after', async () => {
    const { deps } = setup({ owner: async () => null });
    const keys: string[] = [];
    deps.allow = (key) => {
      keys.push(key);
      return true;
    };
    await getBodyState(
      deps,
      new Request('http://localhost/x', {
        headers: { 'x-device-token': `${DEVICE}.${SECRET}`, 'x-forwarded-for': '203.0.113.5' },
      }),
    );
    expect(keys).toEqual(['device-ip:203.0.113.5']);
  });
});
