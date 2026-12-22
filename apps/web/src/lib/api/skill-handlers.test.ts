import { randomBytes } from 'node:crypto';
import {
  decryptSecret,
  hashState,
  integrationAad,
  type IntegrationCredentialRow,
  type SealedCredential,
} from '@pet-agent/agent';
import {
  ActivityResponseSchema,
  IntegrationsResponseSchema,
  RemindersResponseSchema,
  SkillsResponseSchema,
} from '@pet-agent/protocol';
import { describe, expect, it, vi } from 'vitest';
import type { AdminDb } from './handlers';
import {
  createReminder,
  integrationCallback,
  listActivity,
  listIntegrations,
  listReminders,
  listSkills,
  removeIntegration,
  startIntegration,
  updateSkill,
  upsertSchedule,
  type SkillAdminDb,
  type SkillHandlerDeps,
} from './skill-handlers';
import type {
  ActivityRow,
  InstalledSkillRow,
  IntegrationRow,
  ReminderRow,
  ScheduleRow,
  SkillReadDb,
} from './skill-types';

const userId = '0b0e7c3e-5d1f-4a43-9a6c-1f3a3f3b2a11';
const NOW = new Date('2026-12-20T09:00:00.000Z');
const idem = (n: number) => `9b000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** In-memory stand-in for the phase 7 SQL functions and RLS reads. */
function fake() {
  const skills: InstalledSkillRow[] = [];
  const reminders: ReminderRow[] = [];
  const schedules: ScheduleRow[] = [];
  const integrations: IntegrationRow[] = [];
  const credentials = new Map<string, SealedCredential>();
  const states = new Map<string, { provider: string; code_verifier: string; return_to: string }>();
  const activity: ActivityRow[] = [];
  const stored = new Map<string, string>();
  const replay = (key: string, hash: string) => {
    const s = stored.get(key);
    if (s === undefined) {
      stored.set(key, hash);
      return false;
    }
    return s === hash ? true : 'conflict';
  };
  const ts = NOW.toISOString();

  const read: SkillReadDb = {
    listSkills: async () => skills,
    listReminders: async () => reminders,
    listSchedules: async () => schedules,
    listIntegrations: async () => integrations,
    listActivity: async () => activity,
    exportAll: async () => ({
      installedSkills: [],
      reminders: [],
      schedules: [],
      integrations: [],
    }),
  };

  const admin: SkillAdminDb = {
    async skillUpdate(_u, key, hash, skill, patch) {
      const r = replay(key, hash);
      if (r === 'conflict') return { ok: false, reason: 'conflict' };
      let row = skills.find((s) => s.skill_id === skill.skill_id);
      if (!row) {
        row = {
          skill_id: skill.skill_id,
          version: skill.version,
          installed: skill.default_installed,
          enabled: true,
          permissions: {},
          installed_at: ts,
          updated_at: ts,
        };
        skills.push(row);
      }
      if (typeof patch.installed === 'boolean') row.installed = patch.installed;
      if (typeof patch.enabled === 'boolean') row.enabled = patch.enabled;
      if (patch.permissions)
        row.permissions = { ...(row.permissions as object), ...(patch.permissions as object) };
      return { ok: true, skill: row, replayed: r };
    },
    async reminderCreate(_u, key, hash, rem) {
      const r = replay(key, hash);
      if (r === 'conflict') return { ok: false, reason: 'conflict' };
      if (r) return { ok: true, reminder: reminders.at(-1)!, replayed: true };
      // Like reminder_insert: past due times are rejected for new commands only.
      if (new Date(rem.due_at).getTime() <= NOW.getTime()) return { ok: false, reason: 'invalid' };
      const row: ReminderRow = {
        id: `c1000000-0000-4000-8000-00000000000${reminders.length + 1}`,
        pet_id: 'c3000000-0000-4000-8000-000000000001',
        text: rem.text,
        due_at: rem.due_at,
        recurrence: rem.recurrence as ReminderRow['recurrence'],
        timezone: rem.timezone,
        state: 'scheduled',
        source: 'user',
        task_id: null,
        delivered_at: null,
        created_at: ts,
        updated_at: ts,
      };
      reminders.push(row);
      return { ok: true, reminder: row, replayed: r };
    },
    async reminderCancel() {
      return { ok: true };
    },
    async scheduleUpsert(_u, key, hash, s) {
      const r = replay(key, hash);
      if (r === 'conflict') return { ok: false, reason: 'conflict' };
      const row: ScheduleRow = {
        id: 'c2000000-0000-4000-8000-000000000001',
        pet_id: 'c3000000-0000-4000-8000-000000000001',
        kind: 'daily_briefing',
        local_time: String(s.local_time),
        timezone: String(s.timezone),
        weekdays: s.weekdays as number[],
        enabled: Boolean(s.enabled),
        next_run_at: '2026-12-21T06:30:00.000Z',
        last_run_at: null,
        created_at: ts,
        updated_at: ts,
      };
      schedules.splice(0, schedules.length, row);
      return { ok: true, schedule: row, replayed: r };
    },
    async oauthStateCreate(_u, provider, stateHash, verifier, returnTo) {
      states.set(stateHash, { provider, code_verifier: verifier, return_to: returnTo });
      return { ok: true };
    },
    async oauthStateTake(_u, stateHash) {
      const s = states.get(stateHash) ?? null;
      states.delete(stateHash);
      return s;
    },
    async integrationSave(_u, integration, credential) {
      const row: IntegrationRow = {
        id: `i-${integration.provider}`,
        provider: integration.provider,
        status: 'active',
        scopes: integration.scopes,
        account_hint: integration.account_hint,
        error: null,
        last_used_at: null,
        created_at: ts,
        updated_at: ts,
      };
      integrations.push(row);
      credentials.set(integration.provider, credential);
      return row;
    },
    async integrationRemove(_u, provider) {
      const row = integrations.find((i) => i.provider === provider && i.status !== 'revoked');
      if (!row) return { ok: false, reason: 'not_found' };
      row.status = 'revoked';
      credentials.delete(provider);
      return { ok: true };
    },
    async integrationCredential(_u, provider): Promise<IntegrationCredentialRow | null> {
      const c = credentials.get(provider);
      return c ? { integration_id: `i-${provider}`, scopes: [], ...c } : null;
    },
    async integrationTouch() {},
  };
  return { read, admin, skills, reminders, integrations, credentials, states, activity };
}

function setup(opts: { configured?: boolean } = {}) {
  const f = fake();
  const kek = { id: 'k1', key: randomBytes(32) };
  const fetchImpl = vi.fn(async (url: string, _init: RequestInit) => {
    if (url.includes('revoke')) return new Response(null, { status: 200 });
    return Response.json({
      access_token: 'access-secret',
      refresh_token: 'refresh-secret',
      expires_in: 3600,
      scope: 'https://www.googleapis.com/auth/calendar.events.readonly',
    });
  });
  const deps: SkillHandlerDeps = {
    auth: async () => ({
      status: 'ok',
      user: { id: userId, email: null, createdAt: null },
      db: {
        getProfile: async () => null,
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
        skills: f.read,
      },
    }),
    admin: () => ({}) as AdminDb,
    skillAdmin: () => f.admin,
    kek: () => kek,
    integrationConfig: () =>
      opts.configured === false
        ? null
        : {
            appUrl: 'https://app.example',
            google: { clientId: 'g', clientSecret: 'gs' },
            microsoft: null,
          },
    fetchImpl,
    clock: { now: () => NOW },
    allow: () => true,
    sha256: async (s) => `h:${s}`,
  };
  return { deps, f, kek, fetchImpl };
}

const req = (method: string, body?: unknown, key?: string, url = 'http://localhost/api') =>
  new Request(url, {
    method,
    headers: { 'content-type': 'application/json', ...(key ? { 'idempotency-key': key } : {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });

describe('skills API (phase 7)', () => {
  it('lists the whole catalogue with defaults and stored choices', async () => {
    const { deps } = setup();
    const body = SkillsResponseSchema.parse(await (await listSkills(deps, req('GET'))).json());
    const byId = Object.fromEntries(body.skills.map((s) => [s.skillId, s]));
    expect(byId.reminder).toMatchObject({ installed: true, enabled: true, installedAt: null });
    expect(byId.reminder!.permissions).toEqual({ 'reminders.write': false });
    expect(byId.mail_guardian).toMatchObject({ installed: false, enabled: false });
  });

  it('installs a skill and grants only permissions the skill asks for', async () => {
    const { deps } = setup();
    const ok = await updateSkill(
      deps,
      req('PATCH', { installed: true, permissions: { 'calendar.read': true } }, idem(1)),
      'calendar_reader',
    );
    expect(ok.status).toBe(200);
    expect((await ok.json()).skill).toMatchObject({
      installed: true,
      permissions: { 'calendar.read': true },
    });
    const foreign = await updateSkill(
      deps,
      req('PATCH', { permissions: { 'mail.read_metadata': true } }, idem(2)),
      'calendar_reader',
    );
    expect(foreign.status).toBe(400);
    expect((await updateSkill(deps, req('PATCH', {}, idem(3)), 'calendar_reader')).status).toBe(
      400,
    );
    expect(
      (await updateSkill(deps, req('PATCH', { enabled: true }, idem(4)), 'shell')).status,
    ).toBe(404);
    expect((await updateSkill(deps, req('PATCH', { enabled: true }), 'reminder')).status).toBe(400);
  });
});

describe('reminders and briefing API', () => {
  it('creates reminders in the future with a real time zone, replays by key', async () => {
    const { deps } = setup();
    const body = { text: 'Tee', dueAt: '2026-12-21T08:00:00.000Z', timezone: 'Europe/Berlin' };
    const first = await createReminder(deps, req('POST', body, idem(10)));
    expect(first.status).toBe(201);
    const again = await createReminder(deps, req('POST', body, idem(10)));
    expect(again.status).toBe(200);
    expect((await again.json()).replayed).toBe(true);
    const past = await createReminder(
      deps,
      req('POST', { ...body, dueAt: '2026-12-19T08:00:00.000Z' }, idem(11)),
    );
    expect((await past.json()).error.message).toBe('time_in_past');
    // A retry of the committed command still gets its stored response after the due time.
    const late = { ...deps, clock: { now: () => new Date('2026-12-22T09:00:00.000Z') } };
    const retry = await createReminder(late, req('POST', body, idem(10)));
    expect(retry.status).toBe(200);
    expect((await retry.json()).replayed).toBe(true);
    const zone = await createReminder(
      deps,
      req('POST', { ...body, timezone: 'Mars/Base' }, idem(12)),
    );
    expect((await zone.json()).error.message).toBe('invalid_time_zone');
    const list = RemindersResponseSchema.parse(
      await (await listReminders(deps, req('GET'))).json(),
    );
    expect(list.reminders).toHaveLength(1);
  });

  it('saves the daily briefing schedule', async () => {
    const { deps } = setup();
    const res = await upsertSchedule(
      deps,
      req(
        'PUT',
        {
          kind: 'daily_briefing',
          localTime: '07:30',
          timezone: 'Europe/Berlin',
          weekdays: [1, 2, 3],
          enabled: true,
        },
        idem(20),
      ),
    );
    expect(res.status).toBe(200);
    expect((await res.json()).schedule).toMatchObject({ localTime: '07:30', weekdays: [1, 2, 3] });
    const dup = await upsertSchedule(
      deps,
      req(
        'PUT',
        {
          kind: 'daily_briefing',
          localTime: '07:30',
          timezone: 'UTC',
          weekdays: [1, 1],
          enabled: true,
        },
        idem(21),
      ),
    );
    expect(dup.status).toBe(400);
  });
});

describe('integrations API (ADR 0020)', () => {
  it('offers only configured providers and refuses to start others', async () => {
    const { deps } = setup();
    const list = IntegrationsResponseSchema.parse(
      await (await listIntegrations(deps, req('GET'))).json(),
    );
    expect(list.available).toEqual(['google_calendar']);
    expect((await startIntegration(deps, req('POST'), 'microsoft_mail')).status).toBe(503);
    const off = setup({ configured: false });
    expect((await startIntegration(off.deps, req('POST'), 'google_calendar')).status).toBe(503);
  });

  it('runs the OAuth round trip: state once, PKCE verifier, sealed tokens', async () => {
    const { deps, f, kek, fetchImpl } = setup();
    const start = await startIntegration(deps, req('POST'), 'google_calendar');
    const url = new URL((await start.json()).url);
    const state = url.searchParams.get('state')!;
    expect(f.states.has(hashState(state))).toBe(true);

    const cb = (s: string, extra = '') =>
      integrationCallback(
        deps,
        req(
          'GET',
          undefined,
          undefined,
          `http://localhost/api/v1/integrations/google_calendar/callback?code=c1&state=${s}${extra}`,
        ),
        'google_calendar',
      );
    const ok = await cb(state);
    expect(ok.status).toBe(303);
    expect(ok.headers.get('location')).toBe('http://localhost/skills?connected=google_calendar');
    const body = new URLSearchParams(String(fetchImpl.mock.calls[0]![1].body));
    expect(f.states.size).toBe(0);
    expect(body.get('code_verifier')).toMatch(/^[A-Za-z0-9_-]{43,128}$/);

    const sealed = f.credentials.get('google_calendar')!;
    expect(JSON.stringify(sealed)).not.toContain('refresh-secret');
    const plain = decryptSecret(
      [kek],
      {
        keyId: sealed.key_id,
        wrappedKey: sealed.wrapped_key,
        nonce: sealed.nonce,
        ciphertext: sealed.ciphertext,
      },
      integrationAad(userId, 'google_calendar'),
    );
    expect(JSON.parse(plain)).toEqual({ a: 'access-secret', r: 'refresh-secret' });

    // The state is single use.
    const replay = await cb(state);
    expect(replay.headers.get('location')).toBe('http://localhost/skills?error=invalid_state');
  });

  it('a denied consent consumes the state and saves nothing', async () => {
    const { deps, f } = setup();
    const url = new URL(
      (await (await startIntegration(deps, req('POST'), 'google_calendar')).json()).url,
    );
    const state = url.searchParams.get('state')!;
    const res = await integrationCallback(
      deps,
      req('GET', undefined, undefined, `http://localhost/x?state=${state}&error=access_denied`),
      'google_calendar',
    );
    expect(res.headers.get('location')).toContain('error=consent_denied');
    expect(f.states.size).toBe(0);
    expect(f.integrations).toEqual([]);
  });

  it('disconnect revokes at Google and deletes the tokens', async () => {
    const { deps, f, fetchImpl } = setup();
    const url = new URL(
      (await (await startIntegration(deps, req('POST'), 'google_calendar')).json()).url,
    );
    await integrationCallback(
      deps,
      req(
        'GET',
        undefined,
        undefined,
        `http://localhost/x?code=c&state=${url.searchParams.get('state')}`,
      ),
      'google_calendar',
    );
    const res = await removeIntegration(deps, req('DELETE'), 'google_calendar');
    expect(await res.json()).toEqual({ removed: true, revokedAtProvider: true });
    expect(fetchImpl.mock.calls.at(-1)![0]).toBe('https://oauth2.googleapis.com/revoke');
    expect(f.credentials.size).toBe(0);
    expect((await removeIntegration(deps, req('DELETE'), 'google_calendar')).status).toBe(404);
  });
});

describe('activity API', () => {
  it('returns audit entries', async () => {
    const { deps, f } = setup();
    f.activity.push({
      id: 'a1000000-0000-4000-8000-000000000001',
      action: 'tool.call',
      target_type: 'agent_task',
      metadata: { tool: 'timekeeper.now', outcome: 'ok' },
      created_at: NOW.toISOString(),
    });
    const body = ActivityResponseSchema.parse(await (await listActivity(deps, req('GET'))).json());
    expect(body.entries[0]).toMatchObject({
      action: 'tool.call',
      metadata: { tool: 'timekeeper.now' },
    });
  });
});
