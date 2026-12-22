import type {
  AchievementId,
  AdventureId,
  AdventureInfo,
  ItemId,
  PetStage,
} from '@pet-agent/protocol';

/**
 * Content rules for phase 8 (ADR 0021). Plain data, versioned with the code:
 * changing a number here never rewrites what a pet already earned.
 */

export const STAGE_ORDER: Readonly<Record<PetStage, number>> = {
  egg: 0,
  baby: 1,
  child: 2,
  adult: 3,
};

/** Growing up: level and days since hatching, then the user taps "grow" (no deadline). */
export const EVOLUTION_STEPS = [
  { from: 'baby', to: 'child', level: 4, ageDays: 2, xp: 20 },
  { from: 'child', to: 'adult', level: 8, ageDays: 7, xp: 40 },
] as const satisfies readonly {
  from: PetStage;
  to: PetStage;
  level: number;
  ageDays: number;
  xp: number;
}[];

export interface AdventureDefinition {
  durationMinutes: number;
  minLevel: number;
  minStage: PetStage;
  xp: number;
  /** Chance to find something, 0..1. Free and earned: no purchase, no paid re-roll. */
  findChance: number;
  finds: readonly ItemId[];
  stories: readonly string[];
}

export const ADVENTURES: Readonly<Record<AdventureId, AdventureDefinition>> = {
  meadow_walk: {
    durationMinutes: 30,
    minLevel: 1,
    minStage: 'baby',
    xp: 15,
    findChance: 0.5,
    finds: ['deco_plant', 'deco_ball', 'party_hat'],
    stories: ['butterflies', 'clover'],
  },
  creek: {
    durationMinutes: 120,
    minLevel: 3,
    minStage: 'baby',
    xp: 35,
    findChance: 0.6,
    finds: ['deco_rug', 'scarf', 'beanie', 'deco_lamp'],
    stories: ['stepping_stones', 'frog_choir'],
  },
  hilltop: {
    durationMinutes: 240,
    minLevel: 5,
    minStage: 'child',
    xp: 60,
    findChance: 0.7,
    finds: ['flower_crown', 'deco_books', 'home_burrow', 'deco_picture'],
    stories: ['windy_view', 'kite'],
  },
  old_forest: {
    durationMinutes: 480,
    minLevel: 8,
    minStage: 'adult',
    xp: 100,
    findChance: 0.8,
    finds: ['bell_collar', 'bow_tie', 'home_treehouse', 'home_cloud'],
    stories: ['mushroom_ring', 'old_tree'],
  },
};

/** Energy the pet needs to set off (adventures are tiring, never harmful). */
export const ADVENTURE_MIN_ENERGY = 25;
/** XP instead of an item the pet already owns. */
export const DUPLICATE_FIND_XP = 10;

export function adventureInfos(): AdventureInfo[] {
  return (Object.keys(ADVENTURES) as AdventureId[]).map((id) => {
    const a = ADVENTURES[id];
    return {
      id,
      durationMinutes: a.durationMinutes,
      minLevel: a.minLevel,
      minStage: a.minStage,
      xp: a.xp,
      finds: [...a.finds],
    };
  });
}

/** Facts an achievement is measured on. */
export interface ProgressFacts {
  stage: PetStage;
  level: number;
  feeds: number;
  plays: number;
  adventures: number;
  items: number;
  decorationsPlaced: number;
}

export interface AchievementDefinition {
  goal: number;
  measure(f: ProgressFacts): number;
  reward: ItemId | null;
}

export const ACHIEVEMENTS: Readonly<Record<AchievementId, AchievementDefinition>> = {
  first_steps: {
    goal: 1,
    measure: (f) => (STAGE_ORDER[f.stage] >= 1 ? 1 : 0),
    reward: 'home_nest',
  },
  good_appetite: { goal: 10, measure: (f) => f.feeds, reward: 'deco_rug' },
  playmate: { goal: 10, measure: (f) => f.plays, reward: 'deco_ball' },
  growing_up: { goal: 1, measure: (f) => (STAGE_ORDER[f.stage] >= 2 ? 1 : 0), reward: 'party_hat' },
  all_grown_up: {
    goal: 1,
    measure: (f) => (STAGE_ORDER[f.stage] >= 3 ? 1 : 0),
    reward: 'home_cloud',
  },
  level_five: { goal: 5, measure: (f) => f.level, reward: 'beanie' },
  level_ten: { goal: 10, measure: (f) => f.level, reward: 'deco_picture' },
  first_adventure: { goal: 1, measure: (f) => f.adventures, reward: 'deco_plant' },
  seasoned_explorer: { goal: 10, measure: (f) => f.adventures, reward: 'home_treehouse' },
  collector: { goal: 8, measure: (f) => f.items, reward: 'bow_tie' },
  home_maker: { goal: 3, measure: (f) => f.decorationsPlaced, reward: 'deco_books' },
};
