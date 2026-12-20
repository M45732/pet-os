import type { ExportSocialRows } from '@pet-agent/core';
import type { Database, Json } from '@pet-agent/database';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { SocialAdminDb, SocialReadDb } from './social-types';

type RpcClient = Pick<SupabaseClient<Database>, 'rpc'>;
type ReadClient = Pick<SupabaseClient<Database>, 'from'>;

/** Social commands and the overview through the SQL functions (service role). */
export function createSocialAdminDb(db: RpcClient): SocialAdminDb {
  return {
    async overview(userId) {
      const { data, error } = await db.rpc('app_social_overview', { p_user_id: userId });
      if (error) {
        console.error('app_social_overview failed', error.code);
        return null;
      }
      return data;
    },
    async command(userId, key, hash, command, payload) {
      const { data, error } = await db.rpc('app_social_command', {
        p_user_id: userId,
        p_idempotency_key: key,
        p_request_hash: hash,
        p_command: command,
        p_payload: payload as Json,
      });
      if (error) {
        if (error.code === 'P0422') return { ok: false, reason: 'refused', code: error.message };
        if (error.code === 'P0409') return { ok: false, reason: 'conflict' };
        if (['22023', '22P02', '23514', '23503'].includes(error.code)) {
          return { ok: false, reason: 'invalid' };
        }
        console.error('app_social_command failed', error.code);
        return { ok: false, reason: 'error' };
      }
      const r = data as unknown as { result: Record<string, unknown>; replayed: boolean };
      return { ok: true, result: r.result ?? {}, replayed: r.replayed === true };
    },
  };
}

async function rows(
  q: PromiseLike<{ data: unknown; error: { code: string } | null }>,
  what: string,
): Promise<Record<string, unknown>[]> {
  const { data, error } = await q;
  if (error) throw new Error(`${what} export failed: ${error.code}`);
  return (data ?? []) as Record<string, unknown>[];
}

/** RLS reads (own rows only) for the data export. Visits are capped by the 90-day retention. */
export function createSocialReadDb(client: ReadClient): SocialReadDb {
  return {
    async exportAll(): Promise<ExportSocialRows> {
      const [profile, restrictions, friendships, blocks, visits, reports] = await Promise.all([
        rows(
          client.from('social_profiles').select('friend_code, created_at, code_rotated_at'),
          'social profile',
        ),
        rows(
          client.from('social_restrictions').select('name_hidden, suspended_until, updated_at'),
          'social restrictions',
        ),
        rows(
          client
            .from('friendships')
            .select('user_a, user_b, requested_by, status, created_at, accepted_at')
            .order('created_at'),
          'friendships',
        ),
        rows(
          client.from('user_blocks').select('blocked_user_id, created_at').order('created_at'),
          'blocks',
        ),
        rows(
          client
            .from('pet_visits')
            .select(
              'id, visitor_id, host_id, kind, greeting, gift_item_id, xp, created_at, seen_at',
            )
            .order('created_at'),
          'visits',
        ),
        rows(
          client
            .from('moderation_reports')
            .select('id, reason, note, status, created_at, resolved_at')
            .order('created_at'),
          'reports',
        ),
      ]);
      return { profile, restrictions, friendships, blocks, visits, reports };
    },
  };
}
