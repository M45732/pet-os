import {
  availableIntegrations,
  exchangeCode,
  hashState,
  hasRequiredScopes,
  IntegrationError,
  revokeAtProvider,
  sealTokens,
  startAuthorization,
  type IntegrationConfig,
  type IntegrationCredentialRow,
  type Kek,
  type SealedCredential,
} from '@pet-agent/agent';
import { isValidTimeZone, SKILLS, stableStringify } from '@pet-agent/core';
import {
  CreateReminderCommandSchema,
  IDEMPOTENCY_HEADER,
  IdempotencyKeySchema,
  IntegrationProviderSchema,
  SkillIdSchema,
  UpdateSkillCommandSchema,
  UpsertScheduleCommandSchema,
  UuidSchema,
  type ActivityEntry,
  type InstalledSkillView,
  type IntegrationProvider,
  type IntegrationView,
  type ReminderView,
  type ScheduleView,
  type SkillPermission,
} from '@pet-agent/protocol';
import { authenticate, type HandlerDeps } from './handlers';
import { apiError, json, readJson, validationError } from './http';
import type {
  ActivityRow,
  InstalledSkillRow,
  IntegrationRow,
  ReminderRow,
  ScheduleRow,
} from './skill-types';

/**
 * Phase 7 API: skills, reminders, scheduled tasks, read-only integrations
 * (OAuth with PKCE) and the activity log (docs/SKILL_SYSTEM.md, ADR 0019/0020).
 * Reads run under RLS as the user; writes go through the app_* functions.
 */

type Fail<R extends string> = { ok: false; reason: R | 'error' };

export interface SkillAdminDb {
  skillUpdate(
    userId: string,
    key: string,
    hash: string,
    skill: { skill_id: string; version: string; default_installed: boolean },
    patch: Record<string, unknown>,
  ): Promise<
    | { ok: true; skill: InstalledSkillRow; replayed: boolean }
    | Fail<'conflict' | 'not_found' | 'limit' | 'invalid'>
  >;
  reminderCreate(
    userId: string,
    key: string,
    hash: string,
    reminder: { text: string; due_at: string; recurrence: string; timezone: string },
  ): Promise<
    | { ok: true; reminder: ReminderRow; replayed: boolean }
    | Fail<'conflict' | 'not_found' | 'limit' | 'invalid'>
  >;
  reminderCancel(userId: string, id: string): Promise<{ ok: true } | Fail<'not_found' | 'stale'>>;
  scheduleUpsert(
    userId: string,
    key: string,
    hash: string,
    schedule: Record<string, unknown>,
  ): Promise<
    | { ok: true; schedule: ScheduleRow; replayed: boolean }
    | Fail<'conflict' | 'not_found' | 'limit' | 'invalid'>
  >;
  oauthStateCreate(
    userId: string,
    provider: IntegrationProvider,
    stateHash: string,
    verifier: string,
    returnTo: string,
  ): Promise<{ ok: true } | Fail<'limit'>>;
  /** Single use; null when unknown, foreign or expired. */
  oauthStateTake(
    userId: string,
    stateHash: string,
  ): Promise<{ provider: string; code_verifier: string; return_to: string } | null>;
  integrationSave(
    userId: string,
    integration: { provider: IntegrationProvider; scopes: string[]; account_hint: string | null },
    credential: SealedCredential,
  ): Promise<IntegrationRow | null>;
  integrationRemove(
    userId: string,
    provider: IntegrationProvider,
  ): Promise<{ ok: true } | Fail<'not_found'>>;
  integrationCredential(userId: string, provider: string): Promise<IntegrationCredentialRow | null>;
  integrationTouch(
    id: string,
    credential: SealedCredential | null,
    error: string | null,
    revoked: boolean,
  ): Promise<void>;
}

