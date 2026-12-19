import { fixedClock, type ProfileRow } from '@pet-agent/core';
import { describe, expect, it, vi } from 'vitest';
import {
  deleteAccount,
  exportData,
  getMe,
  updateProfile,
  type AdminDb,
  type HandlerDeps,
} from './handlers';

const userId = '0b0e7c3e-5d1f-4a43-9a6c-1f3a3f3b2a11';
const commandId = '5f1d6e1c-9a0b-4c3d-8e7f-0a1b2c3d4e5f';
const row: ProfileRow = {
  id: userId,
  display_name: null,
  locale: 'de',
  birth_year: null,
  created_at: '2026-12-14T12:00:00Z',
  updated_at: '2026-12-14T12:00:00Z',
};

function makeDeps(overrides: Partial<HandlerDeps> = {}, admin?: Partial<AdminDb>) {
  const adminDb: AdminDb = {
    updateProfile: vi.fn(async (_u, _k, _h, patch) => ({
      ok: true as const,
      profile: { ...row, ...patch },
      replayed: false,
    })),
    recordAudit: vi.fn(async () => {}),
    deleteUser: vi.fn(async () => true),
    lookupCommand: vi.fn(async () => ({ status: 'none' as const })),
    commitPetCommand: vi.fn(async () => ({ ok: false as const, reason: 'error' as const })),
    ...admin,
  };
  const deps: HandlerDeps = {
    auth: async () => ({
      status: 'ok',
      user: { id: userId, email: 'a@example.test', createdAt: null },
      db: {
        getProfile: async () => row,
        listPrivacyPreferences: async () => [],
        listAuditLogs: async () => [],
        getPet: async () => null,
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
    admin: () => adminDb,
    clock: fixedClock('2026-12-14T12:00:00Z'),
    allow: () => true,
    sha256: async (s) => `h:${s}`,
    ...overrides,
  };
  return { deps, adminDb };
}

const req = (method: string, body?: unknown, headers: Record<string, string> = {}) =>
  new Request('https://x.test/api/v1/me', {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });

describe('auth handling', () => {
  it('401 without session', async () => {
    const { deps } = makeDeps({ auth: async () => ({ status: 'unauthenticated' }) });
    expect((await getMe(deps, req('GET'))).status).toBe(401);
  });
  it('503 when backend is not configured', async () => {
    const { deps } = makeDeps({ auth: async () => ({ status: 'unconfigured' }) });
    expect((await getMe(deps, req('GET'))).status).toBe(503);
  });
  it('429 when rate limited', async () => {
    const { deps } = makeDeps({ allow: () => false });
    expect((await getMe(deps, req('GET'))).status).toBe(429);
  });
});

describe('GET /me', () => {
  it('returns user and camelCase profile', async () => {
    const { deps } = makeDeps();
    const res = await getMe(deps, req('GET'));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      user: { id: userId },
      profile: { locale: 'de', displayName: null },
    });
  });
});

describe('PATCH /me/profile', () => {
  it('requires an idempotency key', async () => {
    const { deps } = makeDeps();
    expect((await updateProfile(deps, req('PATCH', { displayName: 'Mo' }))).status).toBe(400);
  });
  it('validates the body', async () => {
    const { deps } = makeDeps();
    const res = await updateProfile(
      deps,
      req('PATCH', { userId: 'x' }, { 'idempotency-key': commandId }),
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error.issues).toBeDefined();
  });
  it('enforces the age gate before writing', async () => {
    const { deps, adminDb } = makeDeps();
    const res = await updateProfile(
      deps,
      req('PATCH', { birthYear: 2015 }, { 'idempotency-key': commandId }),
    );
    expect(res.status).toBe(403);
    expect(adminDb.updateProfile).not.toHaveBeenCalled();
  });
  it('writes for the authenticated user with a stable request hash', async () => {
    const { deps, adminDb } = makeDeps();
    const res = await updateProfile(
      deps,
      req('PATCH', { locale: 'en', displayName: ' Mo ' }, { 'idempotency-key': commandId }),
    );
    expect(res.status).toBe(200);
    expect(adminDb.updateProfile).toHaveBeenCalledWith(
      userId,
      commandId,
      'h:{"displayName":"Mo","locale":"en"}',
      { display_name: 'Mo', locale: 'en' },
    );
    expect((await res.json()).profile.displayName).toBe('Mo');
  });
  it('maps idempotency conflicts to 409', async () => {
    const { deps } = makeDeps(
      {},
      { updateProfile: async () => ({ ok: false, reason: 'conflict' }) },
    );
    const res = await updateProfile(
      deps,
      req('PATCH', { locale: 'en' }, { 'idempotency-key': commandId }),
    );
    expect(res.status).toBe(409);
  });
});

describe('GET /me/export', () => {
  it('returns an attachment and audits the export', async () => {
    const { deps, adminDb } = makeDeps();
    const res = await exportData(deps, req('GET'));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-disposition')).toContain('pet-agent-export-2026-12-14.json');
    expect((await res.json()).format).toBe('pet-agent.export');
    expect(adminDb.recordAudit).toHaveBeenCalledWith(userId, 'account.export');
  });
});

describe('DELETE /me', () => {
  it('requires confirmation', async () => {
    const { deps, adminDb } = makeDeps();
    expect((await deleteAccount(deps, req('DELETE', { confirm: 'yes' }))).status).toBe(400);
    expect(adminDb.deleteUser).not.toHaveBeenCalled();
  });
  it('audits then deletes the authenticated user only', async () => {
    const { deps, adminDb } = makeDeps();
    const res = await deleteAccount(deps, req('DELETE', { confirm: 'DELETE' }));
    expect(res.status).toBe(200);
    expect(adminDb.recordAudit).toHaveBeenCalledWith(userId, 'account.delete');
    expect(adminDb.deleteUser).toHaveBeenCalledWith(userId);
  });
});
