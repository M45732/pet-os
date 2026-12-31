import { PRESENCE_TIMING, type Capability } from '@pet-agent/protocol';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  deviceFromRows,
  encodeDeviceSecret,
  formatDeviceToken,
  INITIAL_PRESENCE,
  isEligible,
  negotiateProtocol,
  parseDeviceToken,
  planRegisterDevice,
  planUpdateDevice,
  presenceStateFromRow,
  presenceView,
  resolvePresence,
  selectPrimary,
  type PresenceDevice,
  type PresenceState,
} from './index';

const PC = '00000000-0000-4000-8000-00000000000a';
const PHONE = '00000000-0000-4000-8000-00000000000b';
const TAB = '00000000-0000-4000-8000-00000000000c';

/** Simulated clock: every test moves time explicitly. */
function simClock(start = '2026-12-19T10:00:00.000Z') {
  let t = Date.parse(start);
  return {
    now: () => new Date(t),
    advance: (ms: number) => {
      t += ms;
    },
    iso: (offsetMs = 0) => new Date(t + offsetMs).toISOString(),
  };
}

function device(id: string, over: Partial<PresenceDevice> = {}): PresenceDevice {
  return {
    id,
    status: 'active',
    priority: 50,
    capabilities: ['render.pet'],
    permissions: { 'render.pet': true },
    foreground: false,
    lastSeenAt: null,
    lastActivityAt: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    ...over,
  };
}

/** Applies a heartbeat to the device list, like the API does before resolving. */
function beat(
  devices: PresenceDevice[],
  id: string,
  at: string,
  signals: { foreground: boolean; userActive: boolean },
): PresenceDevice[] {
  return devices.map((d) =>
    d.id === id
      ? {
          ...d,
          lastSeenAt: at,
          foreground: signals.foreground,
          lastActivityAt: signals.userActive ? at : d.lastActivityAt,
        }
      : d,
  );
}

