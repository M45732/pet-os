import type { SealedCredential } from '@pet-agent/agent';
import type { Database, Json } from '@pet-agent/database';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { SkillAdminDb } from './skill-handlers';
import {
  ACTIVITY_ACTIONS,
  type ActivityRow,
  type InstalledSkillRow,
  type IntegrationRow,
  type ReminderRow,
  type ScheduleRow,
  type SkillReadDb,
} from './skill-types';

type RpcClient = Pick<SupabaseClient<Database>, 'rpc'>;
type ReadClient = Pick<SupabaseClient<Database>, 'from'>;

function reason<R extends string>(code: string, map: Record<string, R>, fn: string): R | 'error' {
  const r = map[code];
  if (r) return r;
  console.error(`${fn} failed`, code);
  return 'error';
}

const COMMAND = {
  P0409: 'conflict',
  P0404: 'not_found',
  P0429: 'limit',
  '22023': 'invalid',
} as const;

/** Phase 7 commands through the SQL functions (service role). */
export function createSkillAdminDb(db: RpcClient): SkillAdminDb {
  return {
    async skillUpdate(userId, key, hash, skill, patch) {
      const { data, error } = await db.rpc('app_skill_update', {
        p_user_id: userId,
        p_idempotency_key: key,
        p_request_hash: hash,
        p_skill: skill as Json,
        p_patch: patch as Json,
      });
      if (error) return { ok: false, reason: reason(error.code, COMMAND, 'app_skill_update') };
      const r = data as unknown as { skill: InstalledSkillRow; replayed: boolean };
      return { ok: true, skill: r.skill, replayed: r.replayed };
    },
    async reminderCreate(userId, key, hash, reminder) {
      const { data, error } = await db.rpc('app_reminder_create', {
        p_user_id: userId,
        p_idempotency_key: key,
        p_request_hash: hash,
        p_reminder: reminder as Json,
      });
      if (error) return { ok: false, reason: reason(error.code, COMMAND, 'app_reminder_create') };
      const r = data as unknown as { reminder: ReminderRow; replayed: boolean };
      return { ok: true, reminder: r.reminder, replayed: r.replayed };
    },
    async reminderCancel(userId, id) {
      const { error } = await db.rpc('app_reminder_cancel', {
        p_user_id: userId,
        p_reminder_id: id,
        p_actor: 'user',
      });
      if (!error) return { ok: true };
      return {
        ok: false,
        reason: reason(
          error.code,
          { P0404: 'not_found', P0410: 'stale' } as const,
          'app_reminder_cancel',
        ),
      };
    },
    async scheduleUpsert(userId, key, hash, schedule) {
      const { data, error } = await db.rpc('app_schedule_upsert', {
        p_user_id: userId,
        p_idempotency_key: key,
        p_request_hash: hash,
        p_schedule: schedule as Json,
      });
      if (error) return { ok: false, reason: reason(error.code, COMMAND, 'app_schedule_upsert') };
      const r = data as unknown as { schedule: ScheduleRow; replayed: boolean };
      return { ok: true, schedule: r.schedule, replayed: r.replayed };
    },
    async oauthStateCreate(userId, provider, stateHash, verifier, returnTo) {
      const { error } = await db.rpc('app_oauth_state_create', {
        p_user_id: userId,
        p_provider: provider,
        p_state_hash: stateHash,
        p_code_verifier: verifier,
        p_return_to: returnTo,
      });
      if (!error) return { ok: true };
      return {
        ok: false,
        reason: reason(error.code, { P0429: 'limit' } as const, 'app_oauth_state_create'),
      };
    },
    async oauthStateTake(userId, stateHash) {
      const { data, error } = await db.rpc('app_oauth_state_take', {
        p_user_id: userId,
        p_state_hash: stateHash,
      });
      if (error) {
        console.error('app_oauth_state_take failed', error.code);
        return null;
      }
      return (
        (data as unknown as {
          provider: string;
          code_verifier: string;
          return_to: string;
        } | null) ?? null
      );
    },
    async integrationSave(userId, integration, credential) {
      const { data, error } = await db.rpc('app_integration_save', {
        p_user_id: userId,
        p_integration: integration as Json,
        p_credential: credential as unknown as Json,
      });
      if (error) {
        console.error('app_integration_save failed', error.code);
        return null;
      }
      return (data as unknown as { integration: IntegrationRow }).integration;
    },
    async integrationRemove(userId, provider) {
      const { error } = await db.rpc('app_integration_remove', {
        p_user_id: userId,
        p_provider: provider,
      });
      if (!error) return { ok: true };
      return {
        ok: false,
        reason: reason(error.code, { P0404: 'not_found' } as const, 'app_integration_remove'),
      };
    },
    async integrationCredential(userId, provider) {
      const { data, error } = await db.rpc('app_integration_credential', {
        p_user_id: userId,
        p_provider: provider,
      });
      if (error) throw new Error(`app_integration_credential failed: ${error.code}`);
      return (
        (data as unknown as Awaited<ReturnType<SkillAdminDb['integrationCredential']>>) ?? null
      );
    },
    async integrationTouch(id, credential: SealedCredential | null, err, revoked) {
      const { error } = await db.rpc('app_integration_touch', {
        p_integration_id: id,
        p_credential: credential as unknown as Json,
        p_error: err,
        p_revoked: revoked,
      });
      if (error) console.error('app_integration_touch failed', error.code);
    },
  };
}

