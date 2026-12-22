import {
  codeFromBytes,
  evaluatePet,
  formatPairingCode,
  parseDeviceToken,
  petRecordFromRows,
  planRegisterDevice,
} from '@pet-agent/core';
import {
  DEVICE_PAIRING_TTL_MS,
  DEVICE_TOKEN_HEADER,
  PairBodyCommandSchema,
  PRESENCE_TIMING,
  type BodyState,
} from '@pet-agent/protocol';
import { deviceAsSeen, processHeartbeat, type DeviceHandlerDeps } from './device-handlers';
import { authenticate } from './handlers';
import { apiError, json, readJson, validationError } from './http';
import type { PetSnapshot } from './pet-read';

/**
 * Physical pet bodies and other headless devices (phase 10, ADR 0025): paired by a
 * one-time code, then authenticated by the device token alone.
 */
export interface BodyAdminDb {
  createPairingCode(
    userId: string,
    codeHash: string,
    expiresAt: string,
  ): Promise<'ok' | 'limit' | 'error'>;
  pair(
    codeHash: string,
    device: Record<string, unknown>,
    tokenHash: string,
  ): Promise<
    | { ok: true; deviceId: string; userId: string; protocolVersion: number }
    | { ok: false; reason: 'invalid_code' | 'limit' | 'exists' | 'invalid' | 'error' }
  >;
  /** The owner of an embedded device whose token matches, else null. */
  owner(deviceId: string, tokenHash: string): Promise<string | null>;
  getPet(userId: string): Promise<PetSnapshot | null>;
  awayOnAdventure(petId: string, now: Date): Promise<boolean>;
}

export interface BodyHandlerDeps extends DeviceHandlerDeps {
  bodies(): BodyAdminDb | null;
  randomBytes(n: number): Uint8Array;
}

const PAIRING_CODE_LENGTH = 10;

/** POST /api/v1/devices/pairing-codes — signed-in user; the code is shown once. */
export async function createDevicePairingCode(
  deps: BodyHandlerDeps,
  request: Request,
): Promise<Response> {
  const { auth, response } = await authenticate(deps, request);
  if (!auth) return response;
  const db = deps.bodies();
  if (!db) return apiError('unavailable', 'backend not configured');
  // 32 symbols divide 256 evenly: 50 random bits per code, valid for 10 minutes, single use.
  const code = codeFromBytes(deps.randomBytes(PAIRING_CODE_LENGTH), PAIRING_CODE_LENGTH);
  const expiresAt = new Date(deps.clock.now().getTime() + DEVICE_PAIRING_TTL_MS).toISOString();
  const res = await db.createPairingCode(auth.user.id, await deps.sha256(code), expiresAt);
  if (res === 'limit') return apiError('conflict', 'too_many_pairing_codes');
  if (res === 'error') return apiError('internal', 'could not create a pairing code');
  return json({ code: formatPairingCode(code), expiresAt }, 201);
}

/** POST /api/v1/devices/pair — no session: the body redeems the code once. */
export async function pairBody(deps: BodyHandlerDeps, request: Request): Promise<Response> {
  const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown';
  if (!deps.allow(`device-pair:${ip}`))
    return apiError('rate_limited', 'too many pairing attempts');
  const body = await readJson(request);
  if (body === undefined) return apiError('bad_request', 'invalid JSON body');
  const parsed = PairBodyCommandSchema.safeParse(body);
  if (!parsed.success) return validationError(parsed.error);
  const plan = planRegisterDevice(
    {
      platform: 'embedded',
      name: parsed.data.name,
      clientVersion: parsed.data.clientVersion,
      protocolVersions: parsed.data.protocolVersions,
      capabilities: parsed.data.capabilities,
      secret: parsed.data.secret,
    },
    deps.randomUuid(),
  );
  if (!plan.ok) return apiError('upgrade_required', plan.error.code);
  const db = deps.bodies();
  if (!db) return apiError('unavailable', 'backend not configured');
  const p = plan.value;
  const res = await db.pair(
    await deps.sha256(parsed.data.code),
    {
      id: p.deviceId,
      platform: p.platform,
      name: p.name,
      client_version: p.clientVersion,
      protocol_version: p.protocolVersion,
      capabilities: p.capabilities,
      permissions: p.permissions,
    },
    await deps.sha256(parsed.data.secret),
  );
  if (!res.ok) {
    switch (res.reason) {
      case 'invalid_code':
        return apiError('not_found', 'invalid_pairing_code');
      case 'limit':
        return apiError('conflict', 'too_many_devices');
      case 'exists':
        return apiError('conflict', 'device_exists');
      case 'invalid':
        return apiError('bad_request', 'invalid device values');
      default:
        return apiError('internal', 'could not pair');
    }
  }
  return json({ deviceId: res.deviceId, protocolVersion: res.protocolVersion }, 201);
}

async function bodyAuth(deps: BodyHandlerDeps, request: Request) {
  const token = parseDeviceToken(request.headers.get(DEVICE_TOKEN_HEADER));
  if (!token) return { response: apiError('forbidden', 'device_unknown') };
  // Before the token is checked only the caller's address is limited (made-up device
  // ids must not fill the limiter); the per-device limit follows authentication.
  const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown';
  if (!deps.allow(`device-ip:${ip}`)) {
    return { response: apiError('rate_limited', 'too many requests') };
  }
  const db = deps.bodies();
  if (!db) return { response: apiError('unavailable', 'backend not configured') };
  const userId = await db.owner(token.deviceId, await deps.sha256(token.secret));
  if (!userId) return { response: apiError('forbidden', 'device_unknown') };
  if (!deps.allow(`device:${token.deviceId}`)) {
    return { response: apiError('rate_limited', 'too many requests') };
  }
  return { token, userId, db };
}

/** POST /api/v1/devices/body/heartbeat — device token only (embedded devices). */
export async function bodyHeartbeat(deps: BodyHandlerDeps, request: Request): Promise<Response> {
  const a = await bodyAuth(deps, request);
  if (!a.token) return a.response;
  return processHeartbeat(deps, a.userId, a.token, request, null);
}

/** GET /api/v1/devices/body/pet — what the body shows; device token only. */
export async function getBodyState(deps: BodyHandlerDeps, request: Request): Promise<Response> {
  const a = await bodyAuth(deps, request);
  if (!a.token) return a.response;
  const devices = deps.devices();
  if (!devices) return apiError('unavailable', 'backend not configured');
  const now = deps.clock.now();
  const seen = deviceAsSeen(await devices.presenceSnapshot(a.userId), a.token.deviceId, now);
  if (!seen) return apiError('forbidden', 'device_unknown');
  const allowed = seen.device.status === 'active' && seen.device.permissions['render.pet'] === true;
  const found = allowed ? await a.db.getPet(a.userId) : null;
  const pet = found
    ? evaluatePet(petRecordFromRows(found.pet, found.state, found.activities), now)
    : null;
  const state: BodyState = {
    pet,
    role: seen.role,
    away: pet ? await a.db.awayOnAdventure(pet.id, now) : false,
    nextPollMs: PRESENCE_TIMING.heartbeatIntervalMs,
  };
  return json(state);
}
