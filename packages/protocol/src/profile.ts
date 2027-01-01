import { z } from 'zod';
import { IsoDateTimeSchema, LocaleSchema, UuidSchema } from './common';

/** Minimum age, default of open decision O-6 (docs/SAFETY_AND_WELLBEING.md). */
export const MINIMUM_AGE = 16;

/** Lifetime of a sign-in code; equals `mailer_otp_exp` of the Supabase setup. */
export const SIGN_IN_CODE_TTL_MS = 10 * 60_000;

/** POST /api/v1/me/sign-in-code (web session only) → a one-time code for another app (ADR 0030). */
export const SignInCodeResponseSchema = z.object({
  email: z.string(),
  code: z.string().regex(/^\d{6}$/),
  expiresAt: IsoDateTimeSchema,
});
export type SignInCodeResponse = z.infer<typeof SignInCodeResponseSchema>;

export const DisplayNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(50)
  // eslint-disable-next-line no-control-regex -- the point is to reject control characters
  .refine((v) => !/[\u0000-\u001f\u007f]/.test(v), 'control characters are not allowed');

export const BirthYearSchema = z.int().min(1900).max(2100);

export const ProfileSchema = z.object({
  id: UuidSchema,
  displayName: z.string().nullable(),
  locale: LocaleSchema,
  birthYear: BirthYearSchema.nullable(),
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
});
export type Profile = z.infer<typeof ProfileSchema>;

