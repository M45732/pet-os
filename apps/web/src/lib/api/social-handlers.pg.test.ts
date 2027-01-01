/**
 * Integration test (phase 10): friends, a play date with a gift, the overview and
 * an embedded body from pairing to its pet view, through the API handlers into the
 * real SQL functions. Runs only when PG_INTEGRATION_URL is set (scripts/db-integration.sh).
 */
import { createHash, randomBytes } from 'node:crypto';
import { createLifeState, formatDeviceToken, runAction } from '@pet-agent/core';
import { BodyStateSchema, SocialOverviewSchema } from '@pet-agent/protocol';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createBodyAdminDb } from './body-db';
import {
  bodyHeartbeat,
  createDevicePairingCode,
  getBodyState,
  pairBody,
  type BodyHandlerDeps,
} from './body-handlers';
import { createDevicesDb, type RpcClient } from './device-db';
import type { UserDb } from './handlers';
import { rpcOver } from './pg-rpc.testutil';
import { createSocialAdminDb } from './social-db';
import { getSocial, socialCommand, type SocialHandlerDeps } from './social-handlers';

const url = process.env.PG_INTEGRATION_URL;
const A = '1a100000-0000-4000-8000-00000000a100';
const B = '1b100000-0000-4000-8000-00000000b100';