function must<T>(res: { data: T | null; error: { code: string } | null }, what: string): T {
  if (res.error) throw new Error(`${what} read failed: ${res.error.code}`);
  return (res.data ?? []) as T;
}

async function readAllRows(
  client: ReadClient,
  table: 'installed_skills' | 'reminders' | 'schedules' | 'integrations',
  columns: string,
  orderBy: string,
) {
  const rows: Record<string, unknown>[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await client
      .from(table)
      .select(columns)
      .order(orderBy as never)
      .range(from, from + 999);
    if (error) throw new Error(`${table} export failed: ${error.code}`);
    rows.push(...((data ?? []) as unknown as Record<string, unknown>[]));
    if (!data || data.length < 1000) break;
  }
  return rows;
}

const SKILL_COLUMNS =
  'skill_id, version, installed, enabled, permissions, installed_at, updated_at';
const REMINDER_COLUMNS =
  'id, pet_id, text, due_at, recurrence, timezone, state, source, task_id, delivered_at, created_at, updated_at';
const SCHEDULE_COLUMNS =
  'id, pet_id, kind, local_time, timezone, weekdays, enabled, next_run_at, last_run_at, created_at, updated_at';
const INTEGRATION_COLUMNS =
  'id, provider, status, scopes, account_hint, error, last_used_at, created_at, updated_at';

/** reminder_insert allows at most this many scheduled reminders per user. */
const MAX_SCHEDULED_REMINDERS = 50;

/** RLS reads as the signed-in user (PostgREST). */
export function createSkillReadDb(client: ReadClient): SkillReadDb {
  return {
    async listSkills() {
      return must(
        await client.from('installed_skills').select(SKILL_COLUMNS).order('skill_id'),
        'skills',
      ) as unknown as InstalledSkillRow[];
    },
    async listReminders(limit) {
      // Scheduled reminders first and all of them (at most 50 per user), so that
      // delivered history can never push them out; then the latest history.
      const scheduled = must(
        await client
          .from('reminders')
          .select(REMINDER_COLUMNS)
          .eq('state', 'scheduled')
          .order('due_at', { ascending: true })
          .limit(MAX_SCHEDULED_REMINDERS),
        'reminders',
      ) as unknown as ReminderRow[];
      const history = must(
        await client
          .from('reminders')
          .select(REMINDER_COLUMNS)
          .eq('state', 'delivered')
          .order('due_at', { ascending: false })
          .limit(limit),
        'reminders',
      ) as unknown as ReminderRow[];
      return [...scheduled, ...history];
    },
    async listSchedules() {
      return must(
        await client.from('schedules').select(SCHEDULE_COLUMNS).order('kind'),
        'schedules',
      ) as unknown as ScheduleRow[];
    },
    async listIntegrations() {
      return must(
        await client.from('integrations').select(INTEGRATION_COLUMNS).order('provider'),
        'integrations',
      ) as unknown as IntegrationRow[];
    },
    async listActivity(limit) {
      return must(
        await client
          .from('audit_logs')
          .select('id, action, target_type, metadata, created_at')
          .in('action', [...ACTIVITY_ACTIONS])
          .order('created_at', { ascending: false })
          .limit(limit),
        'activity',
      ) as unknown as ActivityRow[];
    },
    async exportAll() {
      const [installedSkills, reminders, schedules, integrations] = await Promise.all([
        readAllRows(client, 'installed_skills', SKILL_COLUMNS, 'skill_id'),
        readAllRows(client, 'reminders', REMINDER_COLUMNS, 'created_at'),
        readAllRows(client, 'schedules', SCHEDULE_COLUMNS, 'created_at'),
        readAllRows(client, 'integrations', INTEGRATION_COLUMNS, 'created_at'),
      ]);
      return { installedSkills, reminders, schedules, integrations };
    },
  };
}
