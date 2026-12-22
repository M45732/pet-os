import {
  fixedClock,
  type Clock,
  type PetActivityRow,
  type PetCommitPlan,
  type PetRow,
  type PetStateRow,
} from '@pet-agent/core';
import { PetResponseSchema } from '@pet-agent/protocol';
import { describe, expect, it, vi } from 'vitest';
import type { AdminDb, CommitOutcome, LookupOutcome } from './handlers';
import { createPet, getPet, petAction, type PetHandlerDeps } from './pet-handlers';

const userId = '0b0e7c3e-5d1f-4a43-9a6c-1f3a3f3b2a11';
const petId = '7b0c1f7e-2a4c-4f7e-9b1a-3f2d1c0b9a88';
const idem1 = '5f1d6e1c-9a0b-4c3d-8e7f-0a1b2c3d4e5f';
const idem2 = '6a2e7f2d-0b1c-4d4e-9f80-1b2c3d4e5f60';
const idem3 = '7b3f8a3e-1c2d-4e5f-8a91-2c3d4e5f6071';

/** In-memory stand-in for app_lookup_command / app_commit_pet_command. */
function fakeDb() {
  let pet: PetRow | null = null;
  let state: PetStateRow | null = null;
  const activities: PetActivityRow[] = [];
  const stored = new Map<
    string,
    { hash: string; command: string; pet: PetRow; state: PetStateRow }
  >();
  let forceStale = 0;

  const admin: Partial<AdminDb> = {
    lookupCommand: vi.fn(async (_u, key, hash, command): Promise<LookupOutcome> => {
      const s = stored.get(key);
      if (!s) return { status: 'none' };
      if (s.hash !== hash || s.command !== command) return { status: 'conflict' };
      return { status: 'replay', pet: s.pet, state: s.state };
    }),
    commitPetCommand: vi.fn(async (_u, key, hash, plan: PetCommitPlan): Promise<CommitOutcome> => {
      if (forceStale > 0) {
        forceStale--;
        return { ok: false, reason: 'stale' };
      }
      if (plan.command === 'pet.create') {
        if (pet) return { ok: false, reason: 'exists' };
        pet = {
          id: plan.petId,
          user_id: userId,
          species_id: plan.create!.species_id,
          name: plan.create!.name,
          stage: 'egg',
          xp: 0,
          level: 1,
          state_version: 1,
          rules_version: plan.state.rulesVersion,
          hatched_at: null,
          last_interaction_at: null,
          created_at: '2026-12-14T08:00:00Z',
          updated_at: '2026-12-14T08:00:00Z',
        };
      } else {
        if (!pet || pet.id !== plan.petId) return { ok: false, reason: 'not_found' };
        if (pet.state_version !== plan.expectedVersion) return { ok: false, reason: 'stale' };
        const xp = plan.xp.reduce((sum, x) => sum + x.amount, 0);
        pet = {
          ...pet,
          ...(plan.petPatch as Partial<PetRow>),
          xp: pet.xp + xp,
          state_version: pet.state_version + 1,
        };
      }
      state = { pet_id: pet.id, state_version: pet.state_version, state: plan.state };
      activities.push(...plan.activities);
      stored.set(key, { hash, command: plan.command, pet, state });
      return { ok: true, pet, state, replayed: false };
    }),
  };
  return {
    admin,
    getPet: async () => (pet && state ? { pet, state, activities: [...activities] } : null),
    staleNext(n: number) {
      forceStale = n;
    },
  };
}

function makeDeps(clock: Clock = fixedClock('2026-12-14T08:00:00Z')) {
  const db = fakeDb();
  const deps: PetHandlerDeps = {
    auth: async () => ({
      status: 'ok',
      user: { id: userId, email: null, createdAt: null },
      db: {
        getProfile: async () => null,
        listPrivacyPreferences: async () => [],
        listAuditLogs: async () => [],
        getPet: db.getPet,
        listPetsForExport: async () => [],
        listPetActivities: async () => [],
        listPetExperience: async () => [],
        listEvents: async () => [],
        getPresenceSnapshot: async () => ({
          devices: [],
          capabilities: [],
          permissions: [],
          petId: null,
          presence: null,
        }),
        listDevicesForExport: async () => [],
        listPresenceForExport: async () => [],
      },
    }),
    admin: () =>
      ({
        updateProfile: vi.fn(),
        recordAudit: vi.fn(),
        deleteUser: vi.fn(),
        ...db.admin,
      }) as AdminDb,
    clock,
    allow: () => true,
    sha256: async (s) => `h:${s}`,
    randomUuid: () => petId,
  };
  return { deps, db };
}

const post = (body: unknown, key?: string) =>
  new Request('https://x.test/api/v1/pet', {
    method: 'POST',
    headers: key ? { 'idempotency-key': key } : {},
    body: JSON.stringify(body),
  });

async function hatchedDeps() {
  const ctx = makeDeps();
  await createPet(ctx.deps, post({ name: 'Pip' }, idem1));
  await petAction(ctx.deps, post({ petId }, idem2), 'hatch');
  return ctx;
}

