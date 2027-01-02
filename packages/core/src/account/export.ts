import type {
  DataExport,
  ExportAi,
  ExportBilling,
  ExportSocial,
  ExportPc,
  ExportProgress,
  ExportSkills,
  Locale,
} from '@pet-agent/protocol';

/** Database row shapes needed for the export (snake_case as stored). */
export interface ProfileRow {
  id: string;
  display_name: string | null;
  locale: string;
  birth_year: number | null;
  created_at: string;
  updated_at: string;
}
export interface PrivacyPreferenceRow {
  purpose: string;
  granted: boolean;
  version: number;
  updated_at: string;
}
export interface AuditLogRow {
  id: string;
  action: string;
  target_type: string | null;
  target_id: string | null;
  metadata: Record<string, unknown> | null;
  created_at: string;
}

export interface ExportPetRow {
  id: string;
  species_id: string;
  name: string;
  stage: string;
  form?: string | null;
  appearance?: unknown;
  level: number;
  xp: number;
  created_at: string;
  hatched_at: string | null;
  state_version: number;
  state: unknown;
}
export interface ExportPetActivityRow {
  pet_id: string;
  kind: string;
  source: string;
  started_at: string;
  ended_at: string | null;
}
export interface ExportPetExperienceRow {
  pet_id: string;
  amount: number;
  reason: string;
  created_at: string;
}
export interface ExportEventRow {
  id: string;
  type: string;
  occurred_at: string;
  pet_id: string | null;
  source: string;
  payload: Record<string, unknown> | null;
}

export interface ExportDeviceRow {
  id: string;
  platform: string;
  name: string;
  client_version: string;
  protocol_version: number;
  status: string;
  priority: number;
  last_seen_at: string | null;
  last_activity_at: string | null;
  created_at: string;
  capabilities: string[];
  permissions: Record<string, boolean>;
}
export interface ExportPresenceRow {
  pet_id: string;
  primary_device_id: string | null;
  manual_device_id: string | null;
  reason: string;
  since: string | null;
  version: number;
}

/** Raw phase 5 rows as read under RLS; mapped generically to camelCase. */
export interface ExportAiRows {
  settings: Record<string, unknown> | null;
  conversations: Record<string, unknown>[];
  chatMessages: Record<string, unknown>[];
  memories: Record<string, unknown>[];
  memoryHistory: Record<string, unknown>[];
  personalities: Record<string, unknown>[];
  personalityChanges: Record<string, unknown>[];
  tasks: Record<string, unknown>[];
  runs: Record<string, unknown>[];
  approvals: Record<string, unknown>[];
  providerConnections: Record<string, unknown>[];
  /** Paired Personal Runners (phase 5b); public keys only. */
  runtimes?: Record<string, unknown>[];
}

/** Columns that never leave the server, even in the user's own export. */
const NEVER_EXPORTED = new Set([
  'user_id',
  'lease_owner',
  'lease_expires_at',
  'ciphertext',
  'wrapped_key',
  'nonce',
  'runner_nonce',
  'runner_request',
  'last_seq',
  'code_verifier',
  'state_hash',
]);

const camel = (k: string) => k.replace(/_([a-z])/g, (_m, c: string) => c.toUpperCase());

export function camelRecord(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) if (!NEVER_EXPORTED.has(k)) out[camel(k)] = v;
  return out;
}

export function buildAiExport(rows: ExportAiRows | undefined): ExportAi {
  const list = (r: Record<string, unknown>[] | undefined) => (r ?? []).map(camelRecord);
  return {
    settings: rows?.settings ? camelRecord(rows.settings) : null,
    conversations: list(rows?.conversations),
    chatMessages: list(rows?.chatMessages),
    memories: list(rows?.memories),
    memoryHistory: list(rows?.memoryHistory),
    personalities: list(rows?.personalities),
    personalityChanges: list(rows?.personalityChanges),
    tasks: list(rows?.tasks),
    runs: list(rows?.runs),
    approvals: list(rows?.approvals),
    providerConnections: list(rows?.providerConnections),
    runtimes: list(rows?.runtimes),
  };
}

/** Raw phase 7 rows as read under RLS (integrations without tokens). */
export interface ExportSkillsRows {
  installedSkills: Record<string, unknown>[];
  reminders: Record<string, unknown>[];
  schedules: Record<string, unknown>[];
  integrations: Record<string, unknown>[];
}

export function buildSkillsExport(rows: ExportSkillsRows | undefined): ExportSkills {
  const list = (r: Record<string, unknown>[] | undefined) => (r ?? []).map(camelRecord);
  return {
    installedSkills: list(rows?.installedSkills),
    reminders: list(rows?.reminders),
    schedules: list(rows?.schedules),
    integrations: list(rows?.integrations),
  };
}

export interface ExportProgressRows {
  inventory: Record<string, unknown>[];
  adventures: Record<string, unknown>[];
  achievements: Record<string, unknown>[];
}

export function buildProgressExport(rows: ExportProgressRows | undefined): ExportProgress {
  const list = (r: Record<string, unknown>[] | undefined) => (r ?? []).map(camelRecord);
  return {
    inventory: list(rows?.inventory),
    adventures: list(rows?.adventures),
    achievements: list(rows?.achievements),
  };
}

export interface ExportBillingRows {
  entitlements: Record<string, unknown>[];
  customers: Record<string, unknown>[];
}

