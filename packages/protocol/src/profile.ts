import { z } from 'zod';
import { IsoDateTimeSchema, LocaleSchema, UuidSchema } from './common';

/** Minimum age, default of open decision O-6 (docs/SAFETY_AND_WELLBEING.md). */
export const MINIMUM_AGE = 16;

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

/** GET /api/v1/me/export — every table listed in docs/PRIVACY.md. */
export const DataExportSchema = z.object({
  format: z.literal('pet-agent.export'),
  formatVersion: z.literal(1),
  exportedAt: IsoDateTimeSchema,
  user: z.object({
    id: UuidSchema,
    email: z.string().nullable(),
    createdAt: IsoDateTimeSchema.nullable(),
  }),
  profile: ProfileSchema.nullable(),
  privacyPreferences: z.array(PrivacyPreferenceSchema),
  auditLogs: z.array(AuditLogEntrySchema),
});
export type DataExport = z.infer<typeof DataExportSchema>;
