import { PRESENCE_TIMING, type DeviceView, type PresenceView } from '@pet-agent/protocol';
import { describe, expect, it, vi } from 'vitest';
import {
  combineTabSignals,
  createActivityTracker,
  createDeviceSession,
  MAX_BACKOFF_MS,
  travelOf,
  type CredentialStore,
  type DeviceCredentials,
  type DeviceSessionOptions,
  type FailureKind,
} from './index';

const DEV = 'd0000000-0000-4000-8000-00000000000a';
const OTHER = 'd0000000-0000-4000-8000-00000000000b';

const device = (role: DeviceView['role']): DeviceView => ({
  id: DEV,
  platform: 'web',
  name: 'Browser',
  clientVersion: '0.1.0',
  protocolVersion: 1,
  status: 'active',
  priority: 50,
  capabilities: ['render.pet'],
  permissions: { 'render.pet': true },
  online: true,
  foreground: true,
  role,
  lastSeenAt: null,
  lastActivityAt: null,
  createdAt: '2026-12-19T10:00:00.000Z',
});
const presence = (primary: string | null): PresenceView => ({
  primaryDeviceId: primary,
  mode: 'auto',
  manualDeviceId: null,
  reason: 'first_device',
  since: null,
  leaseExpiresAt: null,
  version: 1,
  lastTransition: null,
});

class Failure extends Error {
  constructor(readonly kind: FailureKind) {
    super(kind);
  }
}

/** Manual timer queue: the test decides when time passes. */
function harness(over: Partial<DeviceSessionOptions> = {}) {
  let t = Date.parse('2026-12-19T10:00:00Z');
  const timers: { fn: () => void; at: number }[] = [];
  const saved = new Map<string, DeviceCredentials>();
  const store: CredentialStore = {
    load: vi.fn(async (u) => saved.get(u) ?? null),
    save: vi.fn(async (u, c) => void saved.set(u, c)),
    clear: vi.fn(async (u) => void saved.delete(u)),
  };
  const api = {
    registerDevice: vi.fn(async () => ({ device: device('offline') })),
    heartbeat: vi.fn(async () => ({
      device: device('primary'),
      presence: presence(DEV),
      nextHeartbeatMs: PRESENCE_TIMING.heartbeatIntervalMs,
    })),
  };
  const states: string[] = [];
  let draws = 0;
  let ids = 0;
  const opts: DeviceSessionOptions = {
    userId: 'u1',
    api,
    store,
    describe: {
      platform: 'web',
      name: 'Browser',
      clientVersion: '0.1.0',
      capabilities: ['render.pet'],
    },
    signals: () => ({ foreground: true, userActive: false }),
    classify: (e) => (e instanceof Failure ? e.kind : 'transient'),
    // Different bytes and ids per call, so tests notice when a retry builds a new body.
    randomBytes: (n) => new Uint8Array(n).fill(++draws),
    newId: () => `k0000000-0000-4000-8000-00000000000${++ids % 10}`,
    now: () => t,
    setTimer: (fn, ms) => {
      const timer = { fn, at: t + ms };
      timers.push(timer);
      return timer;
    },
    clearTimer: (h) => {
      const i = timers.indexOf(h as (typeof timers)[number]);
      if (i >= 0) timers.splice(i, 1);
    },
    onChange: (s) => states.push(s.status),
    ...over,
  };
  const session = createDeviceSession(opts);
  return {
    session,
    api,
    store,
    saved,
    states,
    timers,
    /** Runs the next timer, advancing the clock to it. */
    async fire() {
      const next = timers.sort((a, b) => a.at - b.at).shift();
      if (!next) throw new Error('no timer');
      t = next.at;
      next.fn();
      for (let i = 0; i < 50; i++) await Promise.resolve();
    },
    /** Delay of the earliest pending timer. */
    delay: () => (timers.length ? Math.min(...timers.map((x) => x.at)) - t : null),
  };
}

