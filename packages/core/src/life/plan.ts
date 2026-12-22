import type { PetAction, PetLifeState } from '@pet-agent/protocol';
import type { LifeEvent } from './actions';

/** Payload for app_commit_pet_command, computed by the server only. */
export interface PetCommitPlan {
  command: `pet.${'create' | PetAction}`;
  petId: string;
  expectedVersion: number | null;
  create: { name: string; species_id: string } | null;
  petPatch: Record<string, unknown>;
  state: PetLifeState;
  activities: { kind: string; source: string; started_at: string; ended_at: string | null }[];
  xp: { amount: number; reason: string }[];
  events: LifeEvent[];
}
