import type { AdventureRow, ExportProgressRows, PetRow, PetStateRow } from '@pet-agent/core';
import type { Row } from '@pet-agent/database';

/** Row shapes and database interfaces of the phase 8 API (ADR 0021). */

export type InventoryRow = Omit<Row<'inventory_items'>, 'user_id'>;
export interface AchievementRow {
  achievement_id: string;
  unlocked_at: string;
}

/** RLS reads as the signed-in user. */
export interface ProgressReadDb {
  listInventory(petId: string): Promise<InventoryRow[]>;
  /** The open adventure (not collected) and the last few collected ones, newest first. */
  listAdventures(petId: string, limit: number): Promise<AdventureRow[]>;
  listAchievements(petId: string): Promise<AchievementRow[]>;
  /** Everything of phase 8 for the data export (paged, complete). */
  exportAll(): Promise<ExportProgressRows>;
}

export interface StatsRow {
  feeds: number;
  plays: number;
  adventures: number;
  /** Lifetime started adventures (outcome seed; survives history retention). */
  adventures_started?: number;
  items: number;
  decorations_placed: number;
}

export type ProgressCommandName = 'item.equip' | 'adventure.start' | 'adventure.claim';

export type ProgressCommandOutcome =
  | {
      ok: true;
      pet: PetRow;
      state: PetStateRow;
      result: Record<string, unknown>;
      replayed: boolean;
    }
  | { ok: false; reason: 'refused'; code: string }
  | { ok: false; reason: 'conflict' | 'not_found' | 'invalid' | 'error' };

/** Service-role commands (SQL functions in the phase 8 migration). */
export interface ProgressAdminDb {
  command(
    userId: string,
    key: string,
    hash: string,
    command: ProgressCommandName,
    petId: string,
    payload: Record<string, unknown>,
  ): Promise<ProgressCommandOutcome>;
  /** Returns the newly unlocked ids (idempotent), or null on error. */
  unlockAchievements(
    userId: string,
    petId: string,
    unlocks: { id: string; reward: string | null }[],
  ): Promise<string[] | null>;
  stats(userId: string, petId: string): Promise<StatsRow | null>;
}