describe('device session', () => {
  it('registers once, stores the key and beats on the server interval', async () => {
    const h = harness();
    await h.session.start();
    expect(h.api.registerDevice).toHaveBeenCalledTimes(1);
    expect(h.saved.get('u1')?.deviceId).toBe(DEV);
    expect(h.session.getState()).toMatchObject({ status: 'online', role: 'primary' });
    const [token, beat] = h.api.heartbeat.mock.calls[0] as unknown as [string, { seq: number }];
    expect(token.startsWith(`${DEV}.`)).toBe(true);
    expect(beat.seq).toBe(Date.parse('2026-12-19T10:00:00Z'));
    expect(h.delay()).toBe(PRESENCE_TIMING.heartbeatIntervalMs);
    await h.fire();
    const second = (h.api.heartbeat.mock.calls[1] as unknown as [string, { seq: number }])[1];
    expect(second.seq).toBeGreaterThan(beat.seq);
    expect(h.api.registerDevice).toHaveBeenCalledTimes(1);
  });

  it('reuses stored credentials after a restart', async () => {
    const h = harness();
    h.saved.set('u1', { deviceId: DEV, secret: 'a'.repeat(43) });
    await h.session.start();
    expect(h.api.registerDevice).not.toHaveBeenCalled();
    expect(h.api.heartbeat).toHaveBeenCalledWith(`${DEV}.${'a'.repeat(43)}`, expect.anything());
  });

  it('backs off on transient errors and recovers', async () => {
    const h = harness();
    h.api.heartbeat
      .mockRejectedValueOnce(new Error('down'))
      .mockRejectedValueOnce(new Error('down'));
    await h.session.start();
    expect(h.session.getState().status).toBe('offline');
    expect(h.delay()).toBe(PRESENCE_TIMING.heartbeatIntervalMs);
    await h.fire();
    expect(h.delay()).toBe(PRESENCE_TIMING.heartbeatIntervalMs * 2);
    await h.fire();
    expect(h.session.getState().status).toBe('online');
    expect(h.delay()).toBe(PRESENCE_TIMING.heartbeatIntervalMs);
  });

  it('caps the backoff', async () => {
    const h = harness();
    h.api.heartbeat.mockRejectedValue(new Error('down'));
    await h.session.start();
    for (let i = 0; i < 10; i++) await h.fire();
    expect(h.delay()).toBe(MAX_BACKOFF_MS);
  });

  it('keeps the registration key and body (secret) across a failed registration', async () => {
    const h = harness();
    h.api.registerDevice.mockRejectedValueOnce(new Error('lost'));
    await h.session.start();
    await h.fire();
    const calls = h.api.registerDevice.mock.calls as unknown as [{ secret: string }, string][];
    expect(calls).toHaveLength(2);
    expect(calls[0]![1]).toBe(calls[1]![1]);
    // The server hashes the whole body: a new secret would turn the retry into a conflict.
    expect(calls[0]![0]).toEqual(calls[1]![0]);
    expect(h.session.getState().status).toBe('online');
  });

  it('replays the same registration when storing the credentials failed', async () => {
    const h = harness();
    vi.mocked(h.store.save).mockRejectedValueOnce(new Error('quota exceeded'));
    await h.session.start();
    await h.fire();
    const calls = h.api.registerDevice.mock.calls as unknown as [{ secret: string }, string][];
    expect(calls).toHaveLength(2);
    // Same idempotency key and body: the server answers with the same device, no orphan.
    expect(calls[0]![1]).toBe(calls[1]![1]);
    expect(calls[0]![0]).toEqual(calls[1]![0]);
    expect(h.saved.get('u1')?.secret).toBe(calls[0]![0].secret);
    expect(h.session.getState().status).toBe('online');
  });

  it('stops and forgets the key when the device was removed', async () => {
    const h = harness();
    h.saved.set('u1', { deviceId: DEV, secret: 'a'.repeat(43) });
    h.api.heartbeat.mockRejectedValueOnce(new Failure('revoked'));
    await h.session.start();
    expect(h.session.getState().status).toBe('revoked');
    expect(h.saved.has('u1')).toBe(false);
    expect(h.timers).toHaveLength(0);
    expect(h.api.registerDevice).not.toHaveBeenCalled();
    // Another screen calling start() must not undo the unpairing.
    await h.session.start();
    await h.session.beatNow();
    expect(h.api.registerDevice).not.toHaveBeenCalled();
    expect(h.api.heartbeat).toHaveBeenCalledTimes(1);
  });

  it('jumps the sequence after a replay rejection; stops on unsupported protocol', async () => {
    const h = harness();
    h.api.heartbeat.mockRejectedValueOnce(new Failure('replayed'));
    await h.session.start();
    expect(h.delay()).toBe(1000);
    await h.fire();
    const [a, b] = h.api.heartbeat.mock.calls.map(
      (c) => (c as unknown as [string, { seq: number }])[1].seq,
    );
    expect(b! - a!).toBeGreaterThanOrEqual(1000);

    const u = harness();
    u.api.heartbeat.mockRejectedValueOnce(new Failure('unsupported'));
    await u.session.start();
    expect(u.session.getState().status).toBe('unsupported');
    expect(u.timers).toHaveLength(0);
  });

  it('beatNow coalesces with a running beat; stop cancels the timer', async () => {
    const h = harness();
    await h.session.start();
    await Promise.all([h.session.beatNow(), h.session.beatNow()]);
    expect(h.api.heartbeat.mock.calls.length).toBeLessThanOrEqual(3);
    h.session.stop();
    expect(h.timers).toHaveLength(0);
    await h.session.beatNow();
    expect(h.api.heartbeat.mock.calls.length).toBeLessThanOrEqual(3);
  });
});

