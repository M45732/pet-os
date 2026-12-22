import {
  DEVICE_PROTOCOL_VERSION,
  MIN_DEVICE_PROTOCOL_VERSION,
  PRESENCE_TIMING,
  type Capability,
  type DevicePlatform,
  type DeviceView,
  type HeartbeatCommand,
  type HeartbeatResponse,
  type PresenceRole,
  type PresenceView,
  type RegisterDeviceCommand,
} from '@pet-agent/protocol';
import { encodeDeviceSecret, formatDeviceToken } from './token';

/**
 * Client side of the device protocol, shared by web, mobile and desktop:
 * registers the device once per user, then sends heartbeats and reports the
 * pet's presence. Framework-free; timers, storage and the API are injected.
 */

export interface DeviceCredentials {
  deviceId: string;
  secret: string;
}

/** Per-user storage for the device key (OS keychain, SecureStore, localStorage). */
export interface CredentialStore {
  load(userId: string): Promise<DeviceCredentials | null>;
  save(userId: string, credentials: DeviceCredentials): Promise<void>;
  clear(userId: string): Promise<void>;
  /**
   * Optional exclusive section per user across processes that share the store
   * (browser tabs: Web Locks). Load, register and save run inside it, so
   * concurrent first starts adopt one device identity instead of registering twice.
   */
  lock?<T>(userId: string, fn: () => Promise<T>): Promise<T>;
}

/** Signals for one heartbeat. `activeAgoMs`: time since the last interaction, when active. */
export interface DeviceSignals {
  foreground: boolean;
  userActive: boolean;
  activeAgoMs?: number;
}

export interface DeviceSessionApi {
  registerDevice(
    cmd: RegisterDeviceCommand,
    idempotencyKey: string,
  ): Promise<{ device: DeviceView }>;
  heartbeat(deviceToken: string, beat: HeartbeatCommand): Promise<HeartbeatResponse>;
}

/**
 * How the app's API client reports a failure:
 * `revoked` = the device was removed (403 device_unknown), `replayed` = the
 * sequence number was not new, `unsupported` = protocol too old (426),
 * `transient` = network or server trouble (retry with backoff).
 */
export type FailureKind = 'revoked' | 'replayed' | 'unsupported' | 'transient';

export type DeviceSessionStatus =
  'idle' | 'registering' | 'online' | 'offline' | 'revoked' | 'unsupported';

export interface DeviceSessionState {
  status: DeviceSessionStatus;
  deviceId: string | null;
  device: DeviceView | null;
  presence: PresenceView | null;
  /** This device's role, or null before the first heartbeat answer and after the lease ran out. */
  role: PresenceRole | null;
  /**
   * True when this device was primary but no heartbeat succeeded within the
   * lease (offline): the server may already have moved the pet elsewhere, so
   * clients must stop showing it as "here" until the next successful heartbeat.
   */
  leaseExpired: boolean;
}

export interface DeviceSessionOptions {
  userId: string;
  api: DeviceSessionApi;
  store: CredentialStore;
  describe: {
    platform: DevicePlatform;
    name: string;
    clientVersion: string;
    capabilities: Capability[];
  };
  /** Current signals; called for every heartbeat. */
  signals(): DeviceSignals;
  classify(error: unknown): FailureKind;
  randomBytes(length: number): Uint8Array;
  newId(): string;
  now(): number;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
  onChange(state: DeviceSessionState): void;
}

export const MAX_BACKOFF_MS = 5 * 60_000;

export const INITIAL_SESSION_STATE: DeviceSessionState = {
  status: 'idle',
  deviceId: null,
  device: null,
  presence: null,
  role: null,
  leaseExpired: false,
};