describe.skipIf(!url)('social and bodies against PostgreSQL', () => {
  const client = new pg.Client({ connectionString: url });
  let current = A;

  /** getPet over pg (the handlers only need the rows). */
  const userDb = (): UserDb =>
    ({
      async getPet() {
        const pet = (await client.query('select * from public.pets where user_id = $1', [current]))
          .rows[0];
        if (!pet) return null;
        const state = (
          await client.query(
            'select pet_id, state_version, state from public.pet_states where pet_id = $1',
            [pet.id],
          )
        ).rows[0];
        return { pet, state, activities: [] };
      },
    }) as unknown as UserDb;

  // Pass-through admin client: the supabase `from` builder is only needed for the body pet read.
  const rpc = () => rpcOver(client) as RpcClient;
  const deps: SocialHandlerDeps & BodyHandlerDeps = {
    auth: async () => ({
      status: 'ok',
      user: { id: current, email: null, createdAt: null },
      db: userDb(),
    }),
    admin: () => null,
    clock: { now: () => new Date() },
    allow: () => true,
    sha256: async (s) => createHash('sha256').update(s).digest('hex'),
    randomUuid: () => crypto.randomUUID(),
    randomBytes: (n) => new Uint8Array(randomBytes(n)),
    devices: () => createDevicesDb(rpc()),
    socialAdmin: () => createSocialAdminDb(rpc()),
    bodies: () => {
      const db = createBodyAdminDb(rpc() as never);
      return {
        ...db,
        async getPet(userId) {
          current = userId;
          return userDb().getPet();
        },
        async awayOnAdventure() {
          return false;
        },
      };
    },
  };

  const as = (user: string) => {
    current = user;
  };
  const command = async (body: object) => {
    const res = await socialCommand(
      deps,
      new Request('http://localhost/x', {
        method: 'POST',
        headers: { 'idempotency-key': crypto.randomUUID() },
        body: JSON.stringify(body),
      }),
    );
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };
  const overview = async () =>
    SocialOverviewSchema.parse(
      await (await getSocial(deps, new Request('http://localhost/x'))).json(),
    );

  beforeAll(async () => {
    await client.connect();
    for (const [id, name] of [
      [A, 'Ari'],
      [B, 'Bea'],
    ]) {
      await client.query(`insert into auth.users (id, email) values ($1, $2)`, [
        id,
        `${name}@example.test`,
      ]);
      const pet = crypto.randomUUID();
      const now = new Date();
      const egg = createLifeState(now);
      const hatched = runAction({ state: egg, seed: pet, xp: 0, action: 'hatch', now });
      if (!hatched.ok) throw new Error('hatch');
      await client.query(
        `select public.app_commit_pet_command($1, gen_random_uuid(), 'h', 'pet.create', $2, null,
           jsonb_build_object('name', $3::text, 'species_id', 'sprout'), null, $4::jsonb, '[]', '[]', '[]')`,
        [id, pet, name, JSON.stringify(egg)],
      );
      await client.query(
        `select public.app_commit_pet_command($1, gen_random_uuid(), 'h', 'pet.hatch', $2, 1, null,
           jsonb_build_object('stage', 'baby', 'level', 1, 'hatched_at', now()), $3::jsonb, '[]', '[]', '[]')`,
        [id, pet, JSON.stringify(hatched.value.state)],
      );
      await client.query(
        `insert into public.inventory_items (pet_id, user_id, item_id, source) values ($1, $2, 'scarf', 'adventure')`,
        [pet, id],
      );
    }
    // A has the scarf to give; B must not own one.
    await client.query(`delete from public.inventory_items where user_id = $1`, [B]);
  });
  afterAll(async () => {
    await client.query('delete from auth.users where id = any($1)', [[A, B]]);
    await client.end();
  });

  it('befriends by code, plays with a gift and shows only the pet card', async () => {
    as(A);
    expect((await overview()).profile).toBeNull();
    expect((await command({ type: 'social.enable' })).status).toBe(200);
    as(B);
    const enabled = await command({ type: 'social.enable' });
    const code = SocialOverviewSchema.parse(enabled.body.overview).profile!.friendCode;
    as(A);
    // An unknown code is refused, and the attempt still counts against the daily cap.
    const unknown = await command({ type: 'friend.request', code: 'ZZZZZZZZ' });
    expect(unknown).toMatchObject({ status: 409, body: { error: { message: 'code_not_found' } } });
    const attempts = await client.query(
      `select count(*)::int as n from public.social_request_attempts where user_id = $1`,
      [A],
    );
    expect(attempts.rows[0]).toEqual({ n: 1 });
    const req = await command({
      type: 'friend.request',
      code: `${code.slice(0, 4)}-${code.slice(4)}`.toLowerCase(),
    });
    expect(req.status).toBe(200);
    as(B);
    expect((await overview()).incoming[0]?.pet?.name).toBe('Ari');
    expect((await command({ type: 'friend.accept', userId: A })).status).toBe(200);

    as(A);
    const visit = await command({
      type: 'pet.visit',
      userId: B,
      kind: 'play',
      greeting: 'dance',
      giftItemId: 'scarf',
    });
    expect(visit.status).toBe(200);
    const after = SocialOverviewSchema.parse(visit.body.overview);
    expect(after.playedToday).toEqual([B]);
    expect(after.visits[0]).toMatchObject({
      direction: 'sent',
      kind: 'play',
      giftItemId: 'scarf',
      xp: 15,
    });
    expect(Object.keys(after.friends[0]!.pet!).sort()).toEqual(
      ['appearance', 'form', 'level', 'name', 'speciesId', 'stage'].sort(),
    );

    const again = await command({ type: 'pet.visit', userId: B, kind: 'play', greeting: 'wave' });
    expect(again).toMatchObject({
      status: 409,
      body: { error: { message: 'already_played_today' } },
    });

    as(B);
    const seen = await overview();
    expect(seen.unseen).toBe(1);
    expect(seen.visits[0]).toMatchObject({ direction: 'received', seen: false });
    expect((await overview()).unseen).toBe(0);
    const gift = await client.query(
      `select source from public.inventory_items where user_id = $1 and item_id = 'scarf'`,
      [B],
    );
    expect(gift.rows).toEqual([{ source: 'gift' }]);
  });

  it('pairs a body by code and shows it the pet', async () => {
    as(B);
    const created = await createDevicePairingCode(
      deps,
      new Request('http://localhost/x', { method: 'POST' }),
    );
    expect(created.status).toBe(201);
    const { code } = (await created.json()) as { code: string };
    const secret = Buffer.from(randomBytes(32)).toString('base64url');
    const paired = await pairBody(
      deps,
      new Request('http://localhost/x', {
        method: 'POST',
        body: JSON.stringify({
          code,
          name: 'Shelf body',
          clientVersion: '0.1.0',
          protocolVersions: { min: 1, max: 1 },
          capabilities: ['render.pet', 'input.touch'],
          secret,
        }),
      }),
    );
    expect(paired.status).toBe(201);
    const { deviceId } = (await paired.json()) as { deviceId: string };
    const reuse = await pairBody(
      deps,
      new Request('http://localhost/x', {
        method: 'POST',
        body: JSON.stringify({
          code,
          name: 'Second',
          clientVersion: '0.1.0',
          protocolVersions: { min: 1, max: 1 },
          capabilities: [],
          secret,
        }),
      }),
    );
    expect(reuse.status).toBe(404);

    const token = { 'x-device-token': formatDeviceToken(deviceId, secret) };
    current = A; // the body has no session: the owner comes from the token
    const beat = await bodyHeartbeat(
      deps,
      new Request('http://localhost/x', {
        method: 'POST',
        headers: token,
        body: JSON.stringify({ seq: 1, foreground: true, userActive: false, protocolVersion: 1 }),
      }),
    );
    expect(beat.status).toBe(200);
    const state = BodyStateSchema.parse(
      await (
        await getBodyState(deps, new Request('http://localhost/x', { headers: token }))
      ).json(),
    );
    expect(state.pet?.name).toBe('Bea');
    expect(state.role).toBe('primary');

    const wrong = await getBodyState(
      deps,
      new Request('http://localhost/x', {
        headers: {
          'x-device-token': formatDeviceToken(
            deviceId,
            secret.replace(/^./, (c) => (c === 'x' ? 'y' : 'x')),
          ),
        },
      }),
    );
    expect(wrong.status).toBe(403);
  });
});
