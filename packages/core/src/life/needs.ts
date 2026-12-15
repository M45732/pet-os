import {
  NEED_KEYS,
  type PetActivityKind,
  type PetAnimationState,
  type PetLifeState,
  type PetMood,
  type PetNeeds,
} from '@pet-agent/protocol';

/** Round to 3 decimals so snapshots stay small and stable. */
export const round3 = (v: number) => Math.round(v * 1000) / 1000;

export function clampNeeds(needs: PetNeeds, floor: number): PetNeeds {
  const out = { ...needs };
  for (const key of NEED_KEYS) out[key] = round3(Math.min(100, Math.max(floor, out[key])));
  return out;
}

export function addNeeds(needs: PetNeeds, delta: Partial<PetNeeds>): PetNeeds {
  const out = { ...needs };
  for (const key of NEED_KEYS) out[key] += delta[key] ?? 0;
  return out;
}

/** "Wohlbefinden": derived, not stored. */
export function wellbeing(needs: PetNeeds): number {
  const v =
    0.25 * needs.satiety +
    0.2 * needs.energy +
    0.2 * needs.joy +
    0.1 * needs.curiosity +
    0.15 * needs.social +
    0.1 * needs.rest;
  return Math.round(Math.min(100, Math.max(0, v)));
}

const LOW = 35;

export function moodOf(state: PetLifeState): PetMood {
  if (state.mode === 'asleep') return 'sleepy';
  if (state.mode === 'egg') return 'content';
  const n = state.needs;
  const candidates: [number, PetMood][] = [
    [n.satiety, 'hungry'],
    [Math.min(n.energy, n.rest), 'tired'],
    [n.social, 'lonely'],
    [Math.min(n.joy, n.curiosity), 'bored'],
  ];
  candidates.sort((a, b) => a[0] - b[0]);
  const [lowest, mood] = candidates[0]!;
  if (lowest < LOW) return mood;
  return wellbeing(n) >= 70 ? 'happy' : 'content';
}

const ANIMATION_BY_ACTIVITY: Record<PetActivityKind, PetAnimationState> = {
  egg: 'egg',
  idle: 'idle',
  walk: 'walk',
  sit: 'sit',
  think: 'thinking',
  explore: 'curious',
  snack: 'eat',
  sleep: 'sleep',
  eat: 'eat',
  play: 'happy',
};

export function animationOf(state: PetLifeState, welcomeBack: boolean): PetAnimationState {
  if (state.mode === 'egg') return 'egg';
  if (state.mode === 'asleep') return 'sleep';
  if (welcomeBack) return 'greeting';
  return ANIMATION_BY_ACTIVITY[state.activity];
}
