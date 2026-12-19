import 'server-only';
import { createHash, randomUUID } from 'node:crypto';
import {
  systemClock,
  type DeviceRow,
  type PresenceRow,
  type PresenceSnapshot,
  type PetActivityRow,
  type PetRow,
  type PetStateRow,
  type ProfileRow,
} from '@pet-agent/core';
import { DB_ERROR } from '@pet-agent/database';
import { createSupabaseAdminClient } from '../supabase/admin';
import { getRequestAuth } from '../supabase/request';
import type { DeviceAdminDb, DeviceHandlerDeps } from './device-handlers';
import type { AdminDb, CommitOutcome, LookupOutcome } from './handlers';
import type { PetHandlerDeps } from './pet-handlers';
import { createRateLimiter } from './rate-limit';

const allow = createRateLimiter(60, 60_000);

function adminDb(): AdminDb | null {
  const db = createSupabaseAdminClient();
  if (!db) return null;
  return {
    async updateProfile(userId, key, requestHash, patch) {
      const { data, error } = await db.rpc('app_update_profile', {
        p_user_id: userId,
        p_idempotency_key: key,
        p_request_hash: requestHash,
        p_patch: { ...patch },
      });
      if (error) {
        if (error.code === DB_ERROR.idempotencyConflict) return { ok: false, reason: 'conflict' };
        if (error.code === DB_ERROR.notFound) return { ok: false, reason: 'not_found' };
        if (error.code === DB_ERROR.checkViolation) return { ok: false, reason: 'invalid' };
        console.error('app_update_profile failed', error.code);
        return { ok: false, reason: 'error' };
      }
      const result = data as unknown as { profile: ProfileRow; replayed: boolean };
      return { ok: true, profile: result.profile, replayed: result.replayed };
    },
    async recordAudit(userId, action, metadata) {
      const { error } = await db.rpc('app_record_audit', {
        p_user_id: userId,
        p_action: action,
        p_target_type: 'user',
        p_target_id: userId,
        p_metadata: (metadata ?? {}) as Record<string, never>,
      });
      if (error) console.error('app_record_audit failed', error.code);
    },
    async lookupCommand(userId, key, requestHash, command): Promise<LookupOutcome> {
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
      if (data === null) return { status: 'none' };
      const stored = data as unknown as { pet: PetRow; state: PetStateRow };
      return { status: 'replay', pet: stored.pet, state: stored.state };
    },
    async commitPetCommand(userId, key, requestHash, plan): Promise<CommitOutcome> {
      const { data, error } = await db.rpc('app_commit_pet_command', {
        p_user_id: userId,
        p_idempotency_key: key,
        p_request_hash: requestHash,
        p_command: plan.command,
        p_pet_id: plan.petId,
        p_expected_version: plan.expectedVersion,
        p_create: plan.create,
        p_pet_patch: plan.petPatch as Record<string, never>,
        p_state: plan.state as unknown as Record<string, never>,
        p_activities: plan.activities,
        p_xp: plan.xp,
        p_events: plan.events as unknown as Record<string, never>[],
      });
      if (error) {
        switch (error.code) {
          case DB_ERROR.idempotencyConflict:
            return { ok: false, reason: 'conflict' };
          case DB_ERROR.staleVersion:
            return { ok: false, reason: 'stale' };
          case DB_ERROR.notFound:
            return { ok: false, reason: 'not_found' };
          case DB_ERROR.uniqueViolation:
            return { ok: false, reason: 'exists' };
          case DB_ERROR.checkViolation:
            return { ok: false, reason: 'invalid' };
          default:
            console.error('app_commit_pet_command failed', error.code);
            return { ok: false, reason: 'error' };
        }
      }
      const result = data as unknown as { pet: PetRow; state: PetStateRow; replayed: boolean };
      return { ok: true, pet: result.pet, state: result.state, replayed: result.replayed };
    },
    async deleteUser(userId) {
      const { error } = await db.auth.admin.deleteUser(userId);
      if (error) console.error('deleteUser failed', error.status);
      return !error;
    },
  };
}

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

