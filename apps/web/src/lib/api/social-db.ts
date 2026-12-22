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
      const r = data as unknown as {
        result?: Record<string, unknown>;
        replayed?: boolean;
        refused?: unknown;
      };
      // friend.request returns its refusals so the attempt it counted is kept.
      if (typeof r.refused === 'string') return { ok: false, reason: 'refused', code: r.refused };
      return { ok: true, result: r.result ?? {}, replayed: r.replayed === true };
    },
    async lookup(userId, key, hash, command) {
      const { data, error } = await db.rpc('app_lookup_command', {
        p_user_id: userId,
        p_idempotency_key: key,
        p_request_hash: hash,
        p_command: command,
      });
      if (error) {
        if (error.code === 'P0409') return 'conflict';
        console.error('app_lookup_command failed', error.code);
        return 'error';
      }
      return data === null ? 'none' : 'replay';
    },
  };
}

const PAGE = 1000;

/** All own rows, page by page in a fixed order (PostgREST caps one response). */
async function rows(
  page: (
    from: number,
    to: number,
  ) => PromiseLike<{ data: unknown; error: { code: string } | null }>,
  what: string,
): Promise<Record<string, unknown>[]> {
  const all: Record<string, unknown>[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1);
    if (error) throw new Error(`${what} export failed: ${error.code}`);
    const list = (data ?? []) as Record<string, unknown>[];
    all.push(...list);
    if (list.length < PAGE) return all;
  }
}

/** RLS reads (own rows only) for the data export. Visits are capped by the 90-day retention. */
export function createSocialReadDb(client: ReadClient): SocialReadDb {
  return {
    async exportAll(): Promise<ExportSocialRows> {
      const [profile, restrictions, friendships, blocks, visits, reports, requestAttempts] =
        await Promise.all([
          rows(
            (from, to) =>
              client
                .from('social_profiles')
                .select('friend_code, created_at, code_rotated_at')
                .order('user_id')
                .range(from, to),
            'social profile',
          ),
          rows(
            (from, to) =>
              client
                .from('social_restrictions')
                .select('name_hidden, suspended_until, updated_at')
                .order('user_id')
                .range(from, to),
            'social restrictions',
          ),
          rows(
            (from, to) =>
              client
                .from('friendships')
                .select('user_a, user_b, requested_by, status, created_at, accepted_at')
                .order('created_at')
                .order('user_a')
                .order('user_b')
                .range(from, to),
            'friendships',
          ),
          rows(
            (from, to) =>
              client
                .from('user_blocks')
                .select('blocked_user_id, created_at')
                .order('created_at')
                .order('blocked_user_id')
                .range(from, to),
            'blocks',
          ),
          rows(
            (from, to) =>
              client
                .from('pet_visits_visible')
                .select(
                  'id, visitor_id, host_id, kind, greeting, gift_item_id, xp, created_at, seen_at',
                )
                .order('created_at')
                .order('id')
                .range(from, to),
            'visits',
          ),
          rows(
            (from, to) =>
              client
                .from('moderation_reports')
                .select('id, reason, note, status, created_at, resolved_at')
                .order('created_at')
                .order('id')
                .range(from, to),
            'reports',
          ),
          rows(
            (from, to) =>
              client
                .from('social_request_attempts')
                .select('created_at')
                .order('created_at')
                .order('id')
                .range(from, to),
            'friend request attempts',
          ),
        ]);
      return { profile, restrictions, friendships, blocks, visits, reports, requestAttempts };
    },
  };
}
