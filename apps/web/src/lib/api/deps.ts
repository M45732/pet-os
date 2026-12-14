import 'server-only';
import { createHash } from 'node:crypto';
import { systemClock, type ProfileRow } from '@pet-agent/core';
import { DB_ERROR } from '@pet-agent/database';
import { createSupabaseAdminClient } from '../supabase/admin';
import { getRequestAuth } from '../supabase/request';
import type { AdminDb, HandlerDeps } from './handlers';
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
    async deleteUser(userId) {
      const { error } = await db.auth.admin.deleteUser(userId);
      if (error) console.error('deleteUser failed', error.status);
      return !error;
    },
  };
}

export const handlerDeps: HandlerDeps = {
  async auth(request) {
    const auth = await getRequestAuth(request);
    if (auth.status !== 'ok') return auth;
    const { client, user } = auth;
    return {
      status: 'ok',
      user: { id: user.id, email: user.email ?? null, createdAt: user.created_at ?? null },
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
      },
    };
  },
  admin: adminDb,
  clock: systemClock,
  allow,
  sha256: async (input) => createHash('sha256').update(input).digest('hex'),
};
