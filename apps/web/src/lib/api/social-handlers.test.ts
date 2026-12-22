import type { SocialOverview } from '@pet-agent/protocol';
import { describe, expect, it, vi } from 'vitest';
import type { UserDb } from './handlers';
import { getSocial, socialCommand, type SocialHandlerDeps } from './social-handlers';
import type { SocialAdminDb } from './social-types';

const USER = '0b0e7c3e-5d1f-4a43-9a6c-1f3a3f3b2a11';
const FRIEND = '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f';
const OVERVIEW: SocialOverview = {
  profile: { friendCode: 'ABCDEFGH', enabledAt: '2026-12-20T10:00:00.000Z' },
  restrictions: { nameHidden: false, suspendedUntil: null },
  paused: false,
  friends: [],
  incoming: [],
  outgoing: [],
  blocked: [],
  visits: [],
  unseen: 0,
  playedToday: [],
};

function setup(over: Partial<SocialAdminDb> = {}, db: Partial<UserDb> = {}) {
  const admin: SocialAdminDb = {
    overview: vi.fn(async () => OVERVIEW),
    command: vi.fn(async () => ({ ok: true as const, result: {}, replayed: false })),
    lookup: vi.fn(async () => 'none' as const),
    ...over,
  };
  const deps: SocialHandlerDeps = {
    auth: async () => ({
      status: 'ok',
      user: { id: USER, email: null, createdAt: null },
      db: { getPet: async () => null, ...db } as UserDb,
    }),
    admin: () => null,
    clock: { now: () => new Date('2026-12-20T12:00:00Z') },
    allow: () => true,
    sha256: async (s) => `h:${s.length}`,
    socialAdmin: () => admin,
  };
  return { deps, admin };
}

const post = (body: unknown, key: string | null = crypto.randomUUID()) =>
  new Request('http://localhost/api/v1/social', {
    method: 'POST',
    headers: key ? { 'idempotency-key': key } : {},
    body: JSON.stringify(body),
  });

describe('social handlers', () => {
  it('returns the validated overview', async () => {
    const { deps } = setup();
    const res = await getSocial(deps, new Request('http://localhost/x'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(OVERVIEW);
  });

  it('refuses an overview the database returns in an unexpected shape', async () => {
    const { deps } = setup({ overview: async () => ({ profile: 'x' }) });
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await getSocial(deps, new Request('http://localhost/x'))).status).toBe(500);
    err.mockRestore();
  });

  it('needs an idempotency key and a known command', async () => {
    const { deps, admin } = setup();
    expect((await socialCommand(deps, post({ type: 'social.enable' }, null))).status).toBe(400);
    expect((await socialCommand(deps, post({ type: 'friend.spy' }))).status).toBe(400);
    expect(admin.command).not.toHaveBeenCalled();
  });

  it('passes a normalised friend code and snake_case payloads', async () => {
    const { deps, admin } = setup();
    expect(
      (await socialCommand(deps, post({ type: 'friend.request', code: 'abcd efgh' }))).status,
    ).toBe(200);
    expect(admin.command).toHaveBeenLastCalledWith(
      USER,
      expect.any(String),
      expect.any(String),
      'friend.request',
      {
        code: 'ABCDEFGH',
      },
    );
    await socialCommand(deps, post({ type: 'user.report', userId: FRIEND, reason: 'spam' }));
    expect(admin.command).toHaveBeenLastCalledWith(
      USER,
      expect.any(String),
      expect.any(String),
      'user.report',
      {
        user_id: FRIEND,
        reason: 'spam',
        note: null,
      },
    );
  });

  it('maps refusals to 409 with the code', async () => {
    const { deps } = setup({
      command: async () => ({ ok: false, reason: 'refused', code: 'code_not_found' }),
    });
    const res = await socialCommand(deps, post({ type: 'friend.request', code: 'ABCDEFGH' }));
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: { message: 'code_not_found' } });
  });

  it('refuses a visit without an own pet before writing', async () => {
    const { deps, admin } = setup();
    const res = await socialCommand(
      deps,
      post({ type: 'pet.visit', userId: FRIEND, kind: 'visit', greeting: 'wave' }),
    );
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: { message: 'no_pet' } });
    expect(admin.command).not.toHaveBeenCalled();
  });

  it('replays a stored visit even if the pet could not visit now', async () => {
    const { deps, admin } = setup({
      lookup: vi.fn(async () => 'replay' as const),
      command: vi.fn(async () => ({ ok: true as const, result: {}, replayed: true })),
    });
    const res = await socialCommand(
      deps,
      post({ type: 'pet.visit', userId: FRIEND, kind: 'visit', greeting: 'wave' }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ replayed: true });
    expect(admin.lookup).toHaveBeenCalledWith(
      USER,
      expect.any(String),
      expect.any(String),
      'pet.visit',
    );
  });

  it('checks the visit again when the pet changed meanwhile', async () => {
    const calls: Record<string, unknown>[] = [];
    let n = 0;
    const { deps } = setup({
      command: vi.fn(async (_u, _k, _h, _c, payload: Record<string, unknown>) => {
        calls.push(payload);
        return ++n === 1
          ? { ok: false as const, reason: 'refused' as const, code: 'state_changed' }
          : { ok: true as const, result: {}, replayed: false };
      }),
    });
    // Without an own pet the handler refuses first; replay lets it reach the command.
    deps.socialAdmin()!.lookup = vi.fn(async () => 'replay' as const);
    const res = await socialCommand(
      deps,
      post({ type: 'pet.visit', userId: FRIEND, kind: 'visit', greeting: 'wave' }),
    );
    expect(res.status).toBe(200);
    expect(calls).toHaveLength(2);
  });

  it('reports a reused key before the pet refusal', async () => {
    const { deps, admin } = setup({ lookup: vi.fn(async () => 'conflict' as const) });
    const res = await socialCommand(
      deps,
      post({ type: 'pet.visit', userId: FRIEND, kind: 'visit', greeting: 'wave' }),
    );
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({
      error: { message: 'idempotency key was used for a different request' },
    });
    expect(admin.command).not.toHaveBeenCalled();
  });
});
