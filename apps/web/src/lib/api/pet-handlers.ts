import {
  evaluatePet,
  petRecordFromRows,
  planCreatePet,
  planPetAction,
  stableStringify,
  type PetRecord,
} from '@pet-agent/core';
import {
  TraitValuesSchema,
  CreatePetCommandSchema,
  IDEMPOTENCY_HEADER,
  IdempotencyKeySchema,
  PetActionCommandSchema,
  PetActionSchema,
  type PetView,
} from '@pet-agent/protocol';
import { authenticate, type CommitOutcome, type HandlerDeps, type LookupOutcome } from './handlers';
import { apiError, json, readJson, validationError } from './http';
import { isAwayOnAdventure, syncAchievements } from './progress-handlers';
import type { ProgressAdminDb } from './progress-types';

/** Optional phase 8 dependency: achievements after pet commands. */
type MaybeProgress = { progressAdmin?: () => ProgressAdminDb | null };

/** Extra dependency: id generator for new pets (injected for tests). */
export interface PetHandlerDeps extends HandlerDeps {
  randomUuid(): string;
}

const MAX_ATTEMPTS = 3;

function view(record: PetRecord, now: Date): PetView {
  return evaluatePet(record, now);
}

type Authed = NonNullable<Awaited<ReturnType<typeof authenticate>>['auth']>;
type Replay = Extract<LookupOutcome, { status: 'replay' }>;

/**
 * Answer a replayed command with the stored pet and state rows plus the
 * persisted activity history, so a retry shows the same episodes as the
 * original response.
 */
async function replayResponse(auth: Authed, replay: Replay, now: Date): Promise<Response> {
  const current = await auth.db.getPet();
  const activities = current && current.pet.id === replay.pet.id ? current.activities : [];
  const record = petRecordFromRows(replay.pet, replay.state, activities);
  return json({ pet: view(record, now), replayed: true });
}

async function readCommand(request: Request) {
  const key = IdempotencyKeySchema.safeParse(request.headers.get(IDEMPOTENCY_HEADER));
  if (!key.success) {
    return { error: apiError('bad_request', `${IDEMPOTENCY_HEADER} header (UUID) is required`) };
  }
  const body = await readJson(request);
  if (body === undefined) return { error: apiError('bad_request', 'invalid JSON body') };
  return { key: key.data, body };
}

function commitError(reason: Exclude<CommitOutcome, { ok: true }>['reason']): Response {
  switch (reason) {
    case 'conflict':
      return apiError('conflict', 'idempotency key was used for a different request');
    case 'exists':
      return apiError('conflict', 'pet_exists');
    case 'not_found':
      return apiError('not_found', 'pet not found');
    case 'invalid':
      return apiError('bad_request', 'invalid pet values');
    case 'stale':
      return apiError('conflict', 'busy, please retry');
    default:
      return apiError('internal', 'could not save the pet');
  }
}

/** GET /api/v1/pet — evaluates the stored snapshot lazily; no write. */
export async function getPet(deps: HandlerDeps, request: Request): Promise<Response> {
  const { auth, response } = await authenticate(deps, request);
  if (!auth) return response;
  const found = await auth.db.getPet();
  if (!found) return json({ pet: null });
  const record = petRecordFromRows(found.pet, found.state, found.activities);
  return json({ pet: view(record, deps.clock.now()) });
}

/** POST /api/v1/pet — command `pet.create` (egg). */
export async function createPet(deps: PetHandlerDeps, request: Request): Promise<Response> {
  const { auth, response } = await authenticate(deps, request);
  if (!auth) return response;
  const cmd = await readCommand(request);
  if (cmd.error) return cmd.error;
  const parsed = CreatePetCommandSchema.safeParse(cmd.body);
  if (!parsed.success) return validationError(parsed.error);
  const admin = deps.admin();
  if (!admin) return apiError('unavailable', 'backend not configured');

  const hash = await deps.sha256(stableStringify({ command: 'pet.create', body: parsed.data }));
  const lookup = await admin.lookupCommand(auth.user.id, cmd.key, hash, 'pet.create');
  if (lookup.status === 'conflict') return commitError('conflict');
  if (lookup.status === 'error') return commitError('error');
  const now = deps.clock.now();
  if (lookup.status === 'replay') return replayResponse(auth, lookup, now);
  if (await auth.db.getPet()) {
    // A concurrent request with the same key may have just created this pet.
    const again = await admin.lookupCommand(auth.user.id, cmd.key, hash, 'pet.create');
    if (again.status === 'replay') return replayResponse(auth, again, now);
    return commitError('exists');
  }

  const plan = planCreatePet(parsed.data, deps.randomUuid(), now);
  const result = await admin.commitPetCommand(auth.user.id, cmd.key, hash, plan);
  if (!result.ok) return commitError(result.reason);
  return json(
    { pet: view(petRecordFromRows(result.pet, result.state), now), replayed: result.replayed },
    result.replayed ? 200 : 201,
  );
}