describe('presence engine', () => {
  it('pet is home while no device is online', () => {
    const clock = simClock();
    const r = resolvePresence([device(PC)], INITIAL_PRESENCE, clock.now());
    expect(r.state.primaryDeviceId).toBeNull();
    expect(r.changed).toBe(false);
    expect(r.roles[PC]).toBe('offline');
  });

  it('first online device becomes primary, then times out after the TTL', () => {
    const clock = simClock();
    let devices = beat([device(PC)], PC, clock.iso(), { foreground: true, userActive: false });
    let r = resolvePresence(devices, INITIAL_PRESENCE, clock.now());
    expect(r.state).toMatchObject({ primaryDeviceId: PC, reason: 'first_device', version: 1 });
    expect(r.state.lastTransition).toMatchObject({ fromDeviceId: null, toDeviceId: PC });
    expect(r.leaseExpiresAt).toBe(clock.iso(PRESENCE_TIMING.onlineTtlMs));

    clock.advance(PRESENCE_TIMING.onlineTtlMs);
    expect(resolvePresence(devices, r.state, clock.now()).changed).toBe(false);
    clock.advance(1);
    r = resolvePresence(devices, r.state, clock.now());
    expect(r.state).toMatchObject({ primaryDeviceId: null, reason: 'all_offline', version: 2 });
    expect(r.roles[PC]).toBe('offline');
    devices = beat(devices, PC, clock.iso(), { foreground: true, userActive: false });
    expect(resolvePresence(devices, r.state, clock.now()).state.primaryDeviceId).toBe(PC);
  });

  it('PC session ends, pet appears on the next mobile access (plan section 14)', () => {
    const clock = simClock();
    let devices = [device(PC), device(PHONE)];
    devices = beat(devices, PC, clock.iso(), { foreground: true, userActive: true });
    let state = resolvePresence(devices, INITIAL_PRESENCE, clock.now()).state;
    expect(state.primaryDeviceId).toBe(PC);

    // User leaves the PC: heartbeats continue a little, then the app is closed.
    clock.advance(30_000);
    devices = beat(devices, PC, clock.iso(), { foreground: false, userActive: false });
    state = resolvePresence(devices, state, clock.now()).state;
    expect(state.primaryDeviceId).toBe(PC);
    clock.advance(10 * 60_000);
    let r = resolvePresence(devices, state, clock.now());
    expect(r.state.primaryDeviceId).toBeNull();
    state = r.state;

    // Phone opened later.
    devices = beat(devices, PHONE, clock.iso(), { foreground: true, userActive: true });
    r = resolvePresence(devices, state, clock.now());
    expect(r.state.primaryDeviceId).toBe(PHONE);
    expect(r.state.lastTransition).toMatchObject({ fromDeviceId: null, toDeviceId: PHONE });
  });

  it('a more engaged device takes over; equal engagement keeps the current body', () => {
    const clock = simClock();
    let devices = [device(PC), device(PHONE)];
    devices = beat(devices, PC, clock.iso(), { foreground: true, userActive: false });
    devices = beat(devices, PHONE, clock.iso(), { foreground: false, userActive: false });
    let state = resolvePresence(devices, INITIAL_PRESENCE, clock.now()).state;
    expect(state.primaryDeviceId).toBe(PC);

    clock.advance(5_000);
    devices = beat(devices, PHONE, clock.iso(), { foreground: true, userActive: false });
    let r = resolvePresence(devices, state, clock.now());
    expect(r.changed).toBe(false); // tier 1 vs tier 1: sticky

    devices = beat(devices, PHONE, clock.iso(), { foreground: true, userActive: true });
    r = resolvePresence(devices, state, clock.now());
    expect(r.state).toMatchObject({ primaryDeviceId: PHONE, reason: 'more_active' });
    expect(r.state.lastTransition).toMatchObject({ fromDeviceId: PC, toDeviceId: PHONE });
    state = r.state;

    // Both active and visible: no ping-pong.
    devices = beat(devices, PC, clock.iso(), { foreground: true, userActive: true });
    expect(resolvePresence(devices, state, clock.now()).changed).toBe(false);

    // Phone goes to background, PC stays in use: back to the PC.
    clock.advance(PRESENCE_TIMING.activityWindowMs + 1);
    devices = beat(devices, PHONE, clock.iso(), { foreground: false, userActive: false });
    devices = beat(devices, PC, clock.iso(), { foreground: true, userActive: true });
    r = resolvePresence(devices, state, clock.now());
    expect(r.state).toMatchObject({ primaryDeviceId: PC, reason: 'more_active' });
  });

  it('ties are broken by priority, then recency, then id', () => {
    const clock = simClock();
    const at = clock.iso();
    const base = { lastSeenAt: at, foreground: true };
    let r = resolvePresence(
      [device(PHONE, { ...base, priority: 60 }), device(PC, { ...base, priority: 50 })],
      INITIAL_PRESENCE,
      clock.now(),
    );
    expect(r.state.primaryDeviceId).toBe(PHONE);
    r = resolvePresence([device(PHONE, base), device(PC, base)], INITIAL_PRESENCE, clock.now());
    expect(r.state.primaryDeviceId).toBe(PC); // lower id
  });

  it('manual choice wins, survives absence, and ends on disable or removal', () => {
    const clock = simClock();
    let devices = [device(PC), device(PHONE)];
    devices = beat(devices, PC, clock.iso(), { foreground: true, userActive: true });
    devices = beat(devices, PHONE, clock.iso(), { foreground: false, userActive: false });
    const auto = resolvePresence(devices, INITIAL_PRESENCE, clock.now()).state;
    expect(auto.primaryDeviceId).toBe(PC);

    const sel = selectPrimary(devices, auto, PHONE, clock.now());
    if (!sel.ok) throw new Error('select failed');
    expect(sel.value.state).toMatchObject({
      primaryDeviceId: PHONE,
      manualDeviceId: PHONE,
      reason: 'manual',
    });
    let state = sel.value.state;
    expect(presenceView(sel.value).mode).toBe('manual');

    // PC more engaged: manual still wins.
    devices = beat(devices, PC, clock.iso(), { foreground: true, userActive: true });
    expect(resolvePresence(devices, state, clock.now()).changed).toBe(false);

    // Phone offline: pet goes to the PC, manual choice is kept.
    clock.advance(PRESENCE_TIMING.onlineTtlMs + 1);
    devices = beat(devices, PC, clock.iso(), { foreground: true, userActive: true });
    let r = resolvePresence(devices, state, clock.now());
    expect(r.state).toMatchObject({ primaryDeviceId: PC, manualDeviceId: PHONE });
    state = r.state;

    // Phone back: pet returns.
    devices = beat(devices, PHONE, clock.iso(), { foreground: false, userActive: false });
    r = resolvePresence(devices, state, clock.now());
    expect(r.state).toMatchObject({ primaryDeviceId: PHONE, reason: 'manual' });
    state = r.state;

    // Phone disabled: manual choice is dropped.
    devices = devices.map((d) => (d.id === PHONE ? { ...d, status: 'disabled' as const } : d));
    r = resolvePresence(devices, state, clock.now());
    expect(r.state).toMatchObject({ primaryDeviceId: PC, manualDeviceId: null });

    // Removed device: also dropped.
    r = resolvePresence(
      devices.filter((d) => d.id !== PHONE),
      state,
      clock.now(),
    );
    expect(r.state.manualDeviceId).toBeNull();
  });

  it('select refuses unknown or offline devices and can return to automatic', () => {
    const clock = simClock();
    const devices = beat([device(PC), device(PHONE)], PC, clock.iso(), {
      foreground: true,
      userActive: false,
    });
    expect(selectPrimary(devices, INITIAL_PRESENCE, TAB, clock.now())).toMatchObject({
      ok: false,
      error: { code: 'device_not_found' },
    });
    expect(selectPrimary(devices, INITIAL_PRESENCE, PHONE, clock.now())).toMatchObject({
      ok: false,
      error: { code: 'device_unavailable' },
    });
    const pinned = selectPrimary(devices, INITIAL_PRESENCE, PC, clock.now());
    if (!pinned.ok) throw new Error('select failed');
    const back = selectPrimary(devices, pinned.value.state, null, clock.now());
    if (!back.ok) throw new Error('select failed');
    expect(back.value.changed).toBe(true);
    expect(back.value.state).toMatchObject({ primaryDeviceId: PC, manualDeviceId: null });
    expect(back.value.state.version).toBe(pinned.value.state.version + 1);
  });

  it('a device needs capability and permission for render.pet (checked separately)', () => {
    const clock = simClock();
    const at = clock.iso();
    const noCap = device(PC, {
      lastSeenAt: at,
      capabilities: [],
      permissions: { 'render.pet': true },
    });
    const noPerm = device(PHONE, { lastSeenAt: at, permissions: { 'render.pet': false } });
    expect(isEligible(noCap, clock.now())).toBe(false);
    expect(isEligible(noPerm, clock.now())).toBe(false);
    expect(
      resolvePresence([noCap, noPerm], INITIAL_PRESENCE, clock.now()).state.primaryDeviceId,
    ).toBeNull();
  });

  it('is deterministic and always picks an eligible device or none (property)', () => {
    const ids = [PC, PHONE, TAB];
    const arbDevice = (id: string) =>
      fc.record({
        id: fc.constant(id),
        status: fc.constantFrom('active' as const, 'disabled' as const),
        priority: fc.integer({ min: 0, max: 100 }),
        capabilities: fc.constantFrom<Capability[]>(['render.pet'], []),
        permissions: fc.record({ 'render.pet': fc.boolean() }),
        foreground: fc.boolean(),
        lastSeenAt: fc.option(
          fc
            .integer({ min: 0, max: 300_000 })
            .map((ms) => new Date(Date.parse('2026-12-19T10:00:00Z') - ms).toISOString()),
        ),
        lastActivityAt: fc.option(
          fc
            .integer({ min: 0, max: 300_000 })
            .map((ms) => new Date(Date.parse('2026-12-19T10:00:00Z') - ms).toISOString()),
        ),
        createdAt: fc.constant('2026-12-01T00:00:00.000Z'),
      });
    const arbState: fc.Arbitrary<PresenceState> = fc.record({
      primaryDeviceId: fc.option(fc.constantFrom(...ids)),
      manualDeviceId: fc.option(fc.constantFrom(...ids)),
      reason: fc.constant('unchanged' as const),
      since: fc.constant(null),
      version: fc.integer({ min: 0, max: 1000 }),
      lastTransition: fc.constant(null),
    });
    fc.assert(
      fc.property(fc.tuple(...ids.map(arbDevice)), arbState, (devices, state) => {
        const now = new Date('2026-12-19T10:00:00Z');
        const a = resolvePresence(devices, state, now);
        const b = resolvePresence([...devices].reverse(), state, now);
        expect(a.state).toEqual(b.state);
        const primary = devices.find((d) => d.id === a.state.primaryDeviceId);
        if (a.state.primaryDeviceId !== null)
          expect(primary && isEligible(primary, now)).toBe(true);
        else expect(devices.some((d) => isEligible(d, now))).toBe(false);
        expect(Object.values(a.roles).filter((r) => r === 'primary').length).toBeLessThanOrEqual(1);
        // Resolving again without new input changes nothing (stable fixpoint).
        expect(resolvePresence(devices, a.state, now).changed).toBe(false);
      }),
    );
  });
});

