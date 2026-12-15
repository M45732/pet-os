import type { PetActivity, PetActivityKind, PetLifeState, PetNeeds } from '@pet-agent/protocol';
import { addNeeds, clampNeeds } from './needs';
import { stepRandom } from './prng';
import { rulesFor, type LifeRules } from './rules';

export interface SimulationResult {
  state: PetLifeState;
  /** Notable episodes (sleep, explore, snack, think) that ended in or are still open at the end of the window. */
  activities: PetActivity[];
}

/** Episodes worth keeping as "what did my pet do while I was away". */
export const NOTABLE_ACTIVITIES: ReadonlySet<PetActivityKind> = new Set([
  'sleep',
  'explore',
  'snack',
  'think',
]);
const MAX_ACTIVITIES = 50;

const iso = (ms: number) => new Date(ms).toISOString();

export function floorToStep(ms: number, rules: LifeRules): number {
  return Math.floor(ms / rules.stepMs) * rules.stepMs;
}

function stepNeeds(state: PetLifeState, rules: LifeRules): PetNeeds {
  const drift = state.mode === 'asleep' ? rules.asleepDrift : rules.awakeDrift;
  let needs = addNeeds(state.needs, drift);
  if (state.mode === 'awake') {
    const effect = { ...rules.activityEffects[state.activity] };
    if (state.activity === 'snack' && effect.satiety) {
      effect.satiety = Math.max(0, Math.min(effect.satiety, rules.snackCap - needs.satiety));
    }
    needs = addNeeds(needs, effect);
  }
  return clampNeeds(needs, rules.floor);
}

function pickWeighted(weights: [PetActivityKind, number][], rng: () => number): PetActivityKind {
  const total = weights.reduce((sum, [, w]) => sum + w, 0);
  let roll = rng() * total;
  for (const [kind, w] of weights) {
    roll -= w;
    if (roll < 0) return kind;
  }
  return weights[weights.length - 1]![0];
}

/** Decide mode and activity for the step starting at `atMs`. Pure given the rng. */
function decide(
  state: PetLifeState,
  atMs: number,
  rules: LifeRules,
  rng: () => number,
): Pick<PetLifeState, 'mode' | 'activity'> {
  const n = state.needs;
  if (state.mode === 'asleep') {
    const wake =
      n.energy >= rules.wakeAtEnergy ||
      (n.energy >= rules.earlyWakeEnergy && rng() < rules.earlyWakeChance);
    return wake ? { mode: 'awake', activity: 'idle' } : { mode: 'asleep', activity: 'sleep' };
  }
  if (n.energy <= rules.fallAsleepBelowEnergy) return { mode: 'asleep', activity: 'sleep' };

  const elapsedSteps = (atMs - Date.parse(state.activitySince)) / rules.stepMs;
  if (elapsedSteps < (rules.minSteps[state.activity] ?? 1)) {
    return { mode: 'awake', activity: state.activity };
  }
  const activity = pickWeighted(
    [
      ['idle', 2],
      ['walk', 2],
      ['sit', 1 + (100 - n.rest) / 25],
      ['think', 1 + (100 - n.curiosity) / 50],
      ['explore', n.energy > 35 ? (100 - n.curiosity) / 20 : 0],
      ['snack', n.satiety < 30 ? 6 : 0],
    ],
    rng,
  );
  return { mode: 'awake', activity };
}

/**
 * Advance a life state to `to` (docs/LIFE_ENGINE.md). Pure and deterministic:
 * the same state, time and seed give the same result on server and clients.
 * Time advances in whole steps aligned to the epoch, so
 * `simulate(simulate(s, b), c)` equals `simulate(s, c)` for windows within
 * `maxDetailMs`.
 */
export function simulate(state: PetLifeState, to: Date, seed: string): SimulationResult {
  const rules = rulesFor(state.rulesVersion);
  const target = floorToStep(to.getTime(), rules);
  let t = Date.parse(state.simulatedUntil);
  if (state.mode === 'egg' || target <= t) {
    return {
      state: target > t ? { ...state, simulatedUntil: iso(target) } : state,
      activities: [],
    };
  }

  let current: PetLifeState = state;
  const activities: PetActivity[] = [];

  if (target - t > rules.maxDetailMs) {
    // Long absence: skip the distant past. Needs are already bounded by the
    // floor, so the pet simply continues from a calm baseline.
    t = target - rules.maxDetailMs;
    if (NOTABLE_ACTIVITIES.has(current.activity)) {
      // Close the snapshot's ongoing episode where the detailed window starts.
      activities.push({
        kind: current.activity,
        source: 'simulated',
        startedAt: current.activitySince,
        endedAt: iso(t),
      });
    }
    current = {
      ...current,
      mode: 'awake',
      activity: 'idle',
      activitySince: iso(t),
      needs: clampNeeds(current.needs, rules.floor),
    };
  }

  while (t < target) {
    const needs = stepNeeds(current, rules);
    const next = t + rules.stepMs;
    const decided = decide(
      { ...current, needs },
      next,
      rules,
      stepRandom(seedOf(seed), next / rules.stepMs),
    );
    const changed = decided.activity !== current.activity || decided.mode !== current.mode;
    if (changed && NOTABLE_ACTIVITIES.has(current.activity)) {
      activities.push({
        kind: current.activity,
        source: 'simulated',
        startedAt: current.activitySince,
        endedAt: iso(next),
      });
    }
    current = {
      ...current,
      ...decided,
      needs,
      activitySince: changed ? iso(next) : current.activitySince,
      simulatedUntil: iso(next),
    };
    t = next;
  }
  if (NOTABLE_ACTIVITIES.has(current.activity)) {
    activities.push({
      kind: current.activity,
      source: 'simulated',
      startedAt: current.activitySince,
      endedAt: null,
    });
  }
  if (activities.length <= MAX_ACTIVITIES) return { state: current, activities };
  // Keep the closure of the snapshot's own episode (it is persisted and must
  // be closed) next to the most recent history.
  const first = activities[0];
  const keepFirst = first !== undefined && first.startedAt === state.activitySince;
  return {
    state: current,
    activities: keepFirst
      ? [first, ...activities.slice(-(MAX_ACTIVITIES - 1))]
      : activities.slice(-MAX_ACTIVITIES),
  };
}

const seedOf = (seed: string) => `life:${seed}`;
