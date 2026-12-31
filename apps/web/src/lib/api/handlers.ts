import type { PcReadDb } from './pc-handlers';
import type { ProgressReadDb } from './progress-types';
import type { SkillReadDb } from './skill-types';
import {
  buildDataExport,
  planProfileUpdate,
  stableStringify,
  type AuditLogRow,
  type Clock,
  type ExportBillingRows,
  type ExportSocialRows,
  type ExportDeviceRow,
  type ExportEventRow,
  type ExportPresenceRow,
  type ExportPetActivityRow,
  type ExportPetExperienceRow,
  type ExportPetRow,
  type PetActivityRow,
  type PetCommitPlan,
  type PetRow,
  type PetStateRow,
  type PresenceSnapshot,
  type PrivacyPreferenceRow,
  type ProfilePatch,
  type ProfileRow,
} from '@pet-agent/core';
import {
  DeleteAccountCommandSchema,
  IDEMPOTENCY_HEADER,
  IdempotencyKeySchema,
  MINIMUM_AGE,
  type Profile,
  UpdateProfileCommandSchema,
} from '@pet-agent/protocol';
import type { AiReadDb } from './ai-types';
import type { RuntimeRow } from './runner-types';
import { apiError, json, readJson, validationError } from './http';

/** Data the handlers need, behind interfaces so they can be tested without Supabase. */
export interface AuthedUser {
  id: string;
  email: string | null;
  createdAt: string | null;
  /** Supabase auth session id (JWT claim `session_id`); recorded with device registration. */
  sessionId?: string | null;
}

/** Reads that run under RLS as the user. */
export interface UserDb {
  getProfile(): Promise<ProfileRow | null>;
  listPrivacyPreferences(): Promise<PrivacyPreferenceRow[]>;
  listAuditLogs(): Promise<AuditLogRow[]>;
  /** The caller's pet with snapshot and recent activities, or null. */
  getPet(): Promise<{ pet: PetRow; state: PetStateRow; activities: PetActivityRow[] } | null>;
  listPetsForExport(): Promise<ExportPetRow[]>;
  listPetActivities(): Promise<ExportPetActivityRow[]>;
  listPetExperience(): Promise<ExportPetExperienceRow[]>;
  listEvents(): Promise<ExportEventRow[]>;
  /** Devices, capabilities, permissions, the pet id and presence, read under RLS. */
  getPresenceSnapshot(): Promise<PresenceSnapshot>;
  listDevicesForExport(): Promise<ExportDeviceRow[]>;
  listPresenceForExport(): Promise<ExportPresenceRow[]>;
  /** Phase 5 reads (chat, memories, settings, …); absent in older test fakes. */
  ai?: AiReadDb;
  /** Phase 5b: the user's runtimes (personal runners), read under RLS. */
  listRuntimes?(): Promise<RuntimeRow[]>;
  /** Phase 7: skills, reminders, schedules, integrations, activity. */
  skills?: SkillReadDb;
  /** Phase 8: inventory, adventures, achievements. */
  progress?: ProgressReadDb;
  /** Phase 9: own entitlements and Stripe customer link, for the export. */
  billing?: { exportAll(): Promise<ExportBillingRows> };
  /** Phase 10: social profile, friendships, blocks, visits, own reports. */
  social?: { exportAll(): Promise<ExportSocialRows> };
  /** Commands to a PC from the web (ADR 0031). */
  pc?: PcReadDb;
}

export type CommitOutcome =
  | { ok: true; pet: PetRow; state: PetStateRow; replayed: boolean }
  | { ok: false; reason: 'conflict' | 'stale' | 'not_found' | 'exists' | 'invalid' | 'error' };

export type LookupOutcome =
  | { status: 'none' }
  | { status: 'replay'; pet: PetRow; state: PetStateRow }
  | { status: 'conflict' }
  | { status: 'error' };

export type UpdateProfileOutcome =
  | { ok: true; profile: ProfileRow; replayed: boolean }
  | { ok: false; reason: 'conflict' | 'not_found' | 'invalid' | 'error' };

/** Privileged writes (service role). Every method takes the verified user id. */
export interface AdminDb {
  updateProfile(
    userId: string,
    key: string,
    requestHash: string,
    patch: ProfilePatch,
  ): Promise<UpdateProfileOutcome>;
  recordAudit(userId: string, action: string, metadata?: Record<string, unknown>): Promise<void>;
  deleteUser(userId: string): Promise<boolean>;
  lookupCommand(
    userId: string,
    key: string,
    requestHash: string,
    command: string,
  ): Promise<LookupOutcome>;
  commitPetCommand(
    userId: string,
    key: string,
    requestHash: string,
    plan: PetCommitPlan,
  ): Promise<CommitOutcome>;
}

export type AuthResult =
  | { status: 'ok'; user: AuthedUser; db: UserDb }
  | { status: 'unauthenticated' }
  | { status: 'unconfigured' };

export interface HandlerDeps {
  auth(request: Request): Promise<AuthResult>;
  admin(): AdminDb | null;
  clock: Clock;
  /** Returns false when the caller exceeded the limit. */
  allow(key: string): boolean;
  sha256(input: string): Promise<string>;
  /**
   * Phase 9: runs before an account is deleted (cancels web subscriptions).
   * false stops the deletion, so nobody keeps paying for a deleted account.
   */
  beforeAccountDeletion?(userId: string): Promise<boolean>;
}

