import {
  deviceFromRows,
  deviceView,
  parseDeviceToken,
  planRegisterDevice,
  planUpdateDevice,
  presenceStateFromRow,
  presenceView,
  resolvePresence,
  selectPrimary,
  stableStringify,
  type DeviceRecord,
  type DeviceRow,
  type PresenceResolution,
  type PresenceRow,
  type PresenceSnapshot,
  type PresenceState,
  type RegisterDevicePlan,
  type UpdateDevicePlan,
} from '@pet-agent/core';
import {
  DEVICE_PROTOCOL_VERSION,
  DEVICE_TOKEN_HEADER,
  HeartbeatCommandSchema,
  IDEMPOTENCY_HEADER,
  IdempotencyKeySchema,
  MIN_DEVICE_PROTOCOL_VERSION,
  PRESENCE_TIMING,
  RegisterDeviceCommandSchema,
  SelectPrimaryCommandSchema,
  UpdateDeviceCommandSchema,
  UuidSchema,
  type Capability,
  type DeviceView,
} from '@pet-agent/protocol';
import { authenticate, type HandlerDeps } from './handlers';
import { apiError, json, readJson, validationError } from './http';

/** Privileged device and presence writes (service role), see the phase 4 migration. */
export interface DeviceAdminDb {
  presenceSnapshot(userId: string): Promise<PresenceSnapshot>;
  registerDevice(
    userId: string,
    key: string,
    requestHash: string,
    plan: RegisterDevicePlan,
    tokenHash: string,
    authSessionId: string | null,
  ): Promise<
    | { ok: true; device: DeviceRow; replayed: boolean }
    | { ok: false; reason: 'conflict' | 'limit' | 'exists' | 'invalid' | 'error' }
  >;
  heartbeat(
    userId: string,
    deviceId: string,
    tokenHash: string,
    beat: {
      seq: number;
      foreground: boolean;
      userActive: boolean;
      /** ms since the last interaction; dates the activity back (null = now). */
      activeAgoMs: number | null;
      clientVersion: string | null;
      /** Phase 6: the installed app's capabilities; undefined keeps the stored list. */
      capabilities?: Capability[];
    },
    authSessionId: string | null,
  ): Promise<
    | { ok: true; snapshot: PresenceSnapshot; now: string }
    | { ok: false; reason: 'unauthorised' | 'replayed' | 'error' }
  >;
  commitPresence(
    userId: string,
    petId: string,
    expectedVersion: number,
    state: PresenceState,
    command: { key: string; requestHash: string } | null,
  ): Promise<
    | { ok: true; presence: PresenceRow; replayed: boolean }
    | { ok: false; reason: 'stale' | 'not_found' | 'conflict' | 'error' }
  >;
  /** Stored response of an earlier command with this key, if any (ADR 0010). */
  lookupStored(
    userId: string,
    key: string,
    requestHash: string,
    command: string,
  ): Promise<
    | { status: 'none' }
    | { status: 'replay'; response: unknown }
    | { status: 'conflict' }
    | { status: 'error' }
  >;
  updateDevice(
    userId: string,
    key: string,
    requestHash: string,
    deviceId: string,
    plan: UpdateDevicePlan,
  ): Promise<
    | { ok: true; device: DeviceRow; replayed: boolean }
    | { ok: false; reason: 'conflict' | 'not_found' | 'invalid' | 'error' }
  >;
  revokeDevice(
    userId: string,
    key: string,
    requestHash: string,
    deviceId: string,
  ): Promise<
    { ok: true; replayed: boolean } | { ok: false; reason: 'conflict' | 'not_found' | 'error' }
  >;
}

export interface DeviceHandlerDeps extends HandlerDeps {
  randomUuid(): string;
  devices(): DeviceAdminDb | null;
}

const MAX_ATTEMPTS = 3;

function records(snapshot: PresenceSnapshot): DeviceRecord[] {
  return snapshot.devices.map((d) =>
    deviceFromRows(d, snapshot.capabilities, snapshot.permissions),
  );
}

function evaluate(snapshot: PresenceSnapshot, now: Date) {
  const devices = records(snapshot);
  const stored = presenceStateFromRow(snapshot.presence);
  return { devices, stored, resolution: resolvePresence(devices, stored, now) };
}

function views(devices: DeviceRecord[], resolution: PresenceResolution, now: Date): DeviceView[] {
  return devices.map((d) => deviceView(d, resolution.roles[d.id] ?? 'offline', now));
}

/**
 * Commit the engine's answer when it differs from the stored presence. Lost
 * races re-read and re-resolve. Returns the resolution that is now stored (or
 * would be, when the user has no pet yet).
 */