/** Command `profile.update` (PATCH /api/v1/me/profile). At least one field. */
export const UpdateProfileCommandSchema = z
  .object({
    /** null clears the stored value. */
    displayName: DisplayNameSchema.nullable().optional(),
    locale: LocaleSchema.optional(),
    birthYear: BirthYearSchema.nullable().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'at least one field is required');
export type UpdateProfileCommand = z.infer<typeof UpdateProfileCommandSchema>;

export const MeResponseSchema = z.object({
  user: z.object({ id: UuidSchema, email: z.string().nullable() }),
  profile: ProfileSchema,
});
export type MeResponse = z.infer<typeof MeResponseSchema>;

/** Body of DELETE /api/v1/me: the user types a confirmation word. */
export const DeleteAccountCommandSchema = z.object({ confirm: z.literal('DELETE') }).strict();
export type DeleteAccountCommand = z.infer<typeof DeleteAccountCommandSchema>;

export const PrivacyPreferenceSchema = z.object({
  purpose: z.string(),
  granted: z.boolean(),
  version: z.int(),
  updatedAt: IsoDateTimeSchema,
});

export const AuditLogEntrySchema = z.object({
  id: UuidSchema,
  action: z.string(),
  targetType: z.string().nullable(),
  targetId: z.string().nullable(),
  metadata: z.record(z.string(), z.unknown()),
  createdAt: IsoDateTimeSchema,
});

export const ExportPetSchema = z.object({
  id: UuidSchema,
  speciesId: z.string(),
  name: z.string(),
  stage: z.string(),
  /** Adult form and worn items (phase 8). */
  form: z.string().nullable(),
  appearance: z.unknown(),
  level: z.int(),
  xp: z.int(),
  createdAt: IsoDateTimeSchema,
  hatchedAt: IsoDateTimeSchema.nullable(),
  stateVersion: z.int(),
  /** Life state snapshot as stored. */
  state: z.unknown(),
});

export const ExportPetActivitySchema = z.object({
  petId: UuidSchema,
  kind: z.string(),
  source: z.string(),
  startedAt: IsoDateTimeSchema,
  endedAt: IsoDateTimeSchema.nullable(),
});

export const ExportPetExperienceSchema = z.object({
  petId: UuidSchema,
  amount: z.int(),
  reason: z.string(),
  createdAt: IsoDateTimeSchema,
});

export const ExportEventSchema = z.object({
  id: UuidSchema,
  type: z.string(),
  occurredAt: IsoDateTimeSchema,
  petId: UuidSchema.nullable(),
  source: z.string(),
  payload: z.record(z.string(), z.unknown()),
});

export const ExportDeviceSchema = z.object({
  id: UuidSchema,
  platform: z.string(),
  name: z.string(),
  clientVersion: z.string(),
  protocolVersion: z.int(),
  status: z.string(),
  priority: z.int(),
  capabilities: z.array(z.string()),
  permissions: z.record(z.string(), z.boolean()),
  lastSeenAt: IsoDateTimeSchema.nullable(),
  lastActivityAt: IsoDateTimeSchema.nullable(),
  createdAt: IsoDateTimeSchema,
});

export const ExportPresenceSchema = z.object({
  petId: UuidSchema,
  primaryDeviceId: UuidSchema.nullable(),
  manualDeviceId: UuidSchema.nullable(),
  reason: z.string(),
  since: IsoDateTimeSchema.nullable(),
  version: z.int(),
});

/** GET /api/v1/me/export — every table listed in docs/PRIVACY.md. */
const ExportRecords = z.array(z.record(z.string(), z.unknown()));
export const ExportAiSchema = z.object({
  settings: z.record(z.string(), z.unknown()).nullable(),
  conversations: ExportRecords,
  chatMessages: ExportRecords,
  memories: ExportRecords,
  memoryHistory: ExportRecords,
  personalities: ExportRecords,
  personalityChanges: ExportRecords,
  tasks: ExportRecords,
  runs: ExportRecords,
  approvals: ExportRecords,
  providerConnections: ExportRecords,
  /** Paired Personal Runners (phase 5b): name, mode, public key, status; no pairing codes. */
  runtimes: ExportRecords,
});
export type ExportAi = z.infer<typeof ExportAiSchema>;

/** Phase 7: skills, reminders, schedules and integrations (never OAuth tokens or states). */
export const ExportSkillsSchema = z.object({
  installedSkills: ExportRecords,
  reminders: ExportRecords,
  schedules: ExportRecords,
  integrations: ExportRecords,
});
export type ExportSkills = z.infer<typeof ExportSkillsSchema>;

/** Phase 8: inventory, adventures and achievements. */
export const ExportProgressSchema = z.object({
  inventory: ExportRecords,
  adventures: ExportRecords,
  achievements: ExportRecords,
});
export type ExportProgress = z.infer<typeof ExportProgressSchema>;

/** Phase 9: plan entitlements and the Stripe customer link (no card data, never stored here). */
export const ExportBillingSchema = z.object({
  entitlements: ExportRecords,
  customers: ExportRecords,
});
export type ExportBilling = z.infer<typeof ExportBillingSchema>;

/** Phase 10: social profile, friendships, blocks, visits, own reports, moderation state. */
export const ExportSocialSchema = z.object({
  profile: ExportRecords,
  restrictions: ExportRecords,
  friendships: ExportRecords,
  blocks: ExportRecords,
  visits: ExportRecords,
  reports: ExportRecords,
  /** Friend-request attempts of the last 2 days (the daily cap). */
  requestAttempts: ExportRecords,
});
export type ExportSocial = z.infer<typeof ExportSocialSchema>;

/** Commands sent to a PC from the web (ADR 0031): last 30 days. */
export const ExportPcSchema = z.object({ commands: ExportRecords });
export type ExportPc = z.infer<typeof ExportPcSchema>;

export const DataExportSchema = z.object({
  format: z.literal('pet-agent.export'),
  /**
   * 2: adds pets, activities, experience and events (phase 2). 3: devices and presence (phase 4).
   * 4: AI companion data (phase 5). 5: Personal Runners in `ai.runtimes` (phase 5b).
   * 6: skills, reminders, schedules, integrations in `skills` (phase 7).
   * 7: pet form and appearance, inventory, adventures, achievements in `progress` (phase 8).
   * 8: plan entitlements and billing customer link in `billing` (phase 9).
   * 9: friends, visits, blocks, reports and moderation state in `social` (phase 10).
   * 10: commands sent to a PC from the web in `pc` (ADR 0031).
   * 11: conversations of the chat in `ai.conversations` (ADR 0038).
   */
  formatVersion: z.literal(11),
  exportedAt: IsoDateTimeSchema,
  user: z.object({
    id: UuidSchema,
    email: z.string().nullable(),
    createdAt: IsoDateTimeSchema.nullable(),
  }),
  profile: ProfileSchema.nullable(),
  privacyPreferences: z.array(PrivacyPreferenceSchema),
  auditLogs: z.array(AuditLogEntrySchema),
  pets: z.array(ExportPetSchema),
  petActivities: z.array(ExportPetActivitySchema),
  petExperience: z.array(ExportPetExperienceSchema),
  events: z.array(ExportEventSchema),
  /** Device secrets (hashes) and auth session ids are never exported. */
  devices: z.array(ExportDeviceSchema),
  presence: z.array(ExportPresenceSchema),
  /** Chat, memories, personality, AI settings, tasks, runs, approvals, provider connections (no keys). */
  ai: ExportAiSchema,
  skills: ExportSkillsSchema,
  progress: ExportProgressSchema,
  billing: ExportBillingSchema,
  social: ExportSocialSchema,
  pc: ExportPcSchema,
});
export type DataExport = z.infer<typeof DataExportSchema>;