describe('device session: concurrency', () => {
  it('ignores a revocation that answers a request of a stopped run', async () => {
    let reject!: (e: unknown) => void;
    const h = harness();
    await h.session.start();
    h.api.heartbeat.mockImplementationOnce(() => new Promise((_, r) => void (reject = r)) as never);
    const pending = h.session.beatNow();
    for (let i = 0; i < 20; i++) await Promise.resolve();
    h.session.stop();
    reject(new Failure('revoked'));
    await pending;
    expect(h.session.getState().status).not.toBe('revoked');
    expect(h.store.clear).not.toHaveBeenCalled();
    expect(h.states).not.toContain('revoked');
  });

  it('two sessions sharing a locked store register one device', async () => {
    const saved = new Map<string, DeviceCredentials>();
    let chain = Promise.resolve();
    const store: CredentialStore = {
      load: async (u) => saved.get(u) ?? null,
      save: async (u, c) => void saved.set(u, c),
      clear: async (u) => void saved.delete(u),
      lock<T>(_u: string, fn: () => Promise<T>) {
        const run = chain.then(fn);
        chain = run.then(
          () => undefined,
          () => undefined,
        );
        return run;
      },
    };
    const a = harness({ store });
    const b = harness({ store });
    await Promise.all([a.session.start(), b.session.start()]);
    expect(a.api.registerDevice.mock.calls.length + b.api.registerDevice.mock.calls.length).toBe(1);
    expect(a.session.getState().deviceId).toBe(DEV);
    expect(b.session.getState().deviceId).toBe(DEV);
  });

  it('stops before registering or saving when stopped during a slow store read', async () => {
    let release!: (v: DeviceCredentials | null) => void;
    const h = harness();
    h.store.load = vi.fn(() => new Promise<DeviceCredentials | null>((r) => (release = r)));
    const started = h.session.start();
    h.session.stop();
    release(null);
    await started;
    expect(h.api.registerDevice).not.toHaveBeenCalled();
    expect(h.store.save).not.toHaveBeenCalled();
    expect(h.api.heartbeat).not.toHaveBeenCalled();
  });

  it('does not save a device registered after stop() under the old account', async () => {
    let finish!: () => void;
    const h = harness();
    h.api.registerDevice.mockImplementationOnce(
      () =>
        new Promise((r) => {
          finish = () => r({ device: device('offline') });
        }),
    );
    const started = h.session.start();
    for (let i = 0; i < 10; i++) await Promise.resolve();
    h.session.stop();
    finish();
    await started;
    expect(h.store.save).not.toHaveBeenCalled();
    expect(h.saved.size).toBe(0);
    expect(h.api.heartbeat).not.toHaveBeenCalled();
  });

  it('drops the primary claim locally when no heartbeat succeeds within the lease', async () => {
    const h = harness();
    await h.session.start();
    expect(h.session.getState()).toMatchObject({ role: 'primary', leaseExpired: false });
    h.api.heartbeat.mockRejectedValue(new Error('down'));
    // Beats at +30 s and +60 s fail; the lease runs out 75 s after the last success.
    await h.fire();
    await h.fire();
    expect(h.session.getState()).toMatchObject({ status: 'offline', role: 'primary' });
    expect(h.delay()).toBe(PRESENCE_TIMING.onlineTtlMs - 60_000);
    await h.fire();
    expect(h.session.getState()).toMatchObject({ role: null, leaseExpired: true });
    h.api.heartbeat.mockResolvedValue({
      device: device('primary'),
      presence: presence(DEV),
      nextHeartbeatMs: PRESENCE_TIMING.heartbeatIntervalMs,
    });
    while (h.session.getState().status !== 'online') await h.fire();
    expect(h.session.getState()).toMatchObject({ role: 'primary', leaseExpired: false });
  });

  it('sends activeAgoMs only while active', async () => {
    let signals: { foreground: boolean; userActive: boolean; activeAgoMs?: number } = {
      foreground: true,
      userActive: false,
      activeAgoMs: 5,
    };
    const h = harness({ signals: () => signals });
    await h.session.start();
    expect((h.api.heartbeat.mock.lastCall as unknown[] | undefined)?.[1]).not.toHaveProperty(
      'activeAgoMs',
    );
    signals = { foreground: true, userActive: true, activeAgoMs: 4_000 };
    await h.session.beatNow();
    expect((h.api.heartbeat.mock.lastCall as unknown[] | undefined)?.[1]).toMatchObject({
      userActive: true,
      activeAgoMs: 4_000,
    });
  });
});