export function createDeviceSession(opts: DeviceSessionOptions) {
  let state: DeviceSessionState = INITIAL_SESSION_STATE;
  let credentials: DeviceCredentials | null = null;
  // Key and secret survive retries: the server hashes the whole body for idempotency.
  let pendingRegistration: { key: string; secret: string } | null = null;
  let lastSeq = 0;
  let failures = 0;
  let timer: unknown = null;
  let leaseTimer: unknown = null;
  let running = false;
  // Set once the device was removed or the protocol is unsupported: never restart on our own.
  let terminal = false;
  // Bumped by stop(): answers to requests of an earlier run are ignored.
  let generation = 0;
  let inFlight: Promise<void> | null = null;
  let again = false;

  const set = (patch: Partial<DeviceSessionState>) => {
    state = { ...state, ...patch };
    opts.onChange(state);
  };

  const schedule = (ms: number) => {
    if (timer !== null) opts.clearTimer(timer);
    timer = running ? opts.setTimer(() => void tick(), ms) : null;
  };

  const clearLease = () => {
    if (leaseTimer !== null) opts.clearTimer(leaseTimer);
    leaseTimer = null;
  };

  // The server keeps the primary claim for onlineTtlMs after the last heartbeat
  // (plan section 14). Measured on the local clock, so clock skew does not matter.
  const armLease = (run: number) => {
    clearLease();
    leaseTimer = opts.setTimer(() => {
      leaseTimer = null;
      if (run !== generation || !running || state.role !== 'primary') return;
      set({ role: null, leaseExpired: true });
    }, PRESENCE_TIMING.onlineTtlMs);
  };

  /** Thrown when stop() ran while initialisation awaited the store, a lock or the API. */
  class Stopped extends Error {}

  const backoff = () => {
    failures += 1;
    return Math.min(PRESENCE_TIMING.heartbeatIntervalMs * 2 ** (failures - 1), MAX_BACKOFF_MS);
  };

  async function ensureCredentials(run: number): Promise<DeviceCredentials | null> {
    if (credentials) return credentials;
    const store = opts.store;
    const go = () => loadOrRegister(run);
    return store.lock ? store.lock(opts.userId, go) : go();
  }

  // After every await: if the session was stopped meanwhile (sign-out, account
  // switch), stop here. The API client may already send the next account's token,
  // so registering or saving now could bind a device of one account to another.
  const checkRun = (run: number) => {
    if (run !== generation || !running) throw new Stopped();
  };

  async function loadOrRegister(run: number): Promise<DeviceCredentials | null> {
    checkRun(run);
    const loaded = await opts.store.load(opts.userId);
    checkRun(run);
    if (loaded) {
      credentials = loaded;
      return loaded;
    }
    set({ status: 'registering' });
    // Same key and same body on retries, so a lost response replays instead of conflicting.
    pendingRegistration ??= {
      key: opts.newId(),
      secret: encodeDeviceSecret(opts.randomBytes(32)),
    };
    const { key, secret } = pendingRegistration;
    const res = await opts.api.registerDevice(
      {
        ...opts.describe,
        protocolVersions: { min: MIN_DEVICE_PROTOCOL_VERSION, max: DEVICE_PROTOCOL_VERSION },
        secret,
      },
      key,
    );
    checkRun(run);
    const created = { deviceId: res.device.id, secret };
    // Keep the pending identity until the credentials are stored: if saving fails,
    // the retry replays the same registration instead of creating another device.
    await opts.store.save(opts.userId, created);
    checkRun(run);
    pendingRegistration = null;
    credentials = created;
    set({ deviceId: res.device.id, device: res.device });
    return created;
  }

  async function beatOnce(): Promise<void> {
    let next: number = PRESENCE_TIMING.heartbeatIntervalMs;
    const run = generation;
    try {
      const creds = await ensureCredentials(run);
      if (!creds || !running || run !== generation) return;
      // Wall-clock based, so it keeps growing across restarts without storage.
      lastSeq = Math.max(lastSeq + 1, opts.now());
      const signals = { ...opts.signals() };
      if (!signals.userActive) delete signals.activeAgoMs;
      const res = await opts.api.heartbeat(formatDeviceToken(creds.deviceId, creds.secret), {
        seq: lastSeq,
        protocolVersion: DEVICE_PROTOCOL_VERSION,
        clientVersion: opts.describe.clientVersion,
        capabilities: [...opts.describe.capabilities],
        ...signals,
      });
      failures = 0;
      next = res.nextHeartbeatMs;
      if (running && run === generation) {
        set({
          status: 'online',
          deviceId: creds.deviceId,
          device: res.device,
          presence: res.presence,
          role: res.device.role,
          leaseExpired: false,
        });
        if (res.device.role === 'primary') armLease(run);
        else clearLease();
      }
    } catch (error) {
      if (error instanceof Stopped) return;
      // Stopped (sign-out, account switch) while the request was out: this answer
      // belongs to the earlier run and must not sign anyone out.
      if (run !== generation || !running) return;
      switch (opts.classify(error)) {
        case 'revoked': {
          // Unpaired elsewhere: forget the key and stop. Never re-register on our own.
          const id = credentials?.deviceId ?? null;
          credentials = null;
          await opts.store.clear(opts.userId);
          running = false;
          terminal = true;
          clearLease();
          set({ status: 'revoked', deviceId: id, role: null });
          return;
        }
        case 'unsupported':
          running = false;
          terminal = true;
          clearLease();
          set({ status: 'unsupported', role: null });
          return;
        case 'replayed':
          lastSeq = Math.max(lastSeq, opts.now()) + 1000;
          next = 1000;
          break;
        default:
          next = backoff();
          if (running) set({ status: 'offline' });
      }
    }
    schedule(next);
  }

  async function tick(): Promise<void> {
    if (!running) return;
    if (inFlight) {
      again = true;
      return inFlight;
    }
    inFlight = beatOnce().finally(() => {
      inFlight = null;
    });
    await inFlight;
    if (again && running) {
      again = false;
      await tick();
    }
  }

  return {
    /**
     * Registers if needed and starts heartbeats. After `revoked` or `unsupported`
     * this does nothing: a removed device registers again only after a new sign-in,
     * which creates a new session object.
     */
    start(): Promise<void> {
      if (running || terminal) return Promise.resolve();
      running = true;
      return tick();
    },
    stop(): void {
      running = false;
      generation += 1;
      // A registration interrupted by stop() must not be replayed with this key later.
      pendingRegistration = null;
      if (timer !== null) opts.clearTimer(timer);
      timer = null;
      clearLease();
    },
    /** Send a heartbeat now (foreground change, user returned, presence hint). */
    beatNow(): Promise<void> {
      return tick();
    },
    getState: (): DeviceSessionState => state,
  };
}