async function settle(
  admin: DeviceAdminDb,
  userId: string,
  first: PresenceSnapshot,
  now: Date,
): Promise<{ snapshot: PresenceSnapshot; resolution: PresenceResolution } | null> {
  let snapshot = first;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const { stored, resolution } = evaluate(snapshot, now);
    if (!resolution.changed || !snapshot.petId) return { snapshot, resolution };
    const result = await admin.commitPresence(
      userId,
      snapshot.petId,
      stored.version,
      resolution.state,
      null,
    );
    if (result.ok) return { snapshot: { ...snapshot, presence: result.presence }, resolution };
    if (result.reason !== 'stale') return null;
    snapshot = await admin.presenceSnapshot(userId);
  }
  return null;
}

async function readCommand(request: Request) {
  const key = IdempotencyKeySchema.safeParse(request.headers.get(IDEMPOTENCY_HEADER));
  if (!key.success) {
    return { error: apiError('bad_request', `${IDEMPOTENCY_HEADER} header (UUID) is required`) };
  }
  const body = await readJson(request);
  if (body === undefined) return { error: apiError('bad_request', 'invalid JSON body') };
  return { key: key.data, body };
}

/** GET /api/v1/devices — devices with their current role, and the presence. Read-only. */
export async function listDevices(deps: DeviceHandlerDeps, request: Request): Promise<Response> {
  const { auth, response } = await authenticate(deps, request);
  if (!auth) return response;
  const now = deps.clock.now();
  const { devices, resolution } = evaluate(await auth.db.getPresenceSnapshot(), now);
  return json({ devices: views(devices, resolution, now), presence: presenceView(resolution) });
}

/** GET /api/v1/presence — lazily evaluated; a timed-out primary shows as gone at once. */
export async function getPresence(deps: DeviceHandlerDeps, request: Request): Promise<Response> {
  const { auth, response } = await authenticate(deps, request);
  if (!auth) return response;
  const { resolution } = evaluate(await auth.db.getPresenceSnapshot(), deps.clock.now());
  return json({ presence: presenceView(resolution) });
}

/** POST /api/v1/devices — command `device.register`. */
export async function registerDevice(deps: DeviceHandlerDeps, request: Request): Promise<Response> {
  const { auth, response } = await authenticate(deps, request);
  if (!auth) return response;
  const cmd = await readCommand(request);
  if (cmd.error) return cmd.error;
  const parsed = RegisterDeviceCommandSchema.safeParse(cmd.body);
  if (!parsed.success) return validationError(parsed.error);
  const plan = planRegisterDevice(parsed.data, deps.randomUuid());
  if (!plan.ok) return apiError('upgrade_required', plan.error.code);
  const admin = deps.devices();
  if (!admin) return apiError('unavailable', 'backend not configured');

  const hash = await deps.sha256(
    stableStringify({ command: 'device.register', body: parsed.data }),
  );
  const tokenHash = await deps.sha256(parsed.data.secret);
  const result = await admin.registerDevice(
    auth.user.id,
    cmd.key,
    hash,
    plan.value,
    tokenHash,
    auth.user.sessionId ?? null,
  );
  if (!result.ok) {
    switch (result.reason) {
      case 'conflict':
        return apiError('conflict', 'idempotency key was used for a different request');
      case 'limit':
        return apiError('conflict', 'too_many_devices');
      case 'exists':
        return apiError('conflict', 'device_exists');
      case 'invalid':
        return apiError('bad_request', 'invalid device values');
      default:
        return apiError('internal', 'could not register the device');
    }
  }
  const now = deps.clock.now();
  const device = deviceFromRows(
    result.device,
    plan.value.capabilities.map((c) => ({ device_id: result.device.id, capability: c })),
    plan.value.permissions.map((p) => ({ device_id: result.device.id, ...p })),
  );
  return json(
    {
      device: deviceView(device, 'offline', now),
      protocolVersion: result.device.protocol_version,
      replayed: result.replayed,
    },
    result.replayed ? 200 : 201,
  );
}

/**
 * POST /api/v1/devices/heartbeat — authenticated twice: the user's session and
 * the device token (`x-device-token: <deviceId>.<secret>`). `seq` must grow.
 */
export async function heartbeat(deps: DeviceHandlerDeps, request: Request): Promise<Response> {
  const { auth, response } = await authenticate(deps, request);
  if (!auth) return response;
  const token = parseDeviceToken(request.headers.get(DEVICE_TOKEN_HEADER));
  if (!token) return apiError('forbidden', 'device_unknown');
  // Recorded so unpairing ends the session the device uses now (re-login keeps the token).
  return processHeartbeat(deps, auth.user.id, token, request, auth.user.sessionId ?? null);
}