export interface SkillHandlerDeps extends HandlerDeps {
  skillAdmin(): SkillAdminDb | null;
  /** Current KEK; integrations need it to seal tokens. */
  kek(): Kek | null;
  /** OAuth clients; null = no integration configured on this deployment. */
  integrationConfig(): IntegrationConfig | null;
  /** fetch for the OAuth token exchange (tests). */
  fetchImpl?: (url: string, init: RequestInit) => Promise<Response>;
}

const iso = (s: string | null) => (s === null ? null : new Date(s).toISOString());

// ------------------------------------------------------------------ mappers

/** Every known skill: the stored choice or the manifest default. */
export function skillViews(rows: InstalledSkillRow[]): InstalledSkillView[] {
  return Object.values(SKILLS).map((m) => {
    const row = rows.find((r) => r.skill_id === m.id);
    const stored = (row?.permissions ?? {}) as Record<string, unknown>;
    const permissions: Partial<Record<SkillPermission, boolean>> = {};
    for (const p of m.permissions) permissions[p] = stored[p] === true;
    return {
      skillId: m.id,
      version: row?.version ?? m.version,
      installed: row ? row.installed : m.defaultInstalled,
      enabled: row ? row.enabled : m.defaultInstalled,
      permissions,
      installedAt: row && row.installed ? iso(row.installed_at) : null,
    };
  });
}

export function reminderView(r: ReminderRow): ReminderView {
  return {
    id: r.id,
    text: r.text,
    dueAt: new Date(r.due_at).toISOString(),
    recurrence: r.recurrence,
    timezone: r.timezone,
    state: r.state,
    source: r.source,
    createdAt: new Date(r.created_at).toISOString(),
    deliveredAt: iso(r.delivered_at),
  };
}

export function scheduleView(r: ScheduleRow): ScheduleView {
  return {
    id: r.id,
    kind: r.kind,
    localTime: r.local_time,
    timezone: r.timezone,
    weekdays: r.weekdays,
    enabled: r.enabled,
    nextRunAt: iso(r.next_run_at),
    lastRunAt: iso(r.last_run_at),
  };
}

export function integrationView(r: IntegrationRow): IntegrationView {
  return {
    id: r.id,
    provider: r.provider,
    status: r.status,
    scopes: r.scopes,
    accountHint: r.account_hint,
    createdAt: new Date(r.created_at).toISOString(),
    lastUsedAt: iso(r.last_used_at),
    error: r.error,
  };
}

function activityView(r: ActivityRow): ActivityEntry {
  return {
    id: r.id,
    action: r.action,
    targetType: r.target_type,
    metadata: r.metadata ?? {},
    createdAt: new Date(r.created_at).toISOString(),
  };
}

// ------------------------------------------------------------------ helpers

