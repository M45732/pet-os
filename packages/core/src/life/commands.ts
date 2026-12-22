import {
  EMPTY_APPEARANCE,
  PetAppearanceSchema,
  PetFormSchema,
  PetLifeStateSchema,
  PetStageSchema,
  type CreatePetCommand,
  type PetAction,
  type PetActivity,
  type PetActivityKind,
  type PetActivitySource,
  type TraitValues,
} from '@pet-agent/protocol';
import { planEvolve } from '../evolution/evolution';
import { err, ok, type Result } from '../shared/result';
import { createLifeState, runAction, type ActionRefusal } from './actions';
import { levelForXp } from './progression';
import type { PetCommitPlan } from './plan';
import type { PetRecord } from './view';

/** Rows as stored (snake_case), see supabase/migrations/*_phase2_pets.sql. */
export interface PetRow {
  id: string;
  user_id: string;
  species_id: string;
  name: string;
  stage: string;
  /** Adult form (phase 8); absent in rows read before the phase 8 migration. */
  form?: string | null;
  appearance?: unknown;
  xp: number;
  level: number;
  state_version: number;
  rules_version: number;
  hatched_at: string | null;
  last_interaction_at: string | null;
  created_at: string;
  updated_at: string;
}
export interface PetStateRow {
  pet_id: string;
  state_version: number;
  state: unknown;
}
export interface PetActivityRow {
  kind: string;
  source: string;
  started_at: string;
  ended_at: string | null;
}

const iso = (v: string) => new Date(v).toISOString();

/** Build the engine's view of a stored pet; throws on a corrupt snapshot. */
export function petRecordFromRows(
  pet: PetRow,
  state: PetStateRow,
  activities: PetActivityRow[] = [],
): PetRecord {
  return {
    id: pet.id,
    speciesId: pet.species_id,
    name: pet.name,
    stage: PetStageSchema.catch('egg').parse(pet.stage),
    form: PetFormSchema.nullable()
      .catch(null)
      .parse(pet.form ?? null),
    appearance: {
      ...EMPTY_APPEARANCE,
      ...PetAppearanceSchema.partial()
        .catch({})
        .parse(pet.appearance ?? {}),
    },
    xp: pet.xp,
    createdAt: iso(pet.created_at),
    hatchedAt: pet.hatched_at ? iso(pet.hatched_at) : null,
    stateVersion: Number(pet.state_version),
    state: PetLifeStateSchema.parse(state.state),
    recentActivities: activities.map((a) => ({
      kind: a.kind as PetActivityKind,
      source: a.source as PetActivitySource,
      startedAt: iso(a.started_at),
      endedAt: a.ended_at ? iso(a.ended_at) : null,
    })),
  };
}

export type { PetCommitPlan } from './plan';

const toActivityRows = (list: PetActivity[]) =>
  list.map((a) => ({
    kind: a.kind,
    source: a.source,
    started_at: a.startedAt,
    ended_at: a.endedAt,
  }));

export function planCreatePet(input: CreatePetCommand, petId: string, now: Date): PetCommitPlan {
  return {
    command: 'pet.create',
    petId,
    expectedVersion: null,
    create: { name: input.name, species_id: input.speciesId },
    petPatch: {},
    state: createLifeState(now),
    activities: [],
    xp: [],
    events: [{ type: 'pet.created', payload: { speciesId: input.speciesId } }],
  };
}

export interface PlanContext {
  /** Personality traits (phase 5), for `evolve`; null = seeded start values. */
  traits?: TraitValues | null;
}

export function planPetAction(
  pet: PetRecord,
  action: PetAction,
  now: Date,
  context: PlanContext = {},
): Result<PetCommitPlan, ActionRefusal> {
  if (action === 'evolve') return planEvolve(pet, context.traits ?? null, now);
  const outcome = runAction({ state: pet.state, seed: pet.id, xp: pet.xp, action, now });
  if (!outcome.ok) return err(outcome.error);
  const o = outcome.value;
  const nowIso = now.toISOString();
  const petPatch: Record<string, unknown> = {
    level: levelForXp(pet.xp + o.xpGained),
    last_interaction_at: o.state.lastInteractionAt,
  };
  if (action === 'hatch') {
    petPatch.stage = 'baby';
    petPatch.hatched_at = nowIso;
  }
  const activities = [...o.simulatedActivities, ...(o.userActivity ? [o.userActivity] : [])];
  return ok({
    command: `pet.${action}`,
    petId: pet.id,
    expectedVersion: pet.stateVersion,
    create: null,
    petPatch,
    state: o.state,
    activities: toActivityRows(activities),
    xp: o.xpGained > 0 ? [{ amount: o.xpGained, reason: `pet.${action}` }] : [],
    events: o.events,
  });
}
