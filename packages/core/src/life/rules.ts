import type { NeedKey, PetActivityKind } from '@pet-agent/protocol';

/**
 * Versioned rule set (docs/LIFE_ENGINE.md). A rule change gets a new version;
 * snapshots keep the version they were written with, so the past is never
 * re-simulated with new rules.
 */
export interface LifeRules {
  version: number;
  /** Simulation step; steps are aligned to the Unix epoch. */
  stepMs: number;
  /** Absences longer than this are fast-forwarded instead of simulated step by step. */
  maxDetailMs: number;
  /** No need ever drops below this: the pet never starves or falls ill. */
  floor: number;
  /** Per-step change while awake / asleep before activity effects. */
  awakeDrift: Record<NeedKey, number>;
  asleepDrift: Record<NeedKey, number>;
  /** Extra per-step effects of autonomous activities. */
  activityEffects: Partial<Record<PetActivityKind, Partial<Record<NeedKey, number>>>>;
  /** Minimum duration of an autonomous activity, in steps. */
  minSteps: Partial<Record<PetActivityKind, number>>;
  /** Satiety the pet reaches at most by snacking on its own. */
  snackCap: number;
  fallAsleepBelowEnergy: number;
  wakeAtEnergy: number;
  /** Chance per step to wake early once energy is at least `earlyWakeEnergy`. */
  earlyWakeChance: number;
  earlyWakeEnergy: number;
  /** Absence after which the next interaction is a reunion. */
  reunionAfterMs: number;
  actionCooldownMs: number;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

export const RULES_V1: LifeRules = {
  version: 1,
  stepMs: 10 * MINUTE,
  maxDetailMs: 7 * 24 * HOUR,
  floor: 15,
  awakeDrift: { satiety: -1, energy: -0.7, joy: -0.5, curiosity: -0.6, social: -0.4, rest: -0.3 },
  asleepDrift: { satiety: -0.4, energy: 3, joy: 0, curiosity: 0, social: -0.1, rest: 2 },
  activityEffects: {
    walk: { energy: -0.3, curiosity: 0.5, joy: 0.2 },
    sit: { rest: 1.5, energy: 0.2 },
    think: { curiosity: 0.8, rest: 0.5 },
    explore: { curiosity: 2.5, joy: 0.6, energy: -0.6, rest: -0.8 },
    snack: { satiety: 4 },
  },
  minSteps: { idle: 1, walk: 1, sit: 2, think: 1, explore: 3, snack: 1 },
  snackCap: 45,
  fallAsleepBelowEnergy: 20,
  wakeAtEnergy: 95,
  earlyWakeChance: 0.05,
  earlyWakeEnergy: 70,
  reunionAfterMs: 12 * HOUR,
  actionCooldownMs: 10 * MINUTE,
};

export const CURRENT_RULES = RULES_V1;

const RULES_BY_VERSION: Record<number, LifeRules> = { 1: RULES_V1 };

export function rulesFor(version: number): LifeRules {
  const rules = RULES_BY_VERSION[version];
  if (!rules) throw new RangeError(`unknown life rules version ${version}`);
  return rules;
}
