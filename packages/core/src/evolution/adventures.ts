import {
  type AdventureId,
  type AdventureOutcome,
  type AdventureView,
  type ItemId,
  type PetView,
  type ProgressRefusal,
} from '@pet-agent/protocol';
import { fnv1a, mulberry32 } from '../life/prng';
import { ADVENTURE_MIN_ENERGY, ADVENTURES, DUPLICATE_FIND_XP, STAGE_ORDER } from './catalogue';

/** Why an adventure cannot start now, or null. `pet` is evaluated at `now`. */
export function adventureRefusal(
  pet: PetView,
  adventureId: AdventureId,
  hasOpenAdventure: boolean,
): ProgressRefusal | null {
  const def = ADVENTURES[adventureId];
  if (pet.stage === 'egg') return 'not_hatched';
  if (hasOpenAdventure) return 'already_away';
  if (STAGE_ORDER[pet.stage] < STAGE_ORDER[def.minStage]) return 'stage_too_low';
  if (pet.level < def.minLevel) return 'level_too_low';
  if (pet.state.mode === 'asleep') return 'pet_asleep';
  if (pet.state.needs.energy < ADVENTURE_MIN_ENERGY) return 'too_tired';
  return null;
}

export interface AdventurePlan {
  adventureId: AdventureId;
  startedAt: string;
  endsAt: string;
  outcome: AdventureOutcome;
}

/**
 * Plans an adventure. The outcome is fixed at the start from a seed (pet id and
 * the number of earlier adventures), so retries and replays give the same result
 * and nobody can re-roll it. Owned items become a little XP instead.
 */
export function planAdventure(
  petId: string,
  adventureId: AdventureId,
  previousAdventures: number,
  owned: ReadonlySet<string>,
  now: Date,
): AdventurePlan {
  const def = ADVENTURES[adventureId];
  const rnd = mulberry32(fnv1a(`adventure:${petId}:${previousAdventures}:${adventureId}`));
  const found = rnd() < def.findChance;
  const pick: ItemId | null = found
    ? (def.finds[Math.floor(rnd() * def.finds.length)] ?? null)
    : null;
  const story = def.stories[Math.floor(rnd() * def.stories.length)] ?? def.stories[0]!;
  const duplicate = pick !== null && owned.has(pick);
  return {
    adventureId,
    startedAt: now.toISOString(),
    endsAt: new Date(now.getTime() + def.durationMinutes * 60_000).toISOString(),
    outcome: {
      xp: def.xp + (duplicate ? DUPLICATE_FIND_XP : 0),
      itemId: duplicate ? null : pick,
      duplicate,
      story,
    },
  };
}

export interface AdventureRow {
  id: string;
  adventure_id: string;
  started_at: string;
  ends_at: string;
  claimed_at: string | null;
  outcome: unknown;
}

const iso = (v: string) => new Date(v).toISOString();

/** View of a stored adventure; the outcome stays hidden until the pet is back. */
export function adventureView(row: AdventureRow, now: Date): AdventureView {
  const back = now.getTime() >= Date.parse(row.ends_at);
  return {
    id: row.id,
    adventureId: row.adventure_id as AdventureId,
    startedAt: iso(row.started_at),
    endsAt: iso(row.ends_at),
    claimedAt: row.claimed_at ? iso(row.claimed_at) : null,
    // Null from the database until ends_at, so a clock ahead of the database sees null.
    outcome: back ? ((row.outcome ?? null) as AdventureOutcome | null) : null,
  };
}

/** True while the pet is out (started, not yet back). */
export function isOnAdventure(row: AdventureRow | null, now: Date): boolean {
  return row !== null && row.claimed_at === null && now.getTime() < Date.parse(row.ends_at);
}
