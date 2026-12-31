import 'server-only';
import { createHash, randomBytes, randomUUID, type KeyObject } from 'node:crypto';
import {
  systemClock,
  type DeviceRow,
  type PresenceRow,
  type PetRow,
  type PetStateRow,
  type ProfileRow,
} from '@pet-agent/core';
import { DB_ERROR } from '@pet-agent/database';
import { createSupabaseAdminClient } from '../supabase/admin';
import { hasWebSessionProof } from '../auth/web-session';
import { getRequestAuth } from '../supabase/request';
import { kekFromEnv, runnerSigningKeyFromEnv, type IntegrationConfig } from '@pet-agent/agent';
import { DeploymentEnvironmentSchema } from '@pet-agent/protocol';
import { createAiAdminDb, createAiReadDb } from './ai-db';
import type { AiHandlerDeps } from './ai-handlers';
import { createReplyDb } from './chat-reply-db';
import type { ChatReplyHandlerDeps } from './chat-reply-handlers';
import { createDevicesDb } from './device-db';
import type { DeviceAdminDb, DeviceHandlerDeps } from './device-handlers';
import type { AdminDb, CommitOutcome, LookupOutcome } from './handlers';
import type { PetHandlerDeps } from './pet-handlers';
import { createRateLimiter } from './rate-limit';
import { createRunnerDb } from './runner-db';
import { createProgressAdminDb, createProgressReadDb } from './progress-db';
import { readPetSnapshot } from './pet-read';
import { createPcAdminDb, createPcReadDb } from './pc-db';
import type { PcHandlerDeps } from './pc-handlers';
import { createSocialAdminDb, createSocialReadDb } from './social-db';
import type { SocialHandlerDeps } from './social-handlers';
import { createBodyAdminDb } from './body-db';
import type { BodyHandlerDeps } from './body-handlers';
import { createBillingAdminDb, createBillingReadDb } from './billing-db';
import { cancelBillingForDeletion, type BillingHandlerDeps } from './billing-handlers';
import type { BillingConfig } from './billing-types';
import { createStripeApi } from '../billing/stripe';
import type { ProgressHandlerDeps } from './progress-handlers';
import type { SignInCodeDeps } from './sign-in-code';
import { createSkillAdminDb, createSkillReadDb } from './skill-db';
import type { SkillHandlerDeps } from './skill-handlers';
import type { RunnerHandlerDeps, RuntimeRow } from './runner-handlers';

const allow = createRateLimiter(60, 60_000);
const allowSignInCode = createRateLimiter(5, 10 * 60_000);

