import { DB_ERROR, type Database, type Json } from '@pet-agent/database';
import type { SupabaseClient } from '@supabase/supabase-js';
import { readPetSnapshot } from './pet-read';
import type { BodyAdminDb } from './body-handlers';

type AdminClient = Pick<SupabaseClient<Database>, 'rpc' | 'from'>;

/** Pairing and device-token reads for embedded bodies (service role, ADR 0025). */
export function createBodyAdminDb(db: AdminClient): BodyAdminDb {
  return {
    async createPairingCode(userId, codeHash, expiresAt) {
      const { error } = await db.rpc('app_create_device_pairing_code', {
        p_user_id: userId,
        p_code_hash: codeHash,
        p_expires_at: expiresAt,
      });
      if (!error) return 'ok';
      if (error.code === DB_ERROR.tooMany) return 'limit';
      console.error('app_create_device_pairing_code failed', error.code);
      return 'error';
    },
    async pair(codeHash, device, tokenHash) {
      const { data, error } = await db.rpc('app_device_pair', {
        p_code_hash: codeHash,
        p_device: device as unknown as Json,
        p_token_hash: tokenHash,
      });
      if (error) {
        if (error.code === DB_ERROR.notFound) return { ok: false, reason: 'invalid_code' };
        if (error.code === DB_ERROR.tooMany) return { ok: false, reason: 'limit' };
        if (error.code === DB_ERROR.uniqueViolation) return { ok: false, reason: 'exists' };
        if (error.code === DB_ERROR.checkViolation || error.code === DB_ERROR.invalidParameter) {
          return { ok: false, reason: 'invalid' };
        }
        console.error('app_device_pair failed', error.code);
        return { ok: false, reason: 'error' };
      }
      const r = data as unknown as {
        device: { id: string; protocol_version: number };
        user_id: string;
      };
      return {
        ok: true,
        deviceId: r.device.id,
        userId: r.user_id,
        protocolVersion: r.device.protocol_version,
      };
    },
    async owner(deviceId, tokenHash) {
      const { data, error } = await db.rpc('app_device_owner', {
        p_device_id: deviceId,
        p_token_hash: tokenHash,
      });
      if (error) {
        if (error.code === DB_ERROR.deviceUnauthorised) return null;
        throw new Error(`device owner lookup failed: ${error.code}`);
      }
      return data as unknown as string;
    },
    getPet(userId) {
      return readPetSnapshot(db, userId);
    },
    async awayOnAdventure(petId, now) {
      const { data, error } = await db
        .from('adventures')
        .select('ends_at, claimed_at')
        .eq('pet_id', petId)
        .is('claimed_at', null)
        .limit(1);
      if (error) throw new Error(`adventure read failed: ${error.code}`);
      const open = data?.[0];
      return !!open && now.getTime() < Date.parse(open.ends_at);
    },
  };
}