export function buildBillingExport(rows: ExportBillingRows | undefined): ExportBilling {
  const list = (r: Record<string, unknown>[] | undefined) => (r ?? []).map(camelRecord);
  return { entitlements: list(rows?.entitlements), customers: list(rows?.customers) };
}

export interface ExportSocialRows {
  profile: Record<string, unknown>[];
  restrictions: Record<string, unknown>[];
  friendships: Record<string, unknown>[];
  blocks: Record<string, unknown>[];
  visits: Record<string, unknown>[];
  reports: Record<string, unknown>[];
  /** Friend-request attempts of the last 2 days (daily cap against code guessing). */
  requestAttempts?: Record<string, unknown>[];
}

export function buildSocialExport(rows: ExportSocialRows | undefined): ExportSocial {
  const list = (r: Record<string, unknown>[] | undefined) => (r ?? []).map(camelRecord);
  return {
    profile: list(rows?.profile),
    restrictions: list(rows?.restrictions),
    friendships: list(rows?.friendships),
    blocks: list(rows?.blocks),
    visits: list(rows?.visits),
    reports: list(rows?.reports),
    requestAttempts: list(rows?.requestAttempts),
  };
}

export function buildPcExport(rows: Record<string, unknown>[] | undefined): ExportPc {
  return { commands: (rows ?? []).map(camelRecord) };
}

export interface ExportInput {
  user: { id: string; email: string | null; createdAt: string | null };
  profile: ProfileRow | null;
  privacyPreferences: PrivacyPreferenceRow[];
  auditLogs: AuditLogRow[];
  pets?: ExportPetRow[];
  petActivities?: ExportPetActivityRow[];
  petExperience?: ExportPetExperienceRow[];
  events?: ExportEventRow[];
  devices?: ExportDeviceRow[];
  presence?: ExportPresenceRow[];
  ai?: ExportAiRows;
  skills?: ExportSkillsRows;
  progress?: ExportProgressRows;
  billing?: ExportBillingRows;
  social?: ExportSocialRows;
  pcCommands?: Record<string, unknown>[];
  exportedAt: Date;
}

const isoOrNull = (v: string | null) => (v ? new Date(v).toISOString() : null);
const iso = (v: string) => new Date(v).toISOString();

const toLocale = (v: string): Locale => (v === 'de' ? 'de' : 'en');

/** Maps raw rows to the versioned export format (docs/PRIVACY.md). Pure. */
export function buildDataExport(input: ExportInput): DataExport {
  const p = input.profile;
  return {
    format: 'pet-agent.export',
    formatVersion: 11,
    exportedAt: input.exportedAt.toISOString(),
    user: input.user,
    profile: p
      ? {
          id: p.id,
          displayName: p.display_name,
          locale: toLocale(p.locale),
          birthYear: p.birth_year,
          createdAt: p.created_at,
          updatedAt: p.updated_at,
        }
      : null,
    privacyPreferences: input.privacyPreferences.map((r) => ({
      purpose: r.purpose,
      granted: r.granted,
      version: r.version,
      updatedAt: r.updated_at,
    })),
    auditLogs: input.auditLogs.map((r) => ({
      id: r.id,
      action: r.action,
      targetType: r.target_type,
      targetId: r.target_id,
      metadata: r.metadata ?? {},
      createdAt: r.created_at,
    })),
    pets: (input.pets ?? []).map((p) => ({
      id: p.id,
      speciesId: p.species_id,
      name: p.name,
      stage: p.stage,
      form: p.form ?? null,
      appearance: p.appearance ?? {},
      level: p.level,
      xp: p.xp,
      createdAt: iso(p.created_at),
      hatchedAt: isoOrNull(p.hatched_at),
      stateVersion: Number(p.state_version),
      state: p.state,
    })),
    petActivities: (input.petActivities ?? []).map((a) => ({
      petId: a.pet_id,
      kind: a.kind,
      source: a.source,
      startedAt: iso(a.started_at),
      endedAt: isoOrNull(a.ended_at),
    })),
    petExperience: (input.petExperience ?? []).map((x) => ({
      petId: x.pet_id,
      amount: x.amount,
      reason: x.reason,
      createdAt: iso(x.created_at),
    })),
    events: (input.events ?? []).map((e) => ({
      id: e.id,
      type: e.type,
      occurredAt: iso(e.occurred_at),
      petId: e.pet_id,
      source: e.source,
      payload: e.payload ?? {},
    })),
    devices: (input.devices ?? []).map((d) => ({
      id: d.id,
      platform: d.platform,
      name: d.name,
      clientVersion: d.client_version,
      protocolVersion: d.protocol_version,
      status: d.status,
      priority: d.priority,
      capabilities: [...d.capabilities].sort(),
      permissions: { ...d.permissions },
      lastSeenAt: isoOrNull(d.last_seen_at),
      lastActivityAt: isoOrNull(d.last_activity_at),
      createdAt: iso(d.created_at),
    })),
    presence: (input.presence ?? []).map((p) => ({
      petId: p.pet_id,
      primaryDeviceId: p.primary_device_id,
      manualDeviceId: p.manual_device_id,
      reason: p.reason,
      since: isoOrNull(p.since),
      version: Number(p.version),
    })),
    ai: buildAiExport(input.ai),
    skills: buildSkillsExport(input.skills),
    progress: buildProgressExport(input.progress),
    billing: buildBillingExport(input.billing),
    social: buildSocialExport(input.social),
    pc: buildPcExport(input.pcCommands),
  };
}
