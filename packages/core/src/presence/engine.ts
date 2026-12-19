import {
  PRESENCE_TIMING,
  type Capability,
  type PresenceReason,
  type PresenceRole,
  type PresenceTransition,
  type PresenceView,
} from '@pet-agent/protocol';
import { err, ok, type Result } from '../shared/result';

/**
 * Presence engine (plan section 14, docs/DEVICE_PROTOCOL.md, ADR 0016):
 * decides which device is the pet's primary body. Pure and deterministic:
 * the same devices, stored state and `now` always give the same answer.
 */

export interface PresenceDevice {
  id: string;
  status: 'active' | 'disabled';
  priority: number;
  capabilities: readonly Capability[];
  permissions: Partial<Record<Capability, boolean>>;
  foreground: boolean;
  lastSeenAt: string | null;
  lastActivityAt: string | null;
  createdAt: string;
}

export interface PresenceState {
  primaryDeviceId: string | null;
  manualDeviceId: string | null;
  reason: PresenceReason;
  since: string | null;
  version: number;
  lastTransition: PresenceTransition | null;
}

export const INITIAL_PRESENCE: PresenceState = {
  primaryDeviceId: null,
  manualDeviceId: null,
  reason: 'all_offline',
  since: null,
  version: 0,
  lastTransition: null,
};

export interface PresenceTimingConfig {
  onlineTtlMs: number;
  activityWindowMs: number;
}

export interface PresenceResolution {
  state: PresenceState;
  /** True when the stored state must be updated (primary or manual choice changed). */
  changed: boolean;
  roles: Record<string, PresenceRole>;
  leaseExpiresAt: string | null;
}

const ms = (iso: string | null): number =>
  iso === null ? Number.NEGATIVE_INFINITY : Date.parse(iso);

/** Capability reported by the device AND permission granted by the user (checked separately). */
export function isAllowed(device: PresenceDevice, capability: Capability): boolean {
  return device.capabilities.includes(capability) && device.permissions[capability] === true;
}

export function isOnline(
  device: PresenceDevice,
  now: Date,
  timing: PresenceTimingConfig = PRESENCE_TIMING,
): boolean {
  return now.getTime() - ms(device.lastSeenAt) <= timing.onlineTtlMs;
}

/** A device may carry the pet when it is enabled, online and allowed to render it. */
export function isEligible(
  device: PresenceDevice,
  now: Date,
  timing: PresenceTimingConfig = PRESENCE_TIMING,
): boolean {
  return (
    device.status === 'active' && isAllowed(device, 'render.pet') && isOnline(device, now, timing)
  );
}

/** 2 = visible and used right now, 1 = visible or used, 0 = merely connected. */
export function engagementTier(
  device: PresenceDevice,
  now: Date,
  timing: PresenceTimingConfig = PRESENCE_TIMING,
): number {
  const active = now.getTime() - ms(device.lastActivityAt) <= timing.activityWindowMs;
  return (device.foreground ? 1 : 0) + (active ? 1 : 0);
}

/** Total order for automatic choice; the device id breaks every remaining tie. */
function compareCandidates(
  a: PresenceDevice,
  b: PresenceDevice,
  now: Date,
  timing: PresenceTimingConfig,
): number {
  return (
    engagementTier(b, now, timing) - engagementTier(a, now, timing) ||
    b.priority - a.priority ||
    ms(b.lastActivityAt) - ms(a.lastActivityAt) ||
    ms(b.lastSeenAt) - ms(a.lastSeenAt) ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  );
}

function pickAutomatic(
  eligible: PresenceDevice[],
  current: PresenceDevice | undefined,
  now: Date,
  timing: PresenceTimingConfig,
): { id: string | null; reason: PresenceReason } {
  if (eligible.length === 0) return { id: null, reason: 'all_offline' };
  const best = [...eligible].sort((a, b) => compareCandidates(a, b, now, timing))[0]!;
  if (!current) {
    return { id: best.id, reason: eligible.length === 1 ? 'first_device' : 'previous_offline' };
  }
  // Stickiness: the current body keeps the pet unless another device is
  // strictly more engaged. Prevents flapping between two devices in use.
  if (engagementTier(best, now, timing) > engagementTier(current, now, timing)) {
    return { id: best.id, reason: 'more_active' };
  }
  return { id: current.id, reason: 'unchanged' };
}

