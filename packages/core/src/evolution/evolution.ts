import type { EvolutionView, PetForm, PetStage, TraitValues } from '@pet-agent/protocol';
import { initialTraits } from '../ai/personality';
import type { ActionRefusal } from '../life/actions';
import type { PetCommitPlan } from '../life/plan';
import { levelForXp } from '../life/progression';
import { simulate } from '../life/simulate';
import type { PetRecord } from '../life/view';
import { err, ok, type Result } from '../shared/result';
import { EVOLUTION_STEPS } from './catalogue';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Whole days since hatching (0 for an egg). */
export function ageDays(hatchedAt: string | null, now: Date): number {
  if (!hatchedAt) return 0;
  return Math.max(0, Math.floor((now.getTime() - Date.parse(hatchedAt)) / DAY_MS));
}

/**
 * The adult form follows the personality (plan section 20: "Entwicklung
 * entsprechend Persönlichkeit"): outgoing traits lead to `bright`, exploring
 * traits to `wild`. Ties go to `bright`. Deterministic, no randomness.
 */
export function formFor(traits: TraitValues): PetForm {
  const outgoing = traits.playfulness + traits.sociability + traits.humour + traits.creativity;
  const explorer = traits.curiosity + traits.courage + traits.independence + traits.calmness;
  return outgoing >= explorer ? 'bright' : 'wild';
}

function stepFrom(stage: PetStage) {
  return EVOLUTION_STEPS.find((s) => s.from === stage) ?? null;
}

export interface EvolvablePet {
  id: string;
  stage: PetStage;
  xp: number;
  hatchedAt: string | null;
}

export function evolutionView(
  pet: EvolvablePet,
  traits: TraitValues | null,
  now: Date,
): EvolutionView {
  const age = ageDays(pet.hatchedAt, now);
  const step = stepFrom(pet.stage);
  if (!step) {
    return {
      nextStage: null,
      ready: false,
      needsLevel: null,
      needsAgeDays: null,
      ageDays: age,
      formPreview: null,
    };
  }
  const level = levelForXp(pet.xp);
  return {
    nextStage: step.to,
    ready: level >= step.level && age >= step.ageDays,
    needsLevel: step.level,
    needsAgeDays: step.ageDays,
    ageDays: age,
    formPreview: step.to === 'adult' ? formFor(traits ?? initialTraits(pet.id)) : null,
  };
}

/**
 * Command `pet.evolve`: the next stage once level and age allow it. The life
 * state is only advanced to `now`; growing up does not change needs.
 */
export function planEvolve(
  pet: PetRecord,
  traits: TraitValues | null,
  now: Date,
): Result<PetCommitPlan, ActionRefusal> {
  const step = stepFrom(pet.stage);
  if (!step) {
    return err({
      code: pet.stage === 'egg' ? 'invalid_state' : 'not_ready',
      message: pet.stage === 'egg' ? 'the egg has not hatched yet' : 'the pet is fully grown',
    });
  }
  const view = evolutionView(pet, traits, now);
  if (!view.ready) return err({ code: 'not_ready', message: 'the pet is not ready to grow yet' });
  const simulated = simulate(pet.state, now, pet.id);
  const form = step.to === 'adult' ? (view.formPreview ?? 'bright') : null;
  const petPatch: Record<string, unknown> = {
    stage: step.to,
    level: levelForXp(pet.xp + step.xp),
  };
  if (form) petPatch.form = form;
  const levelBefore = levelForXp(pet.xp);
  const levelAfter = levelForXp(pet.xp + step.xp);
  return ok({
    command: 'pet.evolve',
    petId: pet.id,
    expectedVersion: pet.stateVersion,
    create: null,
    petPatch,
    state: simulated.state,
    activities: simulated.activities.map((a) => ({
      kind: a.kind,
      source: a.source,
      started_at: a.startedAt,
      ended_at: a.endedAt,
    })),
    xp: [{ amount: step.xp, reason: 'pet.evolve' }],
    events: [
      { type: 'pet.evolved', payload: { stage: step.to, form } },
      ...(levelAfter > levelBefore
        ? [{ type: 'pet.level.up' as const, payload: { level: levelAfter } }]
        : []),
    ],
  });
}
