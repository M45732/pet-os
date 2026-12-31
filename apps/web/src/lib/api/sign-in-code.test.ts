import { fixedClock } from '@pet-agent/core';
import { describe, expect, it, vi } from 'vitest';
import type { AdminDb, AuthedUser, UserDb } from './handlers';
import { createSignInCode, type SignInCodeDeps } from './sign-in-code';

const userId = '0b0e7c3e-5d1f-4a43-9a6c-1f3a3f3b2a11';
const sessionId = '5e550000-0000-4000-8000-0000000000e1';
const recordAudit = vi.fn(async () => {});

function makeDeps(overrides: Partial<SignInCodeDeps> = {}, user: Partial<AuthedUser> = {}) {
  recordAudit.mockClear();
  return {
    auth: async () => ({
      status: 'ok' as const,
      user: { id: userId, email: 'a@example.test', createdAt: null, sessionId, ...user },
      db: {} as UserDb,
    }),
    admin: () => ({ recordAudit }) as unknown as AdminDb,
    clock: fixedClock('2026-12-31T12:00:00Z'),
    allow: () => true,
    sha256: async (s: string) => s,
    issueSignInCode: vi.fn(async () => ({ userId, code: '123456' })),
    isWebSession: () => true,
    canCreateSignInCode: vi.fn(async (): Promise<boolean | null> => true),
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

  it('refuses sessions the web app did not open, before anything else', async () => {
    const foreign = makeDeps({ isWebSession: () => false });
    expect((await createSignInCode(foreign, req())).status).toBe(403);
    expect(foreign.canCreateSignInCode).not.toHaveBeenCalled();
    expect(foreign.issueSignInCode).not.toHaveBeenCalled();
  });

  it('refuses the session of a paired app, also when it is sent as a cookie', async () => {
    const paired = makeDeps({ canCreateSignInCode: vi.fn(async () => false) });
    expect((await createSignInCode(paired, req())).status).toBe(403);
    expect(paired.canCreateSignInCode).toHaveBeenCalledWith(userId, sessionId);
    expect(paired.issueSignInCode).not.toHaveBeenCalled();
    expect((await createSignInCode(makeDeps({}, { sessionId: null }), req())).status).toBe(403);
    const unknown = makeDeps({ canCreateSignInCode: async () => null });
    expect((await createSignInCode(unknown, req())).status).toBe(503);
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