/** POST /api/v1/pet/actions/<action> — commands `pet.hatch|feed|play|sleep|wake`. */
export async function petAction(
  deps: HandlerDeps & MaybeProgress,
  request: Request,
  actionParam: string,
): Promise<Response> {
  const action = PetActionSchema.safeParse(actionParam);
  if (!action.success) return apiError('not_found', 'unknown action');
  const { auth, response } = await authenticate(deps, request);
  if (!auth) return response;
  const cmd = await readCommand(request);
  if (cmd.error) return cmd.error;
  const parsed = PetActionCommandSchema.safeParse(cmd.body);
  if (!parsed.success) return validationError(parsed.error);
  const admin = deps.admin();
  if (!admin) return apiError('unavailable', 'backend not configured');

  const command = `pet.${action.data}`;
  const hash = await deps.sha256(stableStringify({ command, body: parsed.data }));
  const lookup = await admin.lookupCommand(auth.user.id, cmd.key, hash, command);
  if (lookup.status === 'conflict') return commitError('conflict');
  if (lookup.status === 'error') return commitError('error');
  if (lookup.status === 'replay') return replayResponse(auth, lookup, deps.clock.now());
  // Before refusing, check whether a concurrent request with the same key has
  // committed meanwhile: then the answer is its replay (ADR 0010).
  const refuseUnlessReplayed = async (refusal: Response): Promise<Response> => {
    const again = await admin.lookupCommand(auth.user.id, cmd.key, hash, command);
    if (again.status !== 'replay') return refusal;
    return replayResponse(auth, again, deps.clock.now());
  };

  // Growing up looks at the personality (adult form, ADR 0021). A pet without one gets
  // its initial traits; a failed read refuses, because an adult form is final.
  let traits: ReturnType<typeof TraitValuesSchema.safeParse> | null = null;
  if (action.data === 'evolve') {
    let personality: Awaited<ReturnType<NonNullable<typeof auth.db.ai>['getPersonality']>>;
    try {
      personality = (await auth.db.ai?.getPersonality(parsed.data.petId)) ?? null;
    } catch {
      return commitError('error');
    }
    traits = TraitValuesSchema.safeParse(personality?.row.traits);
  }

  // Optimistic concurrency: re-read and re-plan when another command won the race.
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const found = await auth.db.getPet();
    if (!found || found.pet.id !== parsed.data.petId) {
      return refuseUnlessReplayed(commitError('not_found'));
    }
    const record = petRecordFromRows(found.pet, found.state, found.activities);
    const now = deps.clock.now();
    // While the pet is out on an adventure, it cannot be fed, put to bed or grow up.
    if (action.data !== 'hatch' && (await isAwayOnAdventure(auth.db.progress, record.id, now))) {
      return refuseUnlessReplayed(apiError('conflict', 'on_adventure'));
    }
    const plan = planPetAction(record, action.data, now, {
      traits: traits?.success ? traits.data : null,
    });
    if (!plan.ok) return refuseUnlessReplayed(apiError('conflict', plan.error.code));
    const result = await admin.commitPetCommand(auth.user.id, cmd.key, hash, plan.value);
    if (result.ok) {
      const next = petRecordFromRows(result.pet, result.state, [
        ...found.activities,
        ...plan.value.activities,
      ]);
      const unlocked = result.replayed
        ? []
        : await syncAchievements(
            deps.progressAdmin?.() ?? null,
            auth.db.progress,
            auth.user.id,
            next,
          );
      return json({ pet: view(next, now), replayed: result.replayed, unlocked });
    }
    if (result.reason !== 'stale') return commitError(result.reason);
  }
  return commitError('stale');
}