function leaseOf(primary: PresenceDevice | undefined, timing: PresenceTimingConfig): string | null {
  if (!primary || primary.lastSeenAt === null) return null;
  return new Date(ms(primary.lastSeenAt) + timing.onlineTtlMs).toISOString();
}

/**
 * Resolve the primary body at `now`.
 * 1. A manual choice always wins while that device is eligible (plan section 14).
 *    It is dropped when the device is removed or disabled; while the device is
 *    offline the pet goes elsewhere and returns when it comes back.
 * 2. Otherwise the most engaged eligible device, with stickiness for the current one.
 * 3. No eligible device: the pet is home (no primary).
 */
export function resolvePresence(
  devices: readonly PresenceDevice[],
  stored: PresenceState,
  now: Date,
  timing: PresenceTimingConfig = PRESENCE_TIMING,
): PresenceResolution {
  const byId = new Map(devices.map((d) => [d.id, d]));
  const eligible = devices.filter((d) => isEligible(d, now, timing));
  const eligibleIds = new Set(eligible.map((d) => d.id));

  const manualDevice = stored.manualDeviceId ? byId.get(stored.manualDeviceId) : undefined;
  const manualDeviceId =
    manualDevice && manualDevice.status === 'active' && isAllowed(manualDevice, 'render.pet')
      ? manualDevice.id
      : null;

  let primaryId: string | null;
  let reason: PresenceReason;
  if (manualDeviceId && eligibleIds.has(manualDeviceId)) {
    primaryId = manualDeviceId;
    reason = 'manual';
  } else {
    const current =
      stored.primaryDeviceId && eligibleIds.has(stored.primaryDeviceId)
        ? byId.get(stored.primaryDeviceId)
        : undefined;
    ({ id: primaryId, reason } = pickAutomatic(eligible, current, now, timing));
  }

  const primaryChanged = primaryId !== stored.primaryDeviceId;
  const changed = primaryChanged || manualDeviceId !== stored.manualDeviceId;
  const at = now.toISOString();
  const state: PresenceState = changed
    ? {
        primaryDeviceId: primaryId,
        manualDeviceId,
        reason: primaryChanged ? reason : stored.reason,
        since: primaryChanged ? at : stored.since,
        version: stored.version + 1,
        lastTransition: primaryChanged
          ? { fromDeviceId: stored.primaryDeviceId, toDeviceId: primaryId, at, reason }
          : stored.lastTransition,
      }
    : stored;

  const roles: Record<string, PresenceRole> = {};
  for (const d of devices) {
    roles[d.id] =
      d.id === state.primaryDeviceId
        ? 'primary'
        : isOnline(d, now, timing)
          ? 'secondary'
          : 'offline';
  }
  const primary = state.primaryDeviceId ? byId.get(state.primaryDeviceId) : undefined;
  return { state, changed, roles, leaseExpiresAt: leaseOf(primary, timing) };
}

export type SelectPrimaryError = {
  code: 'device_not_found' | 'device_unavailable';
  message: string;
};

/**
 * Command `presence.select`: a device id pins the pet to that device (it must be
 * eligible now); null returns to automatic choice.
 */
export function selectPrimary(
  devices: readonly PresenceDevice[],
  stored: PresenceState,
  deviceId: string | null,
  now: Date,
  timing: PresenceTimingConfig = PRESENCE_TIMING,
): Result<PresenceResolution, SelectPrimaryError> {
  if (deviceId !== null) {
    const device = devices.find((d) => d.id === deviceId);
    if (!device) return err({ code: 'device_not_found', message: 'device not found' });
    if (!isEligible(device, now, timing)) {
      return err({ code: 'device_unavailable', message: 'device is offline or not allowed' });
    }
  }
  const resolved = resolvePresence(devices, { ...stored, manualDeviceId: deviceId }, now, timing);
  // Choosing "automatic" while nothing moves still has to be stored.
  const changed = resolved.changed || stored.manualDeviceId !== deviceId;
  const state =
    changed && !resolved.changed
      ? { ...resolved.state, version: stored.version + 1 }
      : resolved.state;
  return ok({ ...resolved, state, changed });
}

export function presenceView(resolution: PresenceResolution): PresenceView {
  const s = resolution.state;
  return {
    primaryDeviceId: s.primaryDeviceId,
    mode: s.manualDeviceId ? 'manual' : 'auto',
    manualDeviceId: s.manualDeviceId,
    reason: s.reason,
    since: s.since,
    leaseExpiresAt: resolution.leaseExpiresAt,
    version: s.version,
    lastTransition: s.lastTransition,
  };
}