function toProfile(row: ProfileRow): Profile {
  return {
    id: row.id,
    displayName: row.display_name,
    locale: row.locale === 'de' ? 'de' : 'en',
    birthYear: row.birth_year,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

export async function authenticate(deps: HandlerDeps, request: Request) {
  const auth = await deps.auth(request);
  if (auth.status === 'unconfigured')
    return { response: apiError('unavailable', 'backend not configured') };
  if (auth.status === 'unauthenticated')
    return { response: apiError('unauthorized', 'sign in required') };
  if (!deps.allow(`user:${auth.user.id}`))
    return { response: apiError('rate_limited', 'too many requests') };
  return { auth };
}

/** GET /api/v1/me */
export async function getMe(deps: HandlerDeps, request: Request): Promise<Response> {
  const { auth, response } = await authenticate(deps, request);
  if (!auth) return response;
  const profile = await auth.db.getProfile();
  if (!profile) return apiError('not_found', 'profile not found');
  return json({ user: { id: auth.user.id, email: auth.user.email }, profile: toProfile(profile) });
}

/** PATCH /api/v1/me/profile — command `profile.update` (ADR 0010). */
export async function updateProfile(deps: HandlerDeps, request: Request): Promise<Response> {
  const { auth, response } = await authenticate(deps, request);
  if (!auth) return response;

  const key = IdempotencyKeySchema.safeParse(request.headers.get(IDEMPOTENCY_HEADER));
  if (!key.success)
    return apiError('bad_request', `${IDEMPOTENCY_HEADER} header (UUID) is required`);

  const body = await readJson(request);
  if (body === undefined) return apiError('bad_request', 'invalid JSON body');
  const cmd = UpdateProfileCommandSchema.safeParse(body);
  if (!cmd.success) return validationError(cmd.error);

  const plan = planProfileUpdate(cmd.data, deps.clock);
  if (!plan.ok) {
    return plan.error.code === 'too_young'
      ? apiError('forbidden', `minimum age is ${MINIMUM_AGE}`)
      : apiError('bad_request', plan.error.message);
  }

  const admin = deps.admin();
  if (!admin) return apiError('unavailable', 'backend not configured');
  const hash = await deps.sha256(stableStringify(cmd.data));
  const result = await admin.updateProfile(auth.user.id, key.data, hash, plan.value);
  if (!result.ok) {
    switch (result.reason) {
      case 'conflict':
        return apiError('conflict', 'idempotency key was used for a different request');
      case 'not_found':
        return apiError('not_found', 'profile not found');
      case 'invalid':
        return apiError('bad_request', 'invalid profile values');
      default:
        return apiError('internal', 'could not update profile');
    }
  }
  return json({ profile: toProfile(result.profile), replayed: result.replayed });
}

/** GET /api/v1/me/export — reads run under RLS, so only the caller's rows can appear. */
export async function exportData(deps: HandlerDeps, request: Request): Promise<Response> {
  const { auth, response } = await authenticate(deps, request);
  if (!auth) return response;
  const [
    profile,
    privacyPreferences,
    auditLogs,
    pets,
    petActivities,
    petExperience,
    events,
    devices,
    presence,
    ai,
    skills,
    progress,
    billing,
    social,
    pcCommands,
  ] = await Promise.all([
    auth.db.getProfile(),
    auth.db.listPrivacyPreferences(),
    auth.db.listAuditLogs(),
    auth.db.listPetsForExport(),
    auth.db.listPetActivities(),
    auth.db.listPetExperience(),
    auth.db.listEvents(),
    auth.db.listDevicesForExport(),
    auth.db.listPresenceForExport(),
    auth.db.ai?.exportAll(),
    auth.db.skills?.exportAll(),
    auth.db.progress?.exportAll(),
    auth.db.billing?.exportAll(),
    auth.db.social?.exportAll(),
    auth.db.pc?.exportAll(),
  ]);
  const data = buildDataExport({
    user: auth.user,
    profile,
    privacyPreferences,
    auditLogs,
    pets,
    petActivities,
    petExperience,
    events,
    devices,
    presence,
    ...(ai ? { ai } : {}),
    ...(skills ? { skills } : {}),
    ...(progress ? { progress } : {}),
    ...(billing ? { billing } : {}),
    ...(social ? { social } : {}),
    ...(pcCommands ? { pcCommands } : {}),
    exportedAt: deps.clock.now(),
  });
  await deps.admin()?.recordAudit(auth.user.id, 'account.export');
  const date = data.exportedAt.slice(0, 10);
  return json(data, 200, {
    'content-disposition': `attachment; filename="pet-agent-export-${date}.json"`,
  });
}

/** DELETE /api/v1/me — body `{ "confirm": "DELETE" }`. */
export async function deleteAccount(deps: HandlerDeps, request: Request): Promise<Response> {
  const { auth, response } = await authenticate(deps, request);
  if (!auth) return response;
  const body = await readJson(request);
  const cmd = DeleteAccountCommandSchema.safeParse(body);
  if (!cmd.success) return validationError(cmd.error);

  const admin = deps.admin();
  if (!admin) return apiError('unavailable', 'backend not configured');
  if (deps.beforeAccountDeletion && !(await deps.beforeAccountDeletion(auth.user.id))) {
    return apiError('unavailable', 'could not cancel subscriptions; try again later');
  }
  // Recorded before deletion; the FK sets user_id to null afterwards (anonymised).
  await admin.recordAudit(auth.user.id, 'account.delete');
  const deleted = await admin.deleteUser(auth.user.id);
  if (!deleted) return apiError('internal', 'could not delete account');
  return json({ deleted: true });
}
