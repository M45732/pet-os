import {
  CAPABILITIES,
  CapabilitySchema,
  DEFAULT_GRANTED,
  DEVICE_PROTOCOL_VERSION,
  MIN_DEVICE_PROTOCOL_VERSION,
  PresenceReasonSchema,
  PresenceTransitionSchema,
  type Capability,
  type DevicePlatform,
  type DeviceView,
  type PresenceRole,
  type RegisterDeviceCommand,
  type UpdateDeviceCommand,
} from '@pet-agent/protocol';
import { err, ok, type Result } from '../shared/result';
import { INITIAL_PRESENCE, isOnline, type PresenceDevice, type PresenceState } from './engine';

/** Row shapes as stored (snake_case); see supabase/migrations/*_phase4_devices.sql. */
export interface DeviceRow {
  id: string;
  user_id: string;
  platform: string;
  name: string;
  client_version: string;
  protocol_version: number;
  status: string;
  priority: number;
  foreground: boolean;
  last_seen_at: string | null;
  last_activity_at: string | null;
  created_at: string;
}
export interface DeviceCapabilityRow {
  device_id: string;
  capability: string;
}
export interface DevicePermissionRow {
  device_id: string;
  permission: string;
  granted: boolean;
}
export interface PresenceRow {
  pet_id: string;
  primary_device_id: string | null;
  manual_device_id: string | null;
  reason: string;
  since: string | null;
  version: number;
  last_transition: unknown;
}

/** Everything the presence engine needs for one user (one consistent read). */
export interface PresenceSnapshot {
  devices: DeviceRow[];
  capabilities: DeviceCapabilityRow[];
  permissions: DevicePermissionRow[];
  petId: string | null;
  presence: PresenceRow | null;
}

export interface DeviceRecord extends PresenceDevice {
  platform: DevicePlatform;
  name: string;
  clientVersion: string;
  protocolVersion: number;
}

const iso = (v: string | null): string | null => (v === null ? null : new Date(v).toISOString());

/** Joins a device row with its capability and permission rows; unknown values are dropped. */
export function deviceFromRows(
  row: DeviceRow,
  capabilities: readonly DeviceCapabilityRow[],
  permissions: readonly DevicePermissionRow[],
): DeviceRecord {
  const caps = capabilities
    .filter((c) => c.device_id === row.id)
    .flatMap((c) => {
      const parsed = CapabilitySchema.safeParse(c.capability);
      return parsed.success ? [parsed.data] : [];
    })
    .sort((a, b) => CAPABILITIES.indexOf(a) - CAPABILITIES.indexOf(b));
  const perms: Partial<Record<Capability, boolean>> = {};
  for (const p of permissions) {
    if (p.device_id !== row.id) continue;
    const parsed = CapabilitySchema.safeParse(p.permission);
    if (parsed.success) perms[parsed.data] = p.granted;
  }
  return {
    id: row.id,
    platform: row.platform as DevicePlatform,
    name: row.name,
    clientVersion: row.client_version,
    protocolVersion: row.protocol_version,
    status: row.status === 'disabled' ? 'disabled' : 'active',
    priority: row.priority,
    capabilities: caps,
    permissions: perms,
    foreground: row.foreground,
    lastSeenAt: iso(row.last_seen_at),
    lastActivityAt: iso(row.last_activity_at),
    createdAt: new Date(row.created_at).toISOString(),
  };
}

export function presenceStateFromRow(row: PresenceRow | null): PresenceState {
  if (!row) return INITIAL_PRESENCE;
  const reason = PresenceReasonSchema.safeParse(row.reason);
  const transition = PresenceTransitionSchema.safeParse(row.last_transition);
  return {
    primaryDeviceId: row.primary_device_id,
    manualDeviceId: row.manual_device_id,
    reason: reason.success ? reason.data : 'unchanged',
    since: iso(row.since),
    version: row.version,
    lastTransition: transition.success ? transition.data : null,
  };
}

export function deviceView(device: DeviceRecord, role: PresenceRole, now: Date): DeviceView {
  return {
    id: device.id,
    platform: device.platform,
    name: device.name,
    clientVersion: device.clientVersion,
    protocolVersion: device.protocolVersion,
    status: device.status,
    priority: device.priority,
    capabilities: [...device.capabilities],
    permissions: { ...device.permissions },
    online: isOnline(device, now),
    foreground: device.foreground,
    role,
    lastSeenAt: device.lastSeenAt,
    lastActivityAt: device.lastActivityAt,
    createdAt: device.createdAt,
  };
}

/** Highest protocol version both sides speak, or an error (HTTP 426 at the API). */
export function negotiateProtocol(range: {
  min: number;
  max: number;
}): Result<number, { code: 'unsupported_protocol'; message: string }> {
  const version = Math.min(range.max, DEVICE_PROTOCOL_VERSION);
  if (version < Math.max(range.min, MIN_DEVICE_PROTOCOL_VERSION)) {
    return err({
      code: 'unsupported_protocol',
      message: `server speaks device protocol ${MIN_DEVICE_PROTOCOL_VERSION}..${DEVICE_PROTOCOL_VERSION}`,
    });
  }
  return ok(version);
}

export interface RegisterDevicePlan {
  deviceId: string;
  platform: DevicePlatform;
  name: string;
  clientVersion: string;
  protocolVersion: number;
  capabilities: Capability[];
  /** Initial permissions: rendering and touch on, everything else off. */
  permissions: { permission: Capability; granted: boolean }[];
}

export function planRegisterDevice(
  cmd: RegisterDeviceCommand,
  deviceId: string,
): Result<RegisterDevicePlan, { code: 'unsupported_protocol'; message: string }> {
  const version = negotiateProtocol(cmd.protocolVersions);
  if (!version.ok) return version;
  return ok({
    deviceId,
    platform: cmd.platform,
    name: cmd.name,
    clientVersion: cmd.clientVersion,
    protocolVersion: version.value,
    capabilities: [...cmd.capabilities],
    permissions: cmd.capabilities.map((c) => ({
      permission: c,
      granted: DEFAULT_GRANTED.includes(c),
    })),
  });
}

export interface UpdateDevicePlan {
  patch: { name?: string; priority?: number; status?: 'active' | 'disabled' };
  permissions: { permission: Capability; granted: boolean }[];
}

/** Permissions can only be set for capabilities the device reported (plan section 13). */
export function planUpdateDevice(
  device: DeviceRecord,
  cmd: UpdateDeviceCommand,
): Result<UpdateDevicePlan, { code: 'capability_missing'; message: string }> {
  const permissions: UpdateDevicePlan['permissions'] = [];
  for (const [key, granted] of Object.entries(cmd.permissions ?? {})) {
    const cap = key as Capability;
    if (granted === undefined) continue;
    if (!device.capabilities.includes(cap)) {
      return err({ code: 'capability_missing', message: `device does not report ${cap}` });
    }
    permissions.push({ permission: cap, granted });
  }
  const patch: UpdateDevicePlan['patch'] = {};
  if (cmd.name !== undefined) patch.name = cmd.name;
  if (cmd.priority !== undefined) patch.priority = cmd.priority;
  if (cmd.enabled !== undefined) patch.status = cmd.enabled ? 'active' : 'disabled';
  return ok({ patch, permissions });
}

/** Payload of the `device.presence.changed` event (low sensitivity: ids only). */
export function presenceEventPayload(state: PresenceState): Record<string, unknown> {
  return {
    version: state.version,
    primaryDeviceId: state.primaryDeviceId,
    manualDeviceId: state.manualDeviceId,
    reason: state.reason,
    transition: state.lastTransition,
  };
}