/**
 * The heartbeat after authentication: shared by app devices (session + token) and
 * embedded bodies (token only, ADR 0025).
 */
export async function processHeartbeat(
  deps: DeviceHandlerDeps,
  userId: string,
  token: { deviceId: string; secret: string },
  request: Request,
  authSessionId: string | null,
): Promise<Response> {
  const body = await readJson(request);
  if (body === undefined) return apiError('bad_request', 'invalid JSON body');
  const parsed = HeartbeatCommandSchema.safeParse(body);
  if (!parsed.success) return validationError(parsed.error);
  const beat = parsed.data;
  if (
    beat.protocolVersion < MIN_DEVICE_PROTOCOL_VERSION ||
    beat.protocolVersion > DEVICE_PROTOCOL_VERSION
  ) {
    return apiError('upgrade_required', 'unsupported_protocol');
  }
  const admin = deps.devices();
  if (!admin) return apiError('unavailable', 'backend not configured');

  const result = await admin.heartbeat(
    userId,
    token.deviceId,
    await deps.sha256(token.secret),
    {
      seq: beat.seq,
      foreground: beat.foreground,
      userActive: beat.userActive,
      activeAgoMs: beat.userActive ? (beat.activeAgoMs ?? null) : null,
      clientVersion: beat.clientVersion ?? null,
      ...(beat.capabilities ? { capabilities: beat.capabilities } : {}),
    },
    authSessionId,
  );
  if (!result.ok) {
    if (result.reason === 'unauthorised') return apiError('forbidden', 'device_unknown');
    if (result.reason === 'replayed') return apiError('conflict', 'heartbeat_replayed');
    return apiError('internal', 'heartbeat failed');
  }
  // The database clock stamped last_seen_at; evaluate at the same instant.
  const now = new Date(result.now);
  const settled = await settle(admin, userId, result.snapshot, now);
  if (!settled) return apiError('conflict', 'busy, please retry');
  const devices = records(settled.snapshot);
  const self = devices.find((d) => d.id === token.deviceId);
  if (!self) return apiError('forbidden', 'device_unknown');
  return json({
    device: deviceView(self, settled.resolution.roles[self.id] ?? 'offline', now),
    presence: presenceView(settled.resolution),
    nextHeartbeatMs: PRESENCE_TIMING.heartbeatIntervalMs,
  });
}

/** One device of the user as the presence engine sees it now (for embedded bodies). */
export function deviceAsSeen(snapshot: PresenceSnapshot, deviceId: string, now: Date) {
  const { devices, resolution } = evaluate(snapshot, now);
  const device = devices.find((d) => d.id === deviceId) ?? null;
  return device ? { device, role: resolution.roles[device.id] ?? 'offline' } : null;
}

/** PATCH /api/v1/devices/<id> — command `device.update`. */
export async function updateDevice(
  deps: DeviceHandlerDeps,
  request: Request,
  idParam: string,
): Promise<Response> {
  const id = UuidSchema.safeParse(idParam);
  if (!id.success) return apiError('not_found', 'device not found');
  const { auth, response } = await authenticate(deps, request);
  if (!auth) return response;
  const cmd = await readCommand(request);
  if (cmd.error) return cmd.error;
  const parsed = UpdateDeviceCommandSchema.safeParse(cmd.body);
  if (!parsed.success) return validationError(parsed.error);
  const admin = deps.devices();
  if (!admin) return apiError('unavailable', 'backend not configured');

  const command = 'device.update';
  const hash = await deps.sha256(stableStringify({ command, id: id.data, body: parsed.data }));
  const stored = await admin.lookupStored(auth.user.id, cmd.key, hash, command);
  if (stored.status === 'conflict') {
    return apiError('conflict', 'idempotency key was used for a different request');
  }
  if (stored.status === 'error') return apiError('internal', 'could not update the device');

  const before = await admin.presenceSnapshot(auth.user.id);
  const current = records(before).find((d) => d.id === id.data);
  if (stored.status === 'none' && !current) return apiError('not_found', 'device not found');
  let plan: UpdateDevicePlan = { patch: {}, permissions: [] };
  if (current) {
    const planned = planUpdateDevice(current, parsed.data);
    if (!planned.ok) return apiError('bad_request', planned.error.code);
    plan = planned.value;
  }
  const result = await admin.updateDevice(auth.user.id, cmd.key, hash, id.data, plan);
  if (!result.ok) {
    switch (result.reason) {
      case 'conflict':
        return apiError('conflict', 'idempotency key was used for a different request');
      case 'not_found':
        return apiError('not_found', 'device not found');
      case 'invalid':
        return apiError('bad_request', 'invalid device values');
      default:
        return apiError('internal', 'could not update the device');
    }
  }
  // Disabling a device or withdrawing render.pet can move the pet at once.
  const now = deps.clock.now();
  const settled = await settle(
    admin,
    auth.user.id,
    await admin.presenceSnapshot(auth.user.id),
    now,
  );
  const after = settled ? records(settled.snapshot).find((d) => d.id === id.data) : undefined;
  const view: DeviceView = after
    ? deviceView(after, settled?.resolution.roles[after.id] ?? 'offline', now)
    : deviceView(deviceFromRows(result.device, [], []), 'offline', now);
  return json({ device: view, replayed: result.replayed });
}