function adminDb(): AdminDb | null {
  const db = createSupabaseAdminClient();
  if (!db) return null;
  return {
    async updateProfile(userId, key, requestHash, patch) {
      const { data, error } = await db.rpc('app_update_profile', {
        p_user_id: userId,
        p_idempotency_key: key,
        p_request_hash: requestHash,
        p_patch: { ...patch },
      });
      if (error) {
        if (error.code === DB_ERROR.idempotencyConflict) return { ok: false, reason: 'conflict' };
        if (error.code === DB_ERROR.notFound) return { ok: false, reason: 'not_found' };
        if (error.code === DB_ERROR.checkViolation) return { ok: false, reason: 'invalid' };
        console.error('app_update_profile failed', error.code);
        return { ok: false, reason: 'error' };
      }
      const result = data as unknown as { profile: ProfileRow; replayed: boolean };
      return { ok: true, profile: result.profile, replayed: result.replayed };
    },
    async recordAudit(userId, action, metadata) {
      const { error } = await db.rpc('app_record_audit', {
        p_user_id: userId,
        p_action: action,
        p_target_type: 'user',
        p_target_id: userId,
        p_metadata: (metadata ?? {}) as Record<string, never>,
      });
      if (error) console.error('app_record_audit failed', error.code);
    },
    async lookupCommand(userId, key, requestHash, command): Promise<LookupOutcome> {
      const { data, error } = await db.rpc('app_lookup_command', {
        p_user_id: userId,
        p_idempotency_key: key,
        p_request_hash: requestHash,
        p_command: command,
      });
      if (error) {
        if (error.code === DB_ERROR.idempotencyConflict) return { status: 'conflict' };
        console.error('app_lookup_command failed', error.code);
        return { status: 'error' };
      }
      if (data === null) return { status: 'none' };
      const stored = data as unknown as { pet: PetRow; state: PetStateRow };
      return { status: 'replay', pet: stored.pet, state: stored.state };
    },
    async commitPetCommand(userId, key, requestHash, plan): Promise<CommitOutcome> {
      const { data, error } = await db.rpc('app_commit_pet_command', {
        p_user_id: userId,
        p_idempotency_key: key,
        p_request_hash: requestHash,
        p_command: plan.command,
        p_pet_id: plan.petId,
        p_expected_version: plan.expectedVersion,
        p_create: plan.create,
        p_pet_patch: plan.petPatch as Record<string, never>,
        p_state: plan.state as unknown as Record<string, never>,
        p_activities: plan.activities,
        p_xp: plan.xp,
        p_events: plan.events as unknown as Record<string, never>[],
      });
      if (error) {
        switch (error.code) {
          case DB_ERROR.idempotencyConflict:
            return { ok: false, reason: 'conflict' };
          case DB_ERROR.staleVersion:
            return { ok: false, reason: 'stale' };
          case DB_ERROR.notFound:
            return { ok: false, reason: 'not_found' };
          case DB_ERROR.uniqueViolation:
            return { ok: false, reason: 'exists' };
          case DB_ERROR.checkViolation:
            return { ok: false, reason: 'invalid' };
          default:
            console.error('app_commit_pet_command failed', error.code);
            return { ok: false, reason: 'error' };
        }
      }
      const result = data as unknown as { pet: PetRow; state: PetStateRow; replayed: boolean };
      return { ok: true, pet: result.pet, state: result.state, replayed: result.replayed };
    },
    async deleteUser(userId) {
      const { error } = await db.auth.admin.deleteUser(userId);
      if (error) console.error('deleteUser failed', error.status);
      return !error;
    },
  };
}

function devicesDb(): DeviceAdminDb | null {
  const db = createSupabaseAdminClient();
  return db ? createDevicesDb(db) : null;
}

/** Reads every row of a query in pages (the API caps responses at max_rows = 1000). */
async function readAll<T>(
  page: (
    from: number,
    to: number,
  ) => PromiseLike<{ data: T[] | null; error: { code: string } | null }>,
  what: string,
): Promise<T[]> {
  const pageSize = 1000;
  const rows: T[] = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await page(from, from + pageSize - 1);
    if (error) throw new Error(`${what} read failed: ${error.code}`);
    rows.push(...(data ?? []));
    if (!data || data.length < pageSize) break;
  }
  return rows;
}

function aiDb() {
  const db = createSupabaseAdminClient();
  return db ? createAiAdminDb(db) : null;
}

/** KEK for new BYOK keys (ADR 0008); null disables BYOK. Never logged. */
function currentKek() {
  try {
    return kekFromEnv(process.env.CREDENTIALS_KEK, process.env.CREDENTIALS_KEK_ID);
  } catch {
    console.error('CREDENTIALS_KEK is invalid; BYOK disabled');
    return null;
  }
}

function runnerDb() {
  const db = createSupabaseAdminClient();
  return db ? createRunnerDb(db) : null;
}

/** `RUNNER_SIGNING_KEY` signs task envelopes for personal runners; null disables them. */
let signingKey: KeyObject | null | undefined;
function runnerSigningKey(): KeyObject | null {
  if (signingKey === undefined) {
    try {
      signingKey = runnerSigningKeyFromEnv(process.env.RUNNER_SIGNING_KEY);
    } catch {
      console.error('RUNNER_SIGNING_KEY is invalid; personal runners disabled');
      signingKey = null;
    }
  }
  return signingKey;
}