function devicesDb(): DeviceAdminDb | null {
  const db = createSupabaseAdminClient();
  if (!db) return null;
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
    async heartbeat(userId, deviceId, tokenHash, beat) {
      const { data, error } = await db.rpc('app_device_heartbeat', {
        p_user_id: userId,
        p_device_id: deviceId,
        p_token_hash: tokenHash,
        p_seq: beat.seq,
        p_foreground: beat.foreground,
        p_user_active: beat.userActive,
        p_client_version: beat.clientVersion,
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

/** Reads every row of a query in pages (the API caps responses at max_rows = 1000). */
async function readAll<T>(
  page: (
    from: number,
    to: number,
  ) => PromiseLike<{ data: T[] | null; error: { code: string } | null }>,
  what: string,
): Promise<T[]> {
  const pageSize = 1000;
  const rows: T[] = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await page(from, from + pageSize - 1);
    if (error) throw new Error(`${what} read failed: ${error.code}`);
    rows.push(...(data ?? []));
    if (!data || data.length < pageSize) break;
  }
  return rows;
}

export const handlerDeps: PetHandlerDeps & DeviceHandlerDeps = {
  async auth(request) {
    const auth = await getRequestAuth(request);
    if (auth.status !== 'ok') return auth;
    const { client, user } = auth;
    const readDevices = async () => {
      const [devices, capabilities, permissions] = await Promise.all([
        readAll(
          (from, to) =>
            client
              .from('devices')
              .select(
                'id, user_id, platform, name, client_version, protocol_version, status, priority, foreground, last_seen_at, last_activity_at, created_at',
              )
              .order('created_at')
              .order('id')
              .range(from, to),
          'devices',
        ),
        readAll(
          (from, to) =>
            client
              .from('device_capabilities')
              .select('device_id, capability')
              .order('device_id')
              .order('capability')
              .range(from, to),
          'device capabilities',
        ),
        readAll(
          (from, to) =>
            client
              .from('device_permissions')
              .select('device_id, permission, granted')
              .order('device_id')
              .order('permission')
              .range(from, to),
          'device permissions',
        ),
      ]);
      return { devices: devices as DeviceRow[], capabilities, permissions };
    };
    const readPetOnce = async () => {
      const { data: pet, error } = await client
        .from('pets')
        .select('*')
        .eq('user_id', user.id)
        .maybeSingle();
      if (error) throw new Error(`pet read failed: ${error.code}`);
      if (!pet) return null;
      const [stateRes, activitiesRes] = await Promise.all([
        client
          .from('pet_states')
          .select('pet_id, state_version, state')
          .eq('pet_id', pet.id)
          .single(),
        client
          .from('pet_activities')
          .select('kind, source, started_at, ended_at')
          .eq('pet_id', pet.id)
          .order('started_at', { ascending: false })
          .limit(20),
      ]);
      if (stateRes.error) throw new Error(`pet state read failed: ${stateRes.error.code}`);
      if (activitiesRes.error) {
        throw new Error(`pet activities read failed: ${activitiesRes.error.code}`);
      }
      return {
        pet: pet as PetRow,
        state: stateRes.data as PetStateRow,
        activities: activitiesRes.data as PetActivityRow[],
      };
    };
    return {
      status: 'ok',
      user: {
        id: user.id,
        email: user.email ?? null,
        createdAt: user.created_at ?? null,
        sessionId: auth.sessionId,
      },
      db: {
        async getProfile() {
          const { data, error } = await client
            .from('profiles')
            .select('*')
            .eq('id', user.id)
            .maybeSingle();
          if (error) throw new Error(`profile read failed: ${error.code}`);
          return data;
        },
        async listPrivacyPreferences() {
          const { data, error } = await client
            .from('privacy_preferences')
            .select('purpose, granted, version, updated_at');
          if (error) throw new Error(`privacy preferences read failed: ${error.code}`);
          return data;
        },
        async listAuditLogs() {
          // Page through all rows: the API caps responses at max_rows (1000).
          const pageSize = 1000;
          const rows = [];
          for (let from = 0; ; from += pageSize) {
            const { data, error } = await client
              .from('audit_logs')
              .select('id, action, target_type, target_id, metadata, created_at')
              .order('created_at', { ascending: false })
              .order('id', { ascending: true })
              .range(from, from + pageSize - 1);
            if (error) throw new Error(`audit log export failed: ${error.code}`);
            rows.push(...data);
            if (data.length < pageSize) break;
          }
          return rows.map((r) => ({
            ...r,
            metadata: (r.metadata ?? {}) as Record<string, unknown>,
          }));
        },
        async getPet() {
          // pets and pet_states are read separately; a command committing in
          // between would mix versions, so retry until both agree.
          for (let attempt = 0; attempt < 3; attempt++) {
            const snapshot = await readPetOnce();
            if (!snapshot || snapshot.pet.state_version === snapshot.state.state_version) {
              return snapshot;
            }
          }
          throw new Error('pet read failed: inconsistent snapshot');
        },
        async listPetsForExport() {
          const pets = await readAll(
            (from, to) => client.from('pets').select('*').order('id').range(from, to),
            'pets',
          );
          const states = await readAll(
            (from, to) =>
              client.from('pet_states').select('pet_id, state').order('pet_id').range(from, to),
            'pet states',
          );
          const byPet = new Map(states.map((s) => [s.pet_id, s.state]));
          return pets.map((p) => ({ ...p, state: byPet.get(p.id) ?? null }));
        },
        listPetActivities() {
          return readAll(
            (from, to) =>
              client
                .from('pet_activities')
                .select('pet_id, kind, source, started_at, ended_at')
                .order('started_at', { ascending: false })
                .order('id')
                .range(from, to),
            'pet activities',
          );
        },
        listPetExperience() {
          return readAll(
            (from, to) =>
              client
                .from('pet_experience')
                .select('pet_id, amount, reason, created_at')
                .order('created_at', { ascending: false })
                .order('id')
                .range(from, to),
            'pet experience',
          );
        },
        async listEvents() {
          const rows = await readAll(
            (from, to) =>
              client
                .from('events')
                .select('id, type, occurred_at, pet_id, source, payload')
                .order('occurred_at', { ascending: false })
                .order('id')
                .range(from, to),
            'events',
          );
          return rows.map((r) => ({ ...r, payload: (r.payload ?? {}) as Record<string, unknown> }));
        },
        async getPresenceSnapshot() {
          const [{ devices, capabilities, permissions }, petRes] = await Promise.all([
            readDevices(),
            client
              .from('pets')
              .select('id')
              .eq('user_id', user.id)
              .order('created_at')
              .limit(1)
              .maybeSingle(),
          ]);
          if (petRes.error) throw new Error(`pet read failed: ${petRes.error.code}`);
          const petId = petRes.data?.id ?? null;
          let presence: PresenceRow | null = null;
          if (petId) {
            const { data, error } = await client
              .from('presence_sessions')
              .select(
                'pet_id, primary_device_id, manual_device_id, reason, since, version, last_transition',
              )
              .eq('pet_id', petId)
              .maybeSingle();
            if (error) throw new Error(`presence read failed: ${error.code}`);
            presence = data;
          }
          return { devices, capabilities, permissions, petId, presence };
        },
        async listDevicesForExport() {
          const { devices, capabilities, permissions } = await readDevices();
          return devices.map((d) => ({
            ...d,
            capabilities: capabilities.filter((c) => c.device_id === d.id).map((c) => c.capability),
            permissions: Object.fromEntries(
              permissions.filter((p) => p.device_id === d.id).map((p) => [p.permission, p.granted]),
            ),
          }));
        },
        listPresenceForExport() {
          return readAll(
            (from, to) =>
              client
                .from('presence_sessions')
                .select('pet_id, primary_device_id, manual_device_id, reason, since, version')
                .order('pet_id')
                .range(from, to),
            'presence',
          );
        },
      },
    };
  },
  admin: adminDb,
  devices: devicesDb,
  clock: systemClock,
  allow,
  sha256: async (input) => createHash('sha256').update(input).digest('hex'),
  randomUuid: () => randomUUID(),
};