describe('travel and activity helpers', () => {
  it('derives arrive and depart for this device only', () => {
    expect(travelOf(presence(OTHER), presence(DEV), DEV)).toBe('arrive');
    expect(travelOf(presence(DEV), presence(null), DEV)).toBe('depart');
    expect(travelOf(presence(DEV), presence(DEV), DEV)).toBeNull();
    expect(travelOf(null, presence(DEV), DEV)).toBeNull();
    expect(travelOf(presence(null), presence(OTHER), DEV)).toBeNull();
  });

  it('reports the transition to active once', () => {
    let t = 0;
    const tracker = createActivityTracker(() => t, 100);
    expect(tracker.isActive()).toBe(false);
    expect(tracker.touch()).toBe(true);
    expect(tracker.touch()).toBe(false);
    t = 101;
    expect(tracker.isActive()).toBe(false);
    expect(tracker.touch()).toBe(true);
  });

  it('reports how long ago the last interaction was, so the window counts once', () => {
    let t = 0;
    const tracker = createActivityTracker(() => t, 100);
    expect(tracker.signal()).toEqual({ userActive: false });
    tracker.touch();
    t = 60;
    expect(tracker.signal()).toEqual({ userActive: true, activeAgoMs: 60 });
    t = 101;
    expect(tracker.signal()).toEqual({ userActive: false });
  });
});

describe('combineTabSignals', () => {
  const now = 1_000_000;
  it('is foreground and active when any live tab is', () => {
    const hidden = { visible: false, activeAt: now - 10 * 60_000, seenAt: now };
    const visible = { visible: true, activeAt: now - 1_000, seenAt: now - 5_000 };
    expect(combineTabSignals([hidden], now)).toEqual({ foreground: false, userActive: false });
    // The hidden tab beating right after the visible one reports the same thing.
    expect(combineTabSignals([hidden, visible], now)).toEqual({
      foreground: true,
      userActive: true,
      activeAgoMs: 1_000,
    });
  });
  it('ignores tabs that stopped refreshing (closed or crashed)', () => {
    const stale = {
      visible: true,
      activeAt: now,
      seenAt: now - PRESENCE_TIMING.heartbeatIntervalMs * 3 - 1,
    };
    expect(combineTabSignals([stale], now)).toEqual({ foreground: false, userActive: false });
  });
});