function progressAdminDb() {
  const db = createSupabaseAdminClient();
  return db ? createProgressAdminDb(db) : null;
}

function skillAdminDb() {
  const db = createSupabaseAdminClient();
  return db ? createSkillAdminDb(db) : null;
}

/**
 * OAuth clients for the read-only integrations (ADR 0020). Each provider is
 * offered only when its client id and secret are set; `APP_URL` builds the
 * redirect URIs registered with the provider.
 */
function integrationConfig(): IntegrationConfig | null {
  const appUrl = process.env.APP_URL ?? process.env.NEXT_PUBLIC_SITE_URL;
  if (!appUrl) return null;
  const client = (id?: string, secret?: string) =>
    id && secret ? { clientId: id, clientSecret: secret } : null;
  return {
    appUrl,
    google: client(process.env.GOOGLE_OAUTH_CLIENT_ID, process.env.GOOGLE_OAUTH_CLIENT_SECRET),
    microsoft: client(
      process.env.MICROSOFT_OAUTH_CLIENT_ID,
      process.env.MICROSOFT_OAUTH_CLIENT_SECRET,
    ),
  };
}

function socialAdminDb() {
  const db = createSupabaseAdminClient();
  return db ? createSocialAdminDb(db) : null;
}

function bodyAdminDb() {
  const db = createSupabaseAdminClient();
  return db ? createBodyAdminDb(db) : null;
}

function pcAdminDb() {
  const db = createSupabaseAdminClient();
  return db ? createPcAdminDb(db) : null;
}

function billingAdminDb() {
  const db = createSupabaseAdminClient();
  return db ? createBillingAdminDb(db) : null;
}

/**
 * Payment providers (ADR 0023). Each one is active only when all of its variables
 * are set; nothing here turns billing on (that is `billing_config.enforce`).
 */
function billingConfig(): BillingConfig {
  const env = process.env;
  // Blank values (as copied from .env.example) count as unset.
  const appUrl = env.APP_URL?.trim() || env.NEXT_PUBLIC_SITE_URL?.trim() || null;
  const prices: Record<string, 'companion' | 'agent_pro'> = {};
  if (env.STRIPE_PRICE_COMPANION) prices[env.STRIPE_PRICE_COMPANION] = 'companion';
  if (env.STRIPE_PRICE_AGENT_PRO) prices[env.STRIPE_PRICE_AGENT_PRO] = 'agent_pro';
  const entitlements: Record<string, 'companion' | 'agent_pro'> = {};
  if (env.REVENUECAT_ENTITLEMENT_COMPANION) {
    entitlements[env.REVENUECAT_ENTITLEMENT_COMPANION] = 'companion';
  }
  if (env.REVENUECAT_ENTITLEMENT_AGENT_PRO) {
    entitlements[env.REVENUECAT_ENTITLEMENT_AGENT_PRO] = 'agent_pro';
  }
  return {
    appUrl,
    stripe:
      env.STRIPE_SECRET_KEY && env.STRIPE_WEBHOOK_SECRET && Object.keys(prices).length > 0
        ? {
            api: createStripeApi(env.STRIPE_SECRET_KEY),
            webhookSecret: env.STRIPE_WEBHOOK_SECRET,
            prices,
          }
        : null,
    revenueCat:
      env.REVENUECAT_WEBHOOK_AUTH && Object.keys(entitlements).length > 0
        ? { webhookAuth: env.REVENUECAT_WEBHOOK_AUTH, entitlements }
        : null,
  };
}
const billing = billingConfig();

const environment = DeploymentEnvironmentSchema.catch('development').parse(
  process.env.DEPLOYMENT_ENV,
);

