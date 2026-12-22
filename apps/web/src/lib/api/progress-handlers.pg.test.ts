/**
 * Integration test (phase 8): the progress API handlers against the real SQL
 * functions. Achievements on read, equipping, an adventure from start to claim,
 * and the refusals in between. Runs only when PG_INTEGRATION_URL is set
 * (scripts/db-integration.sh).
 */
import { createHash } from 'node:crypto';
import { createLifeState, type AdventureRow } from '@pet-agent/core';
import { ProgressCommandResponseSchema, ProgressResponseSchema } from '@pet-agent/protocol';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RpcClient } from './device-db';
import type { UserDb } from './handlers';
import { rpcOver } from './pg-rpc.testutil';
import { createProgressAdminDb } from './progress-db';
import {
  claimAdventure,
  equipItem,
  getProgress,
  startAdventure,
  type ProgressHandlerDeps,
} from './progress-handlers';
import type { AchievementRow, InventoryRow, ProgressReadDb } from './progress-types';

const url = process.env.PG_INTEGRATION_URL;
const USER = 'e8888888-8888-4888-8888-888888888888';
const PET = 'e8000000-0000-4000-8000-0000000000e8';

describe.skipIf(!url)('progress API against PostgreSQL', () => {
  const client = new pg.Client({ connectionString: url });
  let keyNo = 0;
  const key = () => `e8e8e8e8-0000-4000-8000-${String(++keyNo).padStart(12, '0')}`;

  // RLS reads stand-in: the same queries the PostgREST reader makes, scoped to the pet.
  const read: ProgressReadDb = {
    listInventory: async (petId) =>
      (
        await client.query(
          `select id, pet_id, item_id, source, slot, acquired_at::text from public.inventory_items
           where pet_id = $1 order by acquired_at`,
          [petId],
        )
      ).rows as InventoryRow[],
    listAdventures: async (petId, limit) =>
      (
        await client.query(
          `select id, pet_id, adventure_id, started_at::text, ends_at::text, outcome, claimed_at::text
           from public.adventures where pet_id = $1 order by started_at desc limit $2`,
          [petId, limit],
        )
      ).rows as AdventureRow[],
    listAchievements: async (petId) =>
      (
        await client.query(
          `select achievement_id, unlocked_at::text from public.achievements
           where pet_id = $1 order by unlocked_at`,
          [petId],
        )
      ).rows as AchievementRow[],
    exportAll: async () => ({ inventory: [], adventures: [], achievements: [] }),
  };
  const getPet = async () => {
    const pet = (await client.query('select * from public.pets where id = $1', [PET])).rows[0];
    const state = (
      await client.query(
        'select pet_id, state_version, state from public.pet_states where pet_id = $1',
        [PET],
      )
    ).rows[0];
    return pet && state ? { pet, state, activities: [] } : null;
  };
  const deps: ProgressHandlerDeps = {
    auth: async () => ({
      status: 'ok',
      user: { id: USER, email: null, createdAt: null },
      db: { getPet, progress: read } as unknown as UserDb,
    }),
    admin: () => null,
    progressAdmin: () => createProgressAdminDb(rpcOver(client) as RpcClient),
    clock: { now: () => new Date() },
    allow: () => true,
    sha256: async (s) => createHash('sha256').update(s).digest('hex'),
  };
  const post = (body: unknown) =>
    new Request('http://localhost/x', {
      method: 'POST',
      headers: { 'idempotency-key': key() },
      body: JSON.stringify(body),
    });

  beforeAll(async () => {
    await client.connect();
    await client.query(`insert into auth.users (id, email) values ($1, 'p8@example.test')`, [USER]);
    await client.query(
      `select public.app_commit_pet_command($1, gen_random_uuid(), 'h', 'pet.create', $2, null,
         '{"name":"Moss","species_id":"pebble"}', null,
         jsonb_build_object('rulesVersion', 1, 'simulatedUntil', now()), '[]', '[]', '[]')`,
      [USER, PET],
    );
    // Hatched two days ago, awake and rested (direct setup; the hatch command is tested elsewhere).
    const state = createLifeState(new Date(Date.now() - 2 * 86_400_000));
    state.mode = 'awake';
    state.simulatedUntil = new Date().toISOString();
    await client.query(
      `update public.pets set stage = 'baby', hatched_at = now() - interval '2 days', xp = 10
       where id = $1`,
      [PET],
    );
    await client.query('update public.pet_states set state = $2 where pet_id = $1', [
      PET,
      JSON.stringify(state),
    ]);
  });
  afterAll(async () => {
    await client.query('delete from auth.users where id = $1', [USER]);
    await client.end();
  });

  it('runs an adventure from start to claim, with rewards and refusals', async () => {
    const first = ProgressResponseSchema.parse(
      await (await getProgress(deps, new Request('http://localhost/x'))).json(),
    );
    expect(first.achievements.find((a) => a.id === 'first_steps')?.unlockedAt).not.toBeNull();
    expect(first.inventory.map((i) => i.itemId)).toEqual(['home_nest']);

    const home = await equipItem(deps, post({ petId: PET, itemId: 'home_nest', slot: 'home' }));
    expect(home.status).toBe(200);
    const appearance = (
      await client.query('select appearance from public.pets where id = $1', [PET])
    ).rows[0].appearance;
    expect(appearance.home).toBe('home_nest');

    const notOwned = await equipItem(deps, post({ petId: PET, itemId: 'bow_tie', slot: 'neck' }));
    expect(notOwned.status).toBe(409);
    expect((await notOwned.json()).error.message).toBe('not_owned');

    const started = await startAdventure(deps, post({ petId: PET, adventureId: 'meadow_walk' }));
    expect(started.status).toBe(200);
    const s = ProgressCommandResponseSchema.parse(await started.json());
    expect(s.progress.adventures.active?.outcome).toBeNull(); // hidden until back

    const again = await startAdventure(deps, post({ petId: PET, adventureId: 'meadow_walk' }));
    expect(again.status).toBe(409);
    expect((await again.json()).error.message).toBe('already_away');

    const early = await claimAdventure(deps, post({ petId: PET }));
    expect(early.status).toBe(409);
    expect((await early.json()).error.message).toBe('not_back_yet');

    // Let the adventure end in the past.
    await client.query(
      `update public.adventures set started_at = started_at - interval '1 hour',
         ends_at = ends_at - interval '1 hour' where pet_id = $1`,
      [PET],
    );
    const xpBefore = Number(
      (await client.query('select xp from public.pets where id = $1', [PET])).rows[0].xp,
    );
    const claimed = await claimAdventure(deps, post({ petId: PET }));
    expect(claimed.status).toBe(200);
    const c = ProgressCommandResponseSchema.parse(await claimed.json());
    expect(c.pet.xp).toBeGreaterThan(xpBefore);
    expect(c.unlocked).toContain('first_adventure');
    expect(c.progress.adventures.active).toBeNull();
    expect(c.progress.adventures.recent[0]?.outcome).not.toBeNull();
    expect(c.progress.inventory.map((i) => i.itemId)).toContain('deco_plant');

    const placed = await equipItem(
      deps,
      post({ petId: PET, itemId: 'deco_plant', slot: 'deco_1' }),
    );
    expect(placed.status).toBe(200);
    const p = ProgressCommandResponseSchema.parse(await placed.json());
    expect(p.progress.inventory.find((i) => i.itemId === 'deco_plant')?.slot).toBe('deco_1');
  });
});
