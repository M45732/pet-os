import type { AdventureRow, ExportProgressRows } from '@pet-agent/core';
import type { Database, Json } from '@pet-agent/database';
import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  AchievementRow,
  InventoryRow,
  ProgressAdminDb,
  ProgressCommandOutcome,
  ProgressReadDb,
  StatsRow,
} from './progress-types';

type RpcClient = Pick<SupabaseClient<Database>, 'rpc'>;
type ReadClient = Pick<SupabaseClient<Database>, 'from'>;

const INVENTORY_COLUMNS = 'id, pet_id, item_id, source, slot, acquired_at';
const ADVENTURE_COLUMNS = 'id, pet_id, adventure_id, started_at, ends_at, outcome, claimed_at';

/** Phase 8 commands through the SQL functions (service role). */
export function createProgressAdminDb(db: RpcClient): ProgressAdminDb {
  return {
    async command(userId, key, hash, command, petId, payload): Promise<ProgressCommandOutcome> {
      const { data, error } = await db.rpc('app_progress_command', {
        p_user_id: userId,
        p_idempotency_key: key,
        p_request_hash: hash,
        p_command: command,
        p_pet_id: petId,
        p_payload: payload as Json,
      });
      if (error) {
        if (error.code === 'P0422') return { ok: false, reason: 'refused', code: error.message };
        const map: Record<string, 'conflict' | 'not_found' | 'invalid'> = {
          P0409: 'conflict',
          P0404: 'not_found',
          '22023': 'invalid',
        };
        const reason = map[error.code];
        if (!reason) console.error('app_progress_command failed', error.code);
        return { ok: false, reason: reason ?? 'error' };
      }
      const r = data as unknown as Omit<Extract<ProgressCommandOutcome, { ok: true }>, 'ok'>;
      return { ok: true, ...r };
    },
    async unlockAchievements(userId, petId, unlocks) {
      const { data, error } = await db.rpc('app_unlock_achievements', {
        p_user_id: userId,
        p_pet_id: petId,
        p_unlocks: unlocks as unknown as Json,
      });
      if (error) {
        console.error('app_unlock_achievements failed', error.code);
        return null;
      }
      return (data as unknown as string[]) ?? [];
    },
    async stats(userId, petId) {
      const { data, error } = await db.rpc('app_progress_stats', {
        p_user_id: userId,
        p_pet_id: petId,
      });
      if (error) {
        console.error('app_progress_stats failed', error.code);
        return null;
      }
      return data as unknown as StatsRow;
    },
  };
}

function must<T>(res: { data: T | null; error: { code: string } | null }, what: string): T {
  if (res.error) throw new Error(`${what} read failed: ${res.error.code}`);
  return res.data as T;
}

async function readAll(
  client: ReadClient,
  table: 'inventory_items' | 'adventures_visible' | 'achievements',
  columns: string,
  orderBy: string,
) {
  const rows: Record<string, unknown>[] = [];
  for (let from = 0; ; from += 1000) {
    // Tables and the view share one paging loop; the overloads cannot take the union.
    const { data, error } = await client
      .from(table as 'achievements')
      .select(columns)
      .order(orderBy as never)
      .range(from, from + 999);
    if (error) throw new Error(`${table} export failed: ${error.code}`);
    rows.push(...((data ?? []) as unknown as Record<string, unknown>[]));
    if (!data || data.length < 1000) break;
  }
  return rows;
}

/** RLS reads as the signed-in user (PostgREST). */
export function createProgressReadDb(client: ReadClient): ProgressReadDb {
  return {
    async listInventory(petId) {
      return must(
        await client
          .from('inventory_items')
          .select(INVENTORY_COLUMNS)
          .eq('pet_id', petId)
          .order('acquired_at'),
        'inventory',
      ) as unknown as InventoryRow[];
    },
    async listAdventures(petId, limit) {
      return must(
        await client
          .from('adventures_visible')
          .select(ADVENTURE_COLUMNS)
          .eq('pet_id', petId)
          .order('started_at', { ascending: false })
          .limit(limit),
        'adventures',
      ) as unknown as AdventureRow[];
    },
    async listAchievements(petId) {
      return must(
        await client
          .from('achievements')
          .select('achievement_id, unlocked_at')
          .eq('pet_id', petId)
          .order('unlocked_at'),
        'achievements',
      ) as unknown as AchievementRow[];
    },
    async exportAll(): Promise<ExportProgressRows> {
      const [inventory, adventures, achievements] = await Promise.all([
        readAll(client, 'inventory_items', INVENTORY_COLUMNS, 'acquired_at'),
        readAll(client, 'adventures_visible', ADVENTURE_COLUMNS, 'started_at'),
        readAll(client, 'achievements', 'pet_id, achievement_id, unlocked_at', 'unlocked_at'),
      ]);
      return { inventory, adventures, achievements };
    },
  };
}