export const handlerDeps: PetHandlerDeps &
  DeviceHandlerDeps &
  AiHandlerDeps &
  RunnerHandlerDeps &
  SkillHandlerDeps &
  ProgressHandlerDeps &
  BillingHandlerDeps &
  SocialHandlerDeps &
  BodyHandlerDeps &
  PcHandlerDeps &
  SignInCodeDeps &
  ChatReplyHandlerDeps = {
  replies() {
    const db = createSupabaseAdminClient();
    return db ? createReplyDb(db) : null;
  },
  async auth(request) {
    const auth = await getRequestAuth(request);
    if (auth.status !== 'ok') return auth;
    const { client, user } = auth;
    const readDevices = async () => {
      const [devices, capabilities, permissions] = await Promise.all([
        readAll(
          (from, to) =>
            client
              .from('devices')
              .select(
                'id, user_id, platform, name, client_version, protocol_version, status, priority, foreground, last_seen_at, last_activity_at, created_at',
              )
              .order('created_at')
              .order('id')
              .range(from, to),
          'devices',
        ),
        readAll(
          (from, to) =>
            client
              .from('device_capabilities')
              .select('device_id, capability')
              .order('device_id')
              .order('capability')
              .range(from, to),
          'device capabilities',
        ),
        readAll(
          (from, to) =>
            client
              .from('device_permissions')
              .select('device_id, permission, granted')
              .order('device_id')
              .order('permission')
              .range(from, to),
          'device permissions',
        ),
      ]);
      return { devices: devices as DeviceRow[], capabilities, permissions };
    };
    return {
      status: 'ok',
      user: {
        id: user.id,
        email: user.email ?? null,
        createdAt: user.created_at ?? null,
        sessionId: auth.sessionId,
      },
      db: {
        async getProfile() {
          const { data, error } = await client
            .from('profiles')
            .select('*')
            .eq('id', user.id)
            .maybeSingle();
          if (error) throw new Error(`profile read failed: ${error.code}`);
          return data;
        },
        async listPrivacyPreferences() {
          const { data, error } = await client
            .from('privacy_preferences')
            .select('purpose, granted, version, updated_at');
          if (error) throw new Error(`privacy preferences read failed: ${error.code}`);
          return data;
        },
        async listAuditLogs() {
          // Page through all rows: the API caps responses at max_rows (1000).
          const pageSize = 1000;
          const rows = [];
          for (let from = 0; ; from += pageSize) {
            const { data, error } = await client
              .from('audit_logs')
              .select('id, action, target_type, target_id, metadata, created_at')
              .order('created_at', { ascending: false })
              .order('id', { ascending: true })
              .range(from, from + pageSize - 1);
            if (error) throw new Error(`audit log export failed: ${error.code}`);
            rows.push(...data);
            if (data.length < pageSize) break;
          }
          return rows.map((r) => ({
            ...r,
            metadata: (r.metadata ?? {}) as Record<string, unknown>,
          }));
        },
        getPet() {
          return readPetSnapshot(client, user.id);
        },
        async listPetsForExport() {
          const pets = await readAll(
            (from, to) => client.from('pets').select('*').order('id').range(from, to),
            'pets',
          );
          const states = await readAll(
            (from, to) =>
              client.from('pet_states').select('pet_id, state').order('pet_id').range(from, to),
            'pet states',
          );
          const byPet = new Map(states.map((s) => [s.pet_id, s.state]));
          return pets.map((p) => ({ ...p, state: byPet.get(p.id) ?? null }));
        },
        listPetActivities() {
          return readAll(
            (from, to) =>
              client
                .from('pet_activities')
                .select('pet_id, kind, source, started_at, ended_at')
                .order('started_at', { ascending: false })
                .order('id')
                .range(from, to),
            'pet activities',
          );
        },
        listPetExperience() {
          return readAll(
            (from, to) =>
              client
                .from('pet_experience')
                .select('pet_id, amount, reason, created_at')
                .order('created_at', { ascending: false })
                .order('id')
                .range(from, to),
            'pet experience',
          );
        },
        async listEvents() {
          const rows = await readAll(
            (from, to) =>
              client
                .from('events')
                .select('id, type, occurred_at, pet_id, source, payload')
                .order('occurred_at', { ascending: false })
                .order('id')
                .range(from, to),
            'events',
          );
          return rows.map((r) => ({ ...r, payload: (r.payload ?? {}) as Record<string, unknown> }));
        },
        async getPresenceSnapshot() {
          const [{ devices, capabilities, permissions }, petRes] = await Promise.all([
            readDevices(),
            client
              .from('pets')
              .select('id')
              .eq('user_id', user.id)
              .order('created_at')
              .limit(1)
              .maybeSingle(),
          ]);
          if (petRes.error) throw new Error(`pet read failed: ${petRes.error.code}`);
          const petId = petRes.data?.id ?? null;
          let presence: PresenceRow | null = null;
          if (petId) {
            const { data, error } = await client
              .from('presence_sessions')
              .select(
                'pet_id, primary_device_id, manual_device_id, reason, since, version, last_transition',
              )
              .eq('pet_id', petId)
              .maybeSingle();
            if (error) throw new Error(`presence read failed: ${error.code}`);
            presence = data;
          }
          return { devices, capabilities, permissions, petId, presence };
        },
        async listDevicesForExport() {
          const { devices, capabilities, permissions } = await readDevices();
          return devices.map((d) => ({
            ...d,
            capabilities: capabilities.filter((c) => c.device_id === d.id).map((c) => c.capability),
            permissions: Object.fromEntries(
              permissions.filter((p) => p.device_id === d.id).map((p) => [p.permission, p.granted]),
            ),
          }));
        },
        ai: createAiReadDb(client, user.id),
        skills: createSkillReadDb(client),
        progress: createProgressReadDb(client),
        billing: createBillingReadDb(client),
        social: createSocialReadDb(client),
        pc: createPcReadDb(client),
        async listRuntimes() {
          const rows = await readAll(
            (from, to) =>
              client
                .from('runtimes')
                .select(
                  'id, name, runtime_mode, public_key, status, client_version, providers, last_seen_at, created_at',
                )
                .order('created_at')
                .order('id')
                .range(from, to),
            'runtimes',
          );
          return rows as RuntimeRow[];
        },
        listPresenceForExport() {
          return readAll(
            (from, to) =>
              client
                .from('presence_sessions')
                .select('pet_id, primary_device_id, manual_device_id, reason, since, version')
                .order('pet_id')
                .range(from, to),
            'presence',
          );
        },
      },
    };
  },
  admin: adminDb,
  devices: devicesDb,
  ai: aiDb,
  kek: currentKek,
  environment,
  clock: systemClock,
  allow,
  allowSignInCode,
  isWebSession: (request, sessionId) =>
    hasWebSessionProof(request, sessionId, process.env.SUPABASE_SERVICE_ROLE_KEY),
  async canCreateSignInCode(userId, sessionId) {
    const db = createSupabaseAdminClient();
    if (!db) return null;
    const { data, error } = await db.rpc('app_can_create_sign_in_code', {
      p_user_id: userId,
      p_auth_session_id: sessionId,
    });
    if (error) {
      console.error('app_can_create_sign_in_code failed', error.code);
      return null;
    }
    return data;
  },
  async issueSignInCode(email) {
    const db = createSupabaseAdminClient();
    if (!db) return null;
    const { data, error } = await db.auth.admin.generateLink({ type: 'magiclink', email });
    if (error) {
      console.error('generateLink failed', error.status);
      return null;
    }
    return { userId: data.user.id, code: data.properties.email_otp };
  },
  sha256: async (input) => createHash('sha256').update(input).digest('hex'),
  randomUuid: () => randomUUID(),
  runner: runnerDb,
  runnerSigningKey,
  skillAdmin: skillAdminDb,
  progressAdmin: progressAdminDb,
  billingAdmin: billingAdminDb,
  billing,
  socialAdmin: socialAdminDb,
  bodies: bodyAdminDb,
  pc: pcAdminDb,
  beforeAccountDeletion: (userId) =>
    cancelBillingForDeletion({ ...handlerDeps, billing, billingAdmin: billingAdminDb }, userId),
  integrationConfig,
  randomBytes: (n) => new Uint8Array(randomBytes(n)),
};
