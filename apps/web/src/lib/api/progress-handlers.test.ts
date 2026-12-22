import {
  createLifeState,
  fixedClock,
  planAdventure,
  type AdventureRow,
  type PetRow,
  type PetStateRow,
} from '@pet-agent/core';
import { ProgressCommandResponseSchema, ProgressResponseSchema } from '@pet-agent/protocol';
import { describe, expect, it, vi } from 'vitest';
import type { AdminDb, LookupOutcome, UserDb } from './handlers';
import {
  claimAdventure,
  equipItem,
  getProgress,
  isAwayOnAdventure,
  startAdventure,
  type ProgressHandlerDeps,
} from './progress-handlers';
import type {
  AchievementRow,
  InventoryRow,
  ProgressAdminDb,
  ProgressCommandOutcome,
  ProgressReadDb,
} from './progress-types';

const userId = '0b0e7c3e-5d1f-4a43-9a6c-1f3a3f3b2a11';
const petId = '7b0c1f7e-2a4c-4f7e-9b1a-3f2d1c0b9a88';
const idem1 = '5f1d6e1c-9a0b-4c3d-8e7f-0a1b2c3d4e5f';
const NOW = '2026-12-20T10:00:00.000Z';

function hatchedPet(xp = 10): { pet: PetRow; state: PetStateRow } {
  const state = createLifeState(new Date('2026-12-18T10:00:00Z'));
  state.mode = 'awake';
  const pet: PetRow = {
    id: petId,
    user_id: userId,
    species_id: 'pebble',
    name: 'Pip',
    stage: 'baby',
    form: null,
    appearance: { head: null, neck: null, home: null },
    xp,
    level: 1,
    state_version: 2,
    rules_version: state.rulesVersion,
    hatched_at: '2026-12-18T10:00:00Z',
    last_interaction_at: null,
    created_at: '2026-12-18T10:00:00Z',
    updated_at: '2026-12-18T10:00:00Z',
  };
  return { pet, state: { pet_id: petId, state_version: 2, state } };
}

function makeDeps(opts: { withPet?: boolean; xp?: number } = {}) {
  const rows = opts.withPet === false ? null : hatchedPet(opts.xp);
  const inventory: InventoryRow[] = [];
  const adventures: AdventureRow[] = [];
  const achievements: AchievementRow[] = [];
  let next: ProgressCommandOutcome | null = null;

  const read: ProgressReadDb = {
    listInventory: async () => [...inventory],
    listAdventures: async (_p, limit) => adventures.slice(0, limit),
    listAchievements: async () => [...achievements],
    exportAll: async () => ({ inventory: [], adventures: [], achievements: [] }),
  };
  const admin: ProgressAdminDb = {
    command: vi.fn(async (): Promise<ProgressCommandOutcome> => {
      if (next) return next;
      return { ok: true, pet: rows!.pet, state: rows!.state, result: {}, replayed: false };
    }),
    unlockAchievements: vi.fn(async (_u, _p, unlocks) => {
      for (const u of unlocks) {
        achievements.push({ achievement_id: u.id, unlocked_at: NOW });
        if (u.reward) {
          inventory.push({
            pet_id: petId,
            item_id: u.reward,
            slot: null,
            source: 'achievement',
            acquired_at: NOW,
          } as InventoryRow);
        }
      }
      // Like the database: anything new bumps the pet state version once.
      if (unlocks.length > 0 && rows) {
        rows.pet = { ...rows.pet, state_version: rows.pet.state_version + 1 };
      }
      return unlocks.map((u: { id: string }) => u.id);
    }),
    stats: vi.fn(async () => ({
      feeds: 0,
      plays: 0,
      adventures: 0,
      adventures_started: 0,
      items: inventory.length,
      decorations_placed: 0,
    })),
  };
  const base = {
    lookupCommand: vi.fn(async (): Promise<LookupOutcome> => ({ status: 'none' })),
  } as unknown as AdminDb;
  const db = {
    getPet: async () => (rows ? { ...rows, activities: [] } : null),
    progress: read,
  } as unknown as UserDb;
  const deps: ProgressHandlerDeps = {
    auth: async () => ({
      status: 'ok',
      user: { id: userId, email: null, createdAt: null },
      db,
    }),
    admin: () => base,
    progressAdmin: () => admin,
    clock: fixedClock(NOW),
    allow: () => true,
    sha256: async (s) => `h:${s}`,
  };
  return {
    deps,
    base,
    admin,
    adventures,
    refuseNext(code: string) {
      next = { ok: false, reason: 'refused', code };
    },
  };
}

