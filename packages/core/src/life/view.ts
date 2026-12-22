import type {
  PetActivity,
  PetAppearance,
  PetForm,
  PetLifeState,
  PetStage,
  PetView,
} from '@pet-agent/protocol';
import { animationOf, moodOf, wellbeing } from './needs';
import { levelForXp, xpForLevel } from './progression';
import { rulesFor } from './rules';
import { simulate } from './simulate';

export interface PetRecord {
  id: string;
  speciesId: string;
  name: string;
  stage: PetStage;
  form: PetForm | null;
  appearance: PetAppearance;
  xp: number;
  createdAt: string;
  hatchedAt: string | null;
  stateVersion: number;
  state: PetLifeState;
  recentActivities: PetActivity[];
}

/**
 * Evaluate a stored pet at `now` for display (lazy evaluation, no write).
 * Simulated episodes since the snapshot are merged into `recentActivities`.
 */
export function evaluatePet(pet: PetRecord, now: Date, maxActivities = 20): PetView {
  const { state, activities } = simulate(pet.state, now, pet.id);
  const rules = rulesFor(state.rulesVersion);
  const welcomeBack =
    state.mode !== 'egg' &&
    (state.lastInteractionAt === null ||
      now.getTime() - Date.parse(state.lastInteractionAt) >= rules.reunionAfterMs);
  const merged = new Map<string, PetActivity>();
  for (const a of [...pet.recentActivities, ...activities]) {
    const key = `${a.kind}@${a.startedAt}`;
    const known = merged.get(key);
    // A later report of the same episode only updates its end; who started
    // it (user or simulation) stays as first recorded.
    merged.set(key, known ? { ...known, endedAt: a.endedAt ?? known.endedAt } : a);
  }
  const recentActivities = [...merged.values()]
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
    .slice(0, maxActivities);
  const level = levelForXp(pet.xp);
  return {
    id: pet.id,
    speciesId: pet.speciesId,
    name: pet.name,
    stage: pet.stage,
    form: pet.form,
    appearance: pet.appearance,
    level,
    xp: pet.xp,
    xpForNextLevel: xpForLevel(level + 1),
    createdAt: pet.createdAt,
    hatchedAt: pet.hatchedAt,
    stateVersion: pet.stateVersion,
    evaluatedAt: now.toISOString(),
    state,
    mood: moodOf(state),
    wellbeing: wellbeing(state.needs),
    animation: animationOf(state, welcomeBack),
    welcomeBack,
    recentActivities,
  };
}

/** Turn a server view back into a record, so clients can predict ahead (`evaluatePet(recordFromView(v), now)`). */
export function recordFromView(view: PetView): PetRecord {
  return {
    id: view.id,
    speciesId: view.speciesId,
    name: view.name,
    stage: view.stage,
    form: view.form,
    appearance: view.appearance,
    xp: view.xp,
    createdAt: view.createdAt,
    hatchedAt: view.hatchedAt,
    stateVersion: view.stateVersion,
    state: view.state,
    recentActivities: view.recentActivities,
  };
}
