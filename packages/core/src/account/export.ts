import type { DataExport, Locale } from '@pet-agent/protocol';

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
    formatVersion: 3,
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
  };
}
