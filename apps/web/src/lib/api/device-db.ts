import type { DeviceRow, PresenceRow, PresenceSnapshot } from '@pet-agent/core';
import { DB_ERROR, type Database } from '@pet-agent/database';
import { DEFAULT_GRANTED } from '@pet-agent/protocol';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { DeviceAdminDb } from './device-handlers';

function snapshotFromJson(data: unknown): PresenceSnapshot {
  const raw = data as {
    devices: DeviceRow[];
    capabilities: PresenceSnapshot['capabilities'];
    permissions: PresenceSnapshot['permissions'];
    pet_id: string | null;
    presence: PresenceRow | null;
  };
  return {
    devices: raw.devices,
    capabilities: raw.capabilities,
    permissions: raw.permissions,
    petId: raw.pet_id,
    presence: raw.presence,
  };
}

/** The part of the Supabase client the device functions need (tests pass a pg adapter). */
export type RpcClient = Pick<SupabaseClient<Database>, 'rpc'>;

/** Device and presence writes through the phase 4 SQL functions (service role). */
export function createDevicesDb(db: RpcClient): DeviceAdminDb {
  const fail = (what: string, code: string) => {
    console.error(`${what} failed`, code);
    return { ok: false as const, reason: 'error' as const };
  };
  return {
    async presenceSnapshot(userId) {
      const { data, error } = await db.rpc('presence_snapshot', { p_user_id: userId });
      if (error) throw new Error(`presence snapshot failed: ${error.code}`);
      return snapshotFromJson(data);
    },
    async registerDevice(userId, key, requestHash, plan, tokenHash, authSessionId) {
      const { data, error } = await db.rpc('app_register_device', {
        p_user_id: userId,
        p_idempotency_key: key,
        p_request_hash: requestHash,
        p_device: {
          id: plan.deviceId,
          platform: plan.platform,
          name: plan.name,
          client_version: plan.clientVersion,
          protocol_version: plan.protocolVersion,
          capabilities: plan.capabilities,
          permissions: plan.permissions,
        },
        p_token_hash: tokenHash,
        p_auth_session_id: authSessionId,
      });
      if (error) {
        if (error.code === DB_ERROR.idempotencyConflict) return { ok: false, reason: 'conflict' };
        if (error.code === DB_ERROR.tooMany) return { ok: false, reason: 'limit' };
        if (error.code === DB_ERROR.uniqueViolation) return { ok: false, reason: 'exists' };
        if (error.code === DB_ERROR.checkViolation) return { ok: false, reason: 'invalid' };
        return fail('app_register_device', error.code);
      }
      const result = data as unknown as { device: DeviceRow; replayed: boolean };
      return { ok: true, device: result.device, replayed: result.replayed };
    },
    async heartbeat(userId, deviceId, tokenHash, beat, authSessionId) {
      const { data, error } = await db.rpc('app_device_heartbeat', {
        p_user_id: userId,
        p_device_id: deviceId,
        p_token_hash: tokenHash,
        p_seq: beat.seq,
        p_foreground: beat.foreground,
        p_user_active: beat.userActive,
        p_client_version: beat.clientVersion,
        p_auth_session_id: authSessionId,
        p_capabilities: beat.capabilities ?? null,
        p_default_granted: [...DEFAULT_GRANTED],
        p_active_ago_ms: beat.activeAgoMs,
      });
      if (error) {
        if (error.code === DB_ERROR.deviceUnauthorised)
          return { ok: false, reason: 'unauthorised' };
        if (error.code === DB_ERROR.replayed) return { ok: false, reason: 'replayed' };
        return fail('app_device_heartbeat', error.code);
      }
      return {
        ok: true,
        snapshot: snapshotFromJson(data),
        now: (data as unknown as { now: string }).now,
      };
    },
    async commitPresence(userId, petId, expectedVersion, state, command) {
      const { data, error } = await db.rpc('app_commit_presence', {
        p_user_id: userId,
        p_pet_id: petId,
        p_expected_version: expectedVersion,
        p_state: {
          primary_device_id: state.primaryDeviceId,
          manual_device_id: state.manualDeviceId,
          reason: state.reason,
          since: state.since,
          version: state.version,
          last_transition: state.lastTransition,
        },
        p_idempotency_key: command?.key ?? null,
        p_request_hash: command?.requestHash ?? null,
      });
      if (error) {
        if (error.code === DB_ERROR.staleVersion) return { ok: false, reason: 'stale' };
        // Two first commits racing: the loser sees the primary key, i.e. a stale version.
        if (error.code === DB_ERROR.uniqueViolation) return { ok: false, reason: 'stale' };
        if (error.code === DB_ERROR.notFound) return { ok: false, reason: 'not_found' };
        if (error.code === DB_ERROR.idempotencyConflict) return { ok: false, reason: 'conflict' };
        return fail('app_commit_presence', error.code);
      }
      const result = data as unknown as { presence: PresenceRow; replayed: boolean };
      return { ok: true, presence: result.presence, replayed: result.replayed };
    },
    async lookupStored(userId, key, requestHash, command) {
      const { data, error } = await db.rpc('app_lookup_command', {
        p_user_id: userId,
        p_idempotency_key: key,
        p_request_hash: requestHash,
        p_command: command,
      });
      if (error) {
        if (error.code === DB_ERROR.idempotencyConflict) return { status: 'conflict' };
        console.error('app_lookup_command failed', error.code);
        return { status: 'error' };
      }
      return data === null ? { status: 'none' } : { status: 'replay', response: data };
    },
    async updateDevice(userId, key, requestHash, deviceId, plan) {
      const { data, error } = await db.rpc('app_update_device', {
        p_user_id: userId,
        p_idempotency_key: key,
        p_request_hash: requestHash,
        p_device_id: deviceId,
        p_patch: plan.patch,
        p_permissions: plan.permissions,
      });
      if (error) {
        if (error.code === DB_ERROR.idempotencyConflict) return { ok: false, reason: 'conflict' };
        if (error.code === DB_ERROR.notFound) return { ok: false, reason: 'not_found' };
        if (error.code === DB_ERROR.checkViolation || error.code === DB_ERROR.invalidParameter) {
          return { ok: false, reason: 'invalid' };
        }
        return fail('app_update_device', error.code);
      }
      const result = data as unknown as { device: DeviceRow; replayed: boolean };
      return { ok: true, device: result.device, replayed: result.replayed };
    },
    async revokeDevice(userId, key, requestHash, deviceId) {
      const { data, error } = await db.rpc('app_revoke_device', {
        p_user_id: userId,
        p_idempotency_key: key,
        p_request_hash: requestHash,
        p_device_id: deviceId,
      });
      if (error) {
        if (error.code === DB_ERROR.idempotencyConflict) return { ok: false, reason: 'conflict' };
        if (error.code === DB_ERROR.notFound) return { ok: false, reason: 'not_found' };
        return fail('app_revoke_device', error.code);
      }
      return { ok: true, replayed: (data as unknown as { replayed: boolean }).replayed };
    },
  };
}