const post = (body: unknown, key: string | null = idem1) =>
  new Request('https://x.test/api/v1/x', {
    method: 'POST',
    headers: key ? { 'idempotency-key': key } : {},
    body: JSON.stringify(body),
  });
const get = () => new Request('https://x.test/api/v1/progress');

describe('progress API (phase 8)', () => {
  it('returns an empty progress view without a pet', async () => {
    const { deps } = makeDeps({ withPet: false });
    const body = ProgressResponseSchema.parse(await (await getProgress(deps, get())).json());
    expect(body.petId).toBeNull();
    expect(body.inventory).toEqual([]);
    expect(body.adventures.available.length).toBeGreaterThan(0);
  });

  it('unlocks reached achievements on read and shows their reward', async () => {
    const { deps, admin } = makeDeps();
    const body = ProgressResponseSchema.parse(await (await getProgress(deps, get())).json());
    expect(admin.unlockAchievements).toHaveBeenCalledWith(userId, petId, [
      { id: 'first_steps', reward: 'home_nest' },
    ]);
    expect(body.achievements.find((a) => a.id === 'first_steps')?.unlockedAt).not.toBeNull();
    expect(body.inventory.map((i) => i.itemId)).toEqual(['home_nest']);
    expect(body.evolution).toMatchObject({ nextStage: 'child', ready: false, needsLevel: 4 });
    // Idempotent: a second read unlocks nothing new.
    await getProgress(deps, get());
    expect(admin.unlockAchievements).toHaveBeenCalledTimes(1);
  });

  it('labels progress with the pet state version it was built for', async () => {
    const { deps } = makeDeps();
    // The first read unlocks first_steps, which bumps the version: the view says so.
    const body = ProgressResponseSchema.parse(await (await getProgress(deps, get())).json());
    expect(body.stateVersion).toBe(hatchedPet().pet.state_version + 1);
    const again = ProgressResponseSchema.parse(await (await getProgress(deps, get())).json());
    expect(again.stateVersion).toBe(body.stateVersion);
    const none = makeDeps({ withPet: false });
    const empty = ProgressResponseSchema.parse(await (await getProgress(none.deps, get())).json());
    expect(empty.stateVersion).toBe(0);
  });

  it('refuses an item in the wrong slot before touching the database', async () => {
    const { deps, admin } = makeDeps();
    const res = await equipItem(deps, post({ petId, itemId: 'scarf', slot: 'head' }));
    expect(res.status).toBe(409);
    expect((await res.json()).error.message).toBe('wrong_slot');
    expect(admin.command).not.toHaveBeenCalled();
  });

  it('requires an idempotency key and rejects unknown fields', async () => {
    const { deps } = makeDeps();
    expect(
      (await equipItem(deps, post({ petId, itemId: 'scarf', slot: 'neck' }, null))).status,
    ).toBe(400);
    expect(
      (await startAdventure(deps, post({ petId, adventureId: 'creek', xp: 999 }))).status,
    ).toBe(400);
  });

  it('refuses adventures above the level and fixes the outcome at the start', async () => {
    const { deps, admin } = makeDeps();
    const low = await startAdventure(deps, post({ petId, adventureId: 'creek' }));
    expect(low.status).toBe(409);
    expect((await low.json()).error.message).toBe('level_too_low');

    const res = await startAdventure(deps, post({ petId, adventureId: 'meadow_walk' }));
    expect(res.status).toBe(200);
    ProgressCommandResponseSchema.parse(await res.json());
    const call = vi.mocked(admin.command).mock.calls.at(-1)!;
    expect(call[3]).toBe('adventure.start');
    const payload = call[5] as { ends_at: string; started_at: string; outcome: { xp: number } };
    expect(Date.parse(payload.ends_at) - Date.parse(payload.started_at)).toBe(30 * 60_000);
    expect(payload.outcome.xp).toBeGreaterThan(0);
  });

  it('sends the checked state version and seeds by lifetime starts', async () => {
    const { deps, admin } = makeDeps();
    vi.mocked(admin.stats).mockResolvedValue({
      feeds: 0,
      plays: 0,
      adventures: 0,
      adventures_started: 7,
      items: 0,
      decorations_placed: 0,
    });
    const res = await startAdventure(deps, post({ petId, adventureId: 'meadow_walk' }));
    expect(res.status).toBe(200);
    const first = vi.mocked(admin.command).mock.calls.at(-1)![5] as Record<string, unknown>;
    expect(first.expected_version).toBe(hatchedPet().pet.state_version);
    const seeded = planAdventure(petId, 'meadow_walk', 7, new Set(), new Date(NOW));
    expect(first.outcome).toEqual(seeded.outcome);
  });

  it('checks again when the pet changed while the start was planned', async () => {
    const { deps, admin } = makeDeps();
    const ok = vi.mocked(admin.command).getMockImplementation()!;
    vi.mocked(admin.command)
      .mockResolvedValueOnce({ ok: false, reason: 'refused', code: 'state_changed' })
      .mockImplementationOnce(ok);
    const res = await startAdventure(deps, post({ petId, adventureId: 'meadow_walk' }));
    expect(res.status).toBe(200);
    expect(admin.command).toHaveBeenCalledTimes(2);
    // Same idempotency key for both attempts.
    const calls = vi.mocked(admin.command).mock.calls;
    expect(calls[0]![1]).toBe(calls[1]![1]);
  });

  it('gives up after repeated state changes', async () => {
    const { deps, admin, refuseNext } = makeDeps();
    refuseNext('state_changed');
    const res = await startAdventure(deps, post({ petId, adventureId: 'meadow_walk' }));
    expect(res.status).toBe(409);
    expect((await res.json()).error.message).toBe('state_changed');
    expect(admin.command).toHaveBeenCalledTimes(3);
  });

  it('replays a finished start instead of refusing it on a changed pet', async () => {
    const { deps, base, admin } = makeDeps();
    const rows = hatchedPet();
    vi.mocked(base.lookupCommand).mockResolvedValue({
      status: 'replay',
      pet: rows.pet,
      state: rows.state,
    });
    // creek needs a higher level than the pet has now: normally refused.
    const res = await startAdventure(deps, post({ petId, adventureId: 'creek' }));
    expect(res.status).toBe(200);
    expect((await res.json()).replayed).toBe(true);
    expect(admin.command).not.toHaveBeenCalled();
  });

  it('refuses to plan an adventure when the seed cannot be read', async () => {
    const { deps, admin } = makeDeps();
    vi.mocked(admin.stats).mockResolvedValue(null);
    const res = await startAdventure(deps, post({ petId, adventureId: 'meadow_walk' }));
    expect(res.status).toBe(500);
    expect(admin.command).not.toHaveBeenCalled();
  });

  it('maps a database refusal to 409 with its code', async () => {
    const { deps, refuseNext } = makeDeps();
    refuseNext('not_back_yet');
    const res = await claimAdventure(deps, post({ petId }));
    expect(res.status).toBe(409);
    expect((await res.json()).error.message).toBe('not_back_yet');
  });

  it('answers 404 for a pet of someone else', async () => {
    const { deps } = makeDeps();
    const other = '11111111-2222-4333-8444-555555555555';
    expect((await claimAdventure(deps, post({ petId: other }))).status).toBe(404);
  });

  it('knows when the pet is out', async () => {
    const { deps, adventures } = makeDeps();
    const auth = await deps.auth(get());
    const read = auth.status === 'ok' ? auth.db.progress : undefined;
    expect(await isAwayOnAdventure(read, petId, new Date(NOW))).toBe(false);
    adventures.push({
      id: '22222222-3333-4444-8555-666666666666',
      adventure_id: 'creek',
      started_at: NOW,
      ends_at: '2026-12-20T12:00:00Z',
      claimed_at: null,
      outcome: null,
    });
    expect(await isAwayOnAdventure(read, petId, new Date(NOW))).toBe(true);
    expect(await isAwayOnAdventure(read, petId, new Date('2026-12-20T12:00:01Z'))).toBe(false);
  });
});
