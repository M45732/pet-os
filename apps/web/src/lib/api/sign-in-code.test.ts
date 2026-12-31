import { fixedClock } from '@pet-agent/core';
import { describe, expect, it, vi } from 'vitest';
import type { AdminDb, AuthedUser, UserDb } from './handlers';
import { createSignInCode, type SignInCodeDeps } from './sign-in-code';

const userId = '0b0e7c3e-5d1f-4a43-9a6c-1f3a3f3b2a11';
const recordAudit = vi.fn(async () => {});

function makeDeps(overrides: Partial<SignInCodeDeps> = {}, user: Partial<AuthedUser> = {}) {
  recordAudit.mockClear();
  return {
    auth: async () => ({
      status: 'ok' as const,
      user: { id: userId, email: 'a@example.test', createdAt: null, ...user },
      db: {} as UserDb,
    }),
    admin: () => ({ recordAudit }) as unknown as AdminDb,
    clock: fixedClock('2026-12-31T12:00:00Z'),
    allow: () => true,
    sha256: async (s: string) => s,
    issueSignInCode: vi.fn(async () => ({ userId, code: '123456' })),
    allowSignInCode: () => true,
    ...overrides,
  } satisfies SignInCodeDeps;
}
const req = (headers: Record<string, string> = {}) =>
  new Request('https://x.test/api/v1/me/sign-in-code', { method: 'POST', headers });

describe('POST /me/sign-in-code', () => {
  it('returns a code for the signed-in account and audits it without the code', async () => {
    const deps = makeDeps();
    const res = await createSignInCode(deps, req());
    expect(res.status).toBe(201);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({
      email: 'a@example.test',
      code: '123456',
      expiresAt: '2026-12-31T12:10:00.000Z',
    });
    expect(deps.issueSignInCode).toHaveBeenCalledWith('a@example.test');
    expect(recordAudit).toHaveBeenCalledWith(userId, 'account.sign_in_code');
  });

  it('refuses Bearer tokens, so an app cannot outlive its unpairing', async () => {
    const deps = makeDeps();
    const res = await createSignInCode(deps, req({ authorization: 'Bearer x' }));
    expect(res.status).toBe(403);
    expect(deps.issueSignInCode).not.toHaveBeenCalled();
  });

  it('needs a session, an e-mail address and a configured backend', async () => {
    const signedOut = makeDeps({ auth: async () => ({ status: 'unauthenticated' }) });
    expect((await createSignInCode(signedOut, req())).status).toBe(401);
    expect((await createSignInCode(makeDeps({}, { email: null }), req())).status).toBe(400);
    expect((await createSignInCode(makeDeps({ admin: () => null }), req())).status).toBe(503);
  });

  it('limits how many codes a user can create', async () => {
    const deps = makeDeps({ allowSignInCode: () => false });
    expect((await createSignInCode(deps, req())).status).toBe(429);
    expect(deps.issueSignInCode).not.toHaveBeenCalled();
  });

  it('never returns a code of another account or after a failure', async () => {
    const other = makeDeps({ issueSignInCode: async () => ({ userId: 'other', code: '654321' }) });
    const res = await createSignInCode(other, req());
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain('654321');
    const failed = makeDeps({ issueSignInCode: async () => null });
    expect((await createSignInCode(failed, req())).status).toBe(500);
    expect(recordAudit).not.toHaveBeenCalled();
  });
});