describe('pet API', () => {
  it('returns null before a pet exists', async () => {
    const { deps } = makeDeps();
    const res = await getPet(deps, new Request('https://x.test/api/v1/pet'));
    expect(await res.json()).toEqual({ pet: null });
  });

  it('creates an egg (201) and replays the same command', async () => {
    const { deps } = makeDeps();
    const res = await createPet(deps, post({ name: 'Pip' }, idem1));
    expect(res.status).toBe(201);
    const body = PetResponseSchema.parse(await res.json());
    expect(body.pet).toMatchObject({
      name: 'Pip',
      stage: 'egg',
      animation: 'egg',
      stateVersion: 1,
    });
    const again = await createPet(deps, post({ name: 'Pip' }, idem1));
    expect(again.status).toBe(200);
    expect((await again.json()).replayed).toBe(true);
  });

  it('requires an idempotency key and rejects client-side rewards', async () => {
    const { deps } = makeDeps();
    expect((await createPet(deps, post({ name: 'Pip' }))).status).toBe(400);
    expect((await createPet(deps, post({ name: 'Pip', xp: 500 }, idem1))).status).toBe(400);
  });

  it('refuses a second pet', async () => {
    const { deps } = makeDeps();
    await createPet(deps, post({ name: 'Pip' }, idem1));
    const res = await createPet(deps, post({ name: 'Other' }, idem2));
    expect(res.status).toBe(409);
    expect((await res.json()).error.message).toBe('pet_exists');
  });

  it('hatches, feeds and reports refusals as 409 with a code', async () => {
    const { deps } = await hatchedDeps();
    const view = await (await getPet(deps, new Request('https://x.test/api/v1/pet'))).json();
    expect(view.pet).toMatchObject({ stage: 'baby', stateVersion: 2, xp: 10 });
    const fed = await petAction(deps, post({ petId }, idem3), 'feed');
    expect(fed.status).toBe(200);
    const idem4 = '8d5a9b5f-3e4f-4a71-9cb3-4e5f60718293';
    const idem5 = '9e6bac60-4f50-4b82-8dc4-5f6071829304';
    expect((await petAction(deps, post({ petId }, idem4), 'sleep')).status).toBe(200);
    const refused = await petAction(deps, post({ petId }, idem5), 'play');
    expect(refused.status).toBe(409);
    expect((await refused.json()).error.message).toBe('pet_asleep');
  });

  it('plays and returns the new state with the user activity', async () => {
    const { deps } = await hatchedDeps();
    const res = await petAction(deps, post({ petId }, idem3), 'play');
    expect(res.status).toBe(200);
    const { pet } = PetResponseSchema.parse(await res.json());
    expect(pet?.stateVersion).toBe(3);
    expect(pet?.recentActivities.some((a) => a.kind === 'play' && a.source === 'user')).toBe(true);
  });

  it('keeps the activity history when replaying a command', async () => {
    const { deps } = await hatchedDeps();
    await petAction(deps, post({ petId }, idem3), 'play');
    const again = await petAction(deps, post({ petId }, idem3), 'play');
    const body = await again.json();
    expect(body.replayed).toBe(true);
    const { pet } = PetResponseSchema.parse(body);
    expect(pet?.recentActivities.some((a) => a.kind === 'play' && a.source === 'user')).toBe(true);
  });

  it('retries on a stale version and gives up after three attempts', async () => {
    const ok = await hatchedDeps();
    ok.db.staleNext(2);
    expect((await petAction(ok.deps, post({ petId }, idem3), 'play')).status).toBe(200);
    const busy = await hatchedDeps();
    busy.db.staleNext(3);
    expect((await petAction(busy.deps, post({ petId }, idem3), 'play')).status).toBe(409);
  });

  it('replays instead of refusing when a same-key request committed concurrently', async () => {
    const { deps, db } = await hatchedDeps();
    // The overlapping request looked up the key before the first one committed.
    vi.mocked(db.admin.lookupCommand!).mockResolvedValueOnce({ status: 'none' });
    const res = await petAction(deps, post({ petId }, idem2), 'hatch');
    expect(res.status).toBe(200);
    expect((await res.json()).replayed).toBe(true);

    vi.mocked(db.admin.lookupCommand!).mockResolvedValueOnce({ status: 'none' });
    const created = await createPet(deps, post({ name: 'Pip' }, idem1));
    expect(created.status).toBe(200);
    expect((await created.json()).replayed).toBe(true);
  });

  it('rejects unknown actions, foreign pets and reused keys', async () => {
    const { deps } = await hatchedDeps();
    expect((await petAction(deps, post({ petId }, idem3), 'teleport')).status).toBe(404);
    const other = '8c4a9b4f-2d3e-4f60-9ba2-3d4e5f607182';
    expect((await petAction(deps, post({ petId: other }, idem3), 'play')).status).toBe(404);
    const reused = await petAction(deps, post({ petId }, idem2), 'play');
    expect(reused.status).toBe(409);
  });

  it('refuses to grow up when the personality cannot be read', async () => {
    const { deps, db } = await hatchedDeps();
    const auth = deps.auth;
    deps.auth = async (req) => {
      const a = await auth(req);
      if (a.status !== 'ok') return a;
      return {
        ...a,
        db: {
          ...a.db,
          ai: {
            getPersonality: async () => {
              throw new Error('db down');
            },
          },
        },
      } as unknown as typeof a;
    };
    const commits = vi.mocked(db.admin.commitPetCommand!).mock.calls.length;
    const res = await petAction(deps, post({ petId }, idem3), 'evolve');
    expect(res.status).toBe(500);
    expect(vi.mocked(db.admin.commitPetCommand!).mock.calls.length).toBe(commits);
  });
});