async function setup(deps: SkillHandlerDeps, request: Request) {
  const { auth, response } = await authenticate(deps, request);
  if (!auth) return { response };
  const read = auth.db.skills;
  if (!read) return { response: apiError('unavailable', 'backend not configured') };
  return { auth, read };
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

function adminOrUnavailable(deps: SkillHandlerDeps) {
  const admin = deps.skillAdmin();
  return admin ? { admin } : { error: apiError('unavailable', 'backend not configured') };
}

const conflict = () => apiError('conflict', 'idempotency key was used for a different request');

// ------------------------------------------------------------------ skills

/** GET /api/v1/skills — every skill of the catalogue with the user's state. */
export async function listSkills(deps: SkillHandlerDeps, request: Request): Promise<Response> {
  const s = await setup(deps, request);
  if (!s.read) return s.response;
  return json({ skills: skillViews(await s.read.listSkills()) });
}

/** PATCH /api/v1/skills/<id> — command `skill.update` (install, enable, permissions). */
export async function updateSkill(
  deps: SkillHandlerDeps,
  request: Request,
  idParam: string,
): Promise<Response> {
  const id = SkillIdSchema.safeParse(idParam);
  if (!id.success) return apiError('not_found', 'skill not found');
  const s = await setup(deps, request);
  if (!s.read) return s.response;
  const cmd = await readCommand(request);
  if (cmd.error) return cmd.error;
  const parsed = UpdateSkillCommandSchema.safeParse(cmd.body);
  if (!parsed.success) return validationError(parsed.error);
  const manifest = SKILLS[id.data];
  const unknown = Object.keys(parsed.data.permissions ?? {}).filter(
    (p) => !manifest.permissions.includes(p as SkillPermission),
  );
  if (unknown.length > 0) return apiError('bad_request', 'permission_not_requested_by_skill');
  const a = adminOrUnavailable(deps);
  if (a.error) return a.error;
  const hash = await deps.sha256(
    stableStringify({ command: 'skill.update', id: id.data, body: parsed.data }),
  );
  const result = await a.admin.skillUpdate(
    s.auth.user.id,
    cmd.key,
    hash,
    {
      skill_id: manifest.id,
      version: manifest.version,
      default_installed: manifest.defaultInstalled,
    },
    parsed.data,
  );
  if (!result.ok) {
    if (result.reason === 'conflict') return conflict();
    if (result.reason === 'invalid') return apiError('bad_request', 'invalid update');
    return apiError('internal', 'failed');
  }
  const [view] = skillViews([result.skill]).filter((v) => v.skillId === id.data);
  return json({ skill: view, replayed: result.replayed });
}

// ------------------------------------------------------------------ reminders

/** GET /api/v1/reminders — upcoming and delivered reminders (not cancelled). */
export async function listReminders(deps: SkillHandlerDeps, request: Request): Promise<Response> {
  const s = await setup(deps, request);
  if (!s.read) return s.response;
  return json({ reminders: (await s.read.listReminders(100)).map(reminderView) });
}

/** POST /api/v1/reminders — command `reminder.create`. */
export async function createReminder(deps: SkillHandlerDeps, request: Request): Promise<Response> {
  const s = await setup(deps, request);
  if (!s.read) return s.response;
  const cmd = await readCommand(request);
  if (cmd.error) return cmd.error;
  const parsed = CreateReminderCommandSchema.safeParse(cmd.body);
  if (!parsed.success) return validationError(parsed.error);
  if (!isValidTimeZone(parsed.data.timezone)) return apiError('bad_request', 'invalid_time_zone');
  // The due time is checked by the command itself after its replay lookup: a retry of a
  // committed command gets the stored response even once the time has passed (ADR 0010).
  const inPast = new Date(parsed.data.dueAt).getTime() <= deps.clock.now().getTime();
  const a = adminOrUnavailable(deps);
  if (a.error) return a.error;
  const hash = await deps.sha256(
    stableStringify({ command: 'reminder.create', body: parsed.data }),
  );
  const result = await a.admin.reminderCreate(s.auth.user.id, cmd.key, hash, {
    text: parsed.data.text,
    due_at: parsed.data.dueAt,
    recurrence: parsed.data.recurrence,
    timezone: parsed.data.timezone,
  });
  if (!result.ok) {
    if (result.reason === 'conflict') return conflict();
    if (result.reason === 'not_found') return apiError('not_found', 'pet not found');
    if (result.reason === 'limit') return apiError('conflict', 'too_many_reminders');
    if (result.reason === 'invalid') {
      return apiError('bad_request', inPast ? 'time_in_past' : 'invalid reminder');
    }
    return apiError('internal', 'failed');
  }
  return json(
    { reminder: reminderView(result.reminder), replayed: result.replayed },
    result.replayed ? 200 : 201,
  );
}

/** DELETE /api/v1/reminders/<id> — cancels a scheduled reminder. Idempotent per state. */
export async function cancelReminder(
  deps: SkillHandlerDeps,
  request: Request,
  idParam: string,
): Promise<Response> {
  const id = UuidSchema.safeParse(idParam);
  if (!id.success) return apiError('not_found', 'reminder not found');
  const s = await setup(deps, request);
  if (!s.read) return s.response;
  const a = adminOrUnavailable(deps);
  if (a.error) return a.error;
  const result = await a.admin.reminderCancel(s.auth.user.id, id.data);
  if (!result.ok) {
    if (result.reason === 'not_found') return apiError('not_found', 'reminder not found');
    if (result.reason === 'stale') return apiError('conflict', 'reminder_not_scheduled');
    return apiError('internal', 'failed');
  }
  return json({ cancelled: true });
}

// ------------------------------------------------------------------ schedules

/** GET /api/v1/schedules */
export async function listSchedules(deps: SkillHandlerDeps, request: Request): Promise<Response> {
  const s = await setup(deps, request);
  if (!s.read) return s.response;
  return json({ schedules: (await s.read.listSchedules()).map(scheduleView) });
}

/** PUT /api/v1/schedules — command `schedule.upsert` (one schedule per kind). */
export async function upsertSchedule(deps: SkillHandlerDeps, request: Request): Promise<Response> {
  const s = await setup(deps, request);
  if (!s.read) return s.response;
  const cmd = await readCommand(request);
  if (cmd.error) return cmd.error;
  const parsed = UpsertScheduleCommandSchema.safeParse(cmd.body);
  if (!parsed.success) return validationError(parsed.error);
  if (!isValidTimeZone(parsed.data.timezone)) return apiError('bad_request', 'invalid_time_zone');
  const a = adminOrUnavailable(deps);
  if (a.error) return a.error;
  const hash = await deps.sha256(
    stableStringify({ command: 'schedule.upsert', body: parsed.data }),
  );
  const result = await a.admin.scheduleUpsert(s.auth.user.id, cmd.key, hash, {
    kind: parsed.data.kind,
    local_time: parsed.data.localTime,
    timezone: parsed.data.timezone,
    weekdays: parsed.data.weekdays,
    enabled: parsed.data.enabled,
  });
  if (!result.ok) {
    if (result.reason === 'conflict') return conflict();
    if (result.reason === 'not_found') return apiError('not_found', 'pet not found');
    if (result.reason === 'invalid') return apiError('bad_request', 'invalid schedule');
    return apiError('internal', 'failed');
  }
  return json({ schedule: scheduleView(result.schedule), replayed: result.replayed });
}

// ------------------------------------------------------------------ integrations

/** GET /api/v1/integrations — connections plus the providers this deployment offers. */
export async function listIntegrations(
  deps: SkillHandlerDeps,
  request: Request,
): Promise<Response> {
  const s = await setup(deps, request);
  if (!s.read) return s.response;
  const config = deps.integrationConfig();
  return json({
    integrations: (await s.read.listIntegrations()).map(integrationView),
    available: config && deps.kek() ? availableIntegrations(config) : [],
  });
}

/** POST /api/v1/integrations/<provider> — starts OAuth; returns the consent URL. */
export async function startIntegration(
  deps: SkillHandlerDeps,
  request: Request,
  providerParam: string,
): Promise<Response> {
  const provider = IntegrationProviderSchema.safeParse(providerParam);
  if (!provider.success) return apiError('not_found', 'integration not found');
  const s = await setup(deps, request);
  if (!s.read) return s.response;
  const config = deps.integrationConfig();
  if (!config || !deps.kek() || !availableIntegrations(config).includes(provider.data)) {
    return apiError('unavailable', 'integration_not_configured');
  }
  const a = adminOrUnavailable(deps);
  if (a.error) return a.error;
  const start = startAuthorization(config, provider.data);
  const saved = await a.admin.oauthStateCreate(
    s.auth.user.id,
    provider.data,
    start.stateHash,
    start.codeVerifier,
    '/skills',
  );
  if (!saved.ok) {
    return saved.reason === 'limit'
      ? apiError('rate_limited', 'too many pending authorisations')
      : apiError('internal', 'failed');
  }
  return json({ url: start.url });
}

function backTo(request: Request, path: string, params: Record<string, string>): Response {
  const url = new URL(path, request.url);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return new Response(null, {
    status: 303,
    headers: { location: url.toString(), 'cache-control': 'no-store' },
  });
}

/**
 * GET /api/v1/integrations/<provider>/callback?code&state — browser redirect
 * from the provider. Needs the same signed-in user (session cookie) that
 * started the flow; the state is single use.
 */
export async function integrationCallback(
  deps: SkillHandlerDeps,
  request: Request,
  providerParam: string,
): Promise<Response> {
  const provider = IntegrationProviderSchema.safeParse(providerParam);
  if (!provider.success) return apiError('not_found', 'integration not found');
  const s = await setup(deps, request);
  if (!s.read) return backTo(request, '/login', {});
  const url = new URL(request.url);
  const state = url.searchParams.get('state') ?? '';
  const code = url.searchParams.get('code') ?? '';
  const fail = (error: string) => backTo(request, '/skills', { error });
  if (!/^[A-Za-z0-9_-]{20,128}$/.test(state)) return fail('invalid_state');
  const a = adminOrUnavailable(deps);
  const config = deps.integrationConfig();
  const kek = deps.kek();
  if (a.error || !config || !kek) return fail('not_configured');
  // Take the state first: even a denied consent consumes it.
  const pending = await a.admin.oauthStateTake(s.auth.user.id, hashState(state));
  if (!pending || pending.provider !== provider.data) return fail('invalid_state');
  if (url.searchParams.get('error')) return fail('consent_denied');
  if (!code || code.length > 2048) return fail('invalid_code');
  try {
    const tokens = await exchangeCode(
      config,
      provider.data,
      code,
      pending.code_verifier,
      deps.fetchImpl ?? fetch,
      deps.clock.now(),
    );
    if (!hasRequiredScopes(provider.data, tokens.scopes)) return fail('scope_missing');
    if (!tokens.refreshToken) return fail('no_refresh_token');
    const saved = await a.admin.integrationSave(
      s.auth.user.id,
      {
        provider: provider.data,
        scopes: tokens.scopes.length ? tokens.scopes : [],
        account_hint: null,
      },
      sealTokens(kek, s.auth.user.id, provider.data, tokens),
    );
    if (!saved) return fail('save_failed');
  } catch (e) {
    return fail(e instanceof IntegrationError ? `provider_${e.code}` : 'exchange_failed');
  }
  return backTo(request, pending.return_to, { connected: provider.data });
}

/** DELETE /api/v1/integrations/<provider> — revokes at the provider (best effort), deletes tokens. */
export async function removeIntegration(
  deps: SkillHandlerDeps,
  request: Request,
  providerParam: string,
): Promise<Response> {
  const provider = IntegrationProviderSchema.safeParse(providerParam);
  if (!provider.success) return apiError('not_found', 'integration not found');
  const s = await setup(deps, request);
  if (!s.read) return s.response;
  const a = adminOrUnavailable(deps);
  if (a.error) return a.error;
  const config = deps.integrationConfig();
  const kek = deps.kek();
  let revoked = false;
  if (config && kek) {
    revoked = await revokeAtProvider(
      {
        db: a.admin,
        config,
        keks: [kek],
        ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
      },
      s.auth.user.id,
      provider.data,
    ).catch(() => false);
  }
  const result = await a.admin.integrationRemove(s.auth.user.id, provider.data);
  if (!result.ok) {
    return result.reason === 'not_found'
      ? apiError('not_found', 'integration not found')
      : apiError('internal', 'failed');
  }
  return json({ removed: true, revokedAtProvider: revoked });
}

// ------------------------------------------------------------------ activity

/** GET /api/v1/activity — what the pet and its skills did (audit log, no arguments). */
export async function listActivity(deps: SkillHandlerDeps, request: Request): Promise<Response> {
  const s = await setup(deps, request);
  if (!s.read) return s.response;
  return json({ entries: (await s.read.listActivity(100)).map(activityView) });
}
