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

export interface ExportInput {
  user: { id: string; email: string | null; createdAt: string | null };
  profile: ProfileRow | null;
  privacyPreferences: PrivacyPreferenceRow[];
  auditLogs: AuditLogRow[];
  exportedAt: Date;
}

const toLocale = (v: string): Locale => (v === 'de' ? 'de' : 'en');

/** Maps raw rows to the versioned export format (docs/PRIVACY.md). Pure. */
export function buildDataExport(input: ExportInput): DataExport {
  const p = input.profile;
  return {
    format: 'pet-agent.export',
    formatVersion: 1,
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
  };
}