/** DELETE /api/v1/devices/<id> — command `device.revoke` (unpair, revokes the device's tokens). */
export async function revokeDevice(
  deps: DeviceHandlerDeps,
  request: Request,
  idParam: string,
): Promise<Response> {
  const id = UuidSchema.safeParse(idParam);
  if (!id.success) return apiError('not_found', 'device not found');
  const { auth, response } = await authenticate(deps, request);
  if (!auth) return response;
  const key = IdempotencyKeySchema.safeParse(request.headers.get(IDEMPOTENCY_HEADER));
  if (!key.success) {
    return apiError('bad_request', `${IDEMPOTENCY_HEADER} header (UUID) is required`);
  }
  const admin = deps.devices();
  if (!admin) return apiError('unavailable', 'backend not configured');
  const hash = await deps.sha256(stableStringify({ command: 'device.revoke', id: id.data }));
  const result = await admin.revokeDevice(auth.user.id, key.data, hash, id.data);
  if (!result.ok) {
    if (result.reason === 'not_found') return apiError('not_found', 'device not found');
    if (result.reason === 'conflict') {
      return apiError('conflict', 'idempotency key was used for a different request');
    }
    return apiError('internal', 'could not remove the device');
  }
  await settle(admin, auth.user.id, await admin.presenceSnapshot(auth.user.id), deps.clock.now());
  return json({ revoked: true, deviceId: id.data, replayed: result.replayed });
}

/** PUT /api/v1/presence — command `presence.select` (manual choice; null = automatic). */
export async function selectPresence(deps: DeviceHandlerDeps, request: Request): Promise<Response> {
  const { auth, response } = await authenticate(deps, request);
  if (!auth) return response;
  const cmd = await readCommand(request);
  if (cmd.error) return cmd.error;
  const parsed = SelectPrimaryCommandSchema.safeParse(cmd.body);
  if (!parsed.success) return validationError(parsed.error);
  const admin = deps.devices();
  if (!admin) return apiError('unavailable', 'backend not configured');

  const command = 'presence.select';
  const hash = await deps.sha256(stableStringify({ command, body: parsed.data }));
  const stored = await admin.lookupStored(auth.user.id, cmd.key, hash, command);
  if (stored.status === 'conflict') {
    return apiError('conflict', 'idempotency key was used for a different request');
  }
  if (stored.status === 'error') return apiError('internal', 'could not move the pet');

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const snapshot = await admin.presenceSnapshot(auth.user.id);
    const now = deps.clock.now();
    if (stored.status === 'replay') {
      // Answer with the presence as it is now; the original change happened.
      return json({ presence: presenceView(evaluate(snapshot, now).resolution), replayed: true });
    }
    if (!snapshot.petId) return apiError('not_found', 'pet not found');
    const devices = records(snapshot);
    const before = presenceStateFromRow(snapshot.presence);
    // Settle timeouts first so the manual choice is judged against the current truth.
    const base = resolvePresence(devices, before, now).state;
    const plan = selectPrimary(devices, base, parsed.data.deviceId, now);
    if (!plan.ok) {
      return plan.error.code === 'device_not_found'
        ? apiError('not_found', 'device not found')
        : apiError('conflict', 'device_unavailable');
    }
    const next: PresenceState = { ...plan.value.state, version: before.version + 1 };
    const result = await admin.commitPresence(auth.user.id, snapshot.petId, before.version, next, {
      key: cmd.key,
      requestHash: hash,
    });
    if (result.ok) {
      return json({
        presence: presenceView({ ...plan.value, state: next }),
        replayed: result.replayed,
      });
    }
    if (result.reason === 'conflict') {
      return apiError('conflict', 'idempotency key was used for a different request');
    }
    if (result.reason !== 'stale') return apiError('internal', 'could not move the pet');
  }
  return apiError('conflict', 'busy, please retry');
}