export type DeviceSession = ReturnType<typeof createDeviceSession>;

/** What the travel animation should show on this device after a presence change. */
export function travelOf(
  previous: PresenceView | null,
  next: PresenceView,
  selfId: string | null,
): 'arrive' | 'depart' | null {
  if (!selfId || !previous || previous.primaryDeviceId === next.primaryDeviceId) return null;
  if (next.primaryDeviceId === selfId) return 'arrive';
  if (previous.primaryDeviceId === selfId) return 'depart';
  return null;
}

/** Tracks "user interacted with the pet app recently" without any OS-wide sensor. */
export function createActivityTracker(
  now: () => number,
  windowMs: number = PRESENCE_TIMING.activityWindowMs,
) {
  let last = Number.NEGATIVE_INFINITY;
  return {
    touch(): boolean {
      const wasActive = now() - last <= windowMs;
      last = now();
      return !wasActive;
    },
    isActive: (): boolean => now() - last <= windowMs,
    /** Signals for a heartbeat: active, and how long ago the last interaction was. */
    signal(): { userActive: boolean; activeAgoMs?: number } {
      const ago = now() - last;
      return ago <= windowMs
        ? { userActive: true, activeAgoMs: Math.max(0, ago) }
        : { userActive: false };
    },
  };
}

/** What one browser tab last reported about itself (web clients with several tabs). */
export interface TabSignal {
  visible: boolean;
  /** Last user input in that tab, epoch ms. */
  activeAt: number;
  /** When the tab last wrote this entry, epoch ms. */
  seenAt: number;
}

/**
 * Several tabs share one device identity, so they must report the same signals:
 * foreground if any live tab is visible, active if any tab saw input recently.
 * Entries not refreshed within `staleMs` (closed or crashed tabs) are ignored.
 */
export function combineTabSignals(
  tabs: readonly TabSignal[],
  now: number,
  staleMs: number = PRESENCE_TIMING.heartbeatIntervalMs * 3,
  windowMs: number = PRESENCE_TIMING.activityWindowMs,
): DeviceSignals {
  const live = tabs.filter((t) => now - t.seenAt <= staleMs);
  const ago = Math.min(...live.map((t) => now - t.activeAt));
  const foreground = live.some((t) => t.visible);
  return ago <= windowMs
    ? { foreground, userActive: true, activeAgoMs: Math.max(0, ago) }
    : { foreground, userActive: false };
}