describe('device helpers', () => {
  it('negotiates the protocol version', () => {
    expect(negotiateProtocol({ min: 1, max: 3 })).toEqual({ ok: true, value: 1 });
    expect(negotiateProtocol({ min: 2, max: 3 }).ok).toBe(false);
  });

  it('plans registration with default permissions: render on, sensors off', () => {
    const plan = planRegisterDevice(
      {
        platform: 'windows',
        name: 'Desk',
        clientVersion: '0.1.0',
        protocolVersions: { min: 1, max: 1 },
        capabilities: ['render.pet', 'render.overlay', 'sensor.device_activity'],
        secret: 'a'.repeat(43),
      },
      PC,
    );
    if (!plan.ok) throw new Error('plan failed');
    expect(plan.value.permissions).toEqual([
      { permission: 'render.pet', granted: true },
      { permission: 'render.overlay', granted: true },
      { permission: 'sensor.device_activity', granted: false },
    ]);
  });

  it('permissions only for reported capabilities', () => {
    const rec = deviceFromRows(
      {
        id: PC,
        user_id: PHONE,
        platform: 'windows',
        name: 'Desk',
        client_version: '0.1.0',
        protocol_version: 1,
        status: 'active',
        priority: 50,
        foreground: false,
        last_seen_at: null,
        last_activity_at: null,
        created_at: '2026-12-01T00:00:00Z',
      },
      [
        { device_id: PC, capability: 'render.pet' },
        { device_id: PC, capability: 'bogus' },
        { device_id: PHONE, capability: 'input.voice' },
      ],
      [{ device_id: PC, permission: 'render.pet', granted: true }],
    );
    expect(rec.capabilities).toEqual(['render.pet']);
    expect(planUpdateDevice(rec, { permissions: { 'input.voice': true } }).ok).toBe(false);
    expect(planUpdateDevice(rec, { enabled: false, permissions: { 'render.pet': false } })).toEqual(
      {
        ok: true,
        value: {
          patch: { status: 'disabled' },
          permissions: [{ permission: 'render.pet', granted: false }],
        },
      },
    );
  });

  it('reads stored presence defensively', () => {
    expect(presenceStateFromRow(null)).toEqual(INITIAL_PRESENCE);
    expect(
      presenceStateFromRow({
        pet_id: PC,
        primary_device_id: PHONE,
        manual_device_id: null,
        reason: 'nonsense',
        since: '2026-12-19T10:00:00+00:00',
        version: 3,
        last_transition: { junk: true },
      }),
    ).toMatchObject({
      reason: 'unchanged',
      lastTransition: null,
      since: '2026-12-19T10:00:00.000Z',
    });
  });

  it('formats and parses device tokens', () => {
    const secret = encodeDeviceSecret(new Uint8Array(32).fill(255));
    expect(secret).toHaveLength(43);
    expect(parseDeviceToken(formatDeviceToken(PC, secret))).toEqual({ deviceId: PC, secret });
    expect(parseDeviceToken('nope')).toBeNull();
    expect(parseDeviceToken(`${PC}.short`)).toBeNull();
    expect(() => encodeDeviceSecret(new Uint8Array(4))).toThrow();
  });
});
