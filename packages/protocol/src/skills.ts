import { z } from 'zod';
import { IsoDateTimeSchema, UuidSchema } from './common';

/**
 * Skill engine, tools, reminders, schedules and integrations (phase 7,
 * docs/SKILL_SYSTEM.md, ADR 0019, ADR 0020). Skills are the pet's abilities;
 * a skill declares tools, permissions and confirmation rules. Whether a tool
 * call may run is decided on the server, outside the model.
 */

// ---------------------------------------------------------------- skills

/** Own skills in the MVP (plan 12). Third-party skills are not supported yet. */
export const SKILL_IDS = [
  'memory_keeper',
  'timekeeper',
  'reminder',
  'calendar_reader',
  'mail_guardian',
] as const;
export const SkillIdSchema = z.enum(SKILL_IDS);
export type SkillId = z.infer<typeof SkillIdSchema>;

/** Permissions a skill can ask for; the user grants each one separately. */
export const SKILL_PERMISSIONS = [
  'memories.read',
  'reminders.write',
  'calendar.read',
  'mail.read_metadata',
] as const;
export const SkillPermissionSchema = z.enum(SKILL_PERMISSIONS);
export type SkillPermission = z.infer<typeof SkillPermissionSchema>;

/**
 * Tool risk (plan 24.2): `read` returns data, `internal_write` changes data in
 * pet-agent only (e.g. a reminder), `external_write` changes something outside
 * (send, modify, buy, control). External writes always need a confirmation.
 */
export const ToolRiskSchema = z.enum(['read', 'internal_write', 'external_write']);
export type ToolRisk = z.infer<typeof ToolRiskSchema>;

/** `never`: runs when allowed; `autonomous`: needs approval when no user asked; `always`. */
export const ConfirmationRuleSchema = z.enum(['never', 'autonomous', 'always']);
export type ConfirmationRule = z.infer<typeof ConfirmationRuleSchema>;

export const ToolNameSchema = z.string().regex(/^[a-z_]+\.[a-z_]+$/, 'skill.tool');

/** JSON Schema subset the providers accept for tool parameters. */
export const ToolParametersSchema = z.object({
  type: z.literal('object'),
  properties: z.record(z.string(), z.unknown()),
  required: z.array(z.string()).optional(),
  additionalProperties: z.literal(false),
});

export const ToolDefinitionSchema = z.object({
  name: ToolNameSchema,
  /** Description for the model (English, short). */
  description: z.string().min(1).max(300),
  parameters: ToolParametersSchema,
  risk: ToolRiskSchema,
  confirmation: ConfirmationRuleSchema,
  /** Permission the tool needs, or null for none. */
  permission: SkillPermissionSchema.nullable(),
  /** Integration that must be connected, or null. */
  integration: z.lazy(() => IntegrationProviderSchema).nullable(),
});
export type ToolDefinition = z.infer<typeof ToolDefinitionSchema>;

export const SkillManifestSchema = z.object({
  id: SkillIdSchema,
  version: z.string().regex(/^\d+\.\d+\.\d+$/),
  /** i18n keys (`skills.<id>.name` / `.description`). */
  nameKey: z.string(),
  descriptionKey: z.string(),
  permissions: z.array(SkillPermissionSchema),
  tools: z.array(ToolDefinitionSchema),
  /** Events the skill reacts to (plan 10 triggers). */
  events: z.array(z.string().regex(/^[a-z]+\.[a-z_.]+$/)),
  platforms: z.array(z.enum(['server', 'runner'])),
  /** Plan 12: security level; `low` = no external data. */
  securityLevel: z.enum(['low', 'medium', 'high']),
  /** Rough model cost per use: tools add one extra model step. */
  costProfile: z.enum(['none', 'low', 'medium']),
  /** Installed for new users by default (still needs granted permissions). */
  defaultInstalled: z.boolean(),
  /** Reserved for a later marketplace: own skills are signed by us implicitly. */
  publisher: z.literal('pet-agent'),
});
export type SkillManifest = z.infer<typeof SkillManifestSchema>;

export const InstalledSkillViewSchema = z.object({
  skillId: SkillIdSchema,
  version: z.string(),
  installed: z.boolean(),
  enabled: z.boolean(),
  permissions: z.partialRecord(SkillPermissionSchema, z.boolean()),
  /** null = installed by default, never changed by the user. */
  installedAt: IsoDateTimeSchema.nullable(),
});
export type InstalledSkillView = z.infer<typeof InstalledSkillViewSchema>;

export const SkillsResponseSchema = z.object({ skills: z.array(InstalledSkillViewSchema) });
export type SkillsResponse = z.infer<typeof SkillsResponseSchema>;

/** Command `skill.update`: install, enable/disable, grant/revoke permissions. */
export const UpdateSkillCommandSchema = z
  .object({
    installed: z.boolean().optional(),
    enabled: z.boolean().optional(),
    permissions: z.partialRecord(SkillPermissionSchema, z.boolean()).optional(),
  })
  .refine((c) => Object.values(c).some((v) => v !== undefined), 'nothing to update');
export type UpdateSkillCommand = z.infer<typeof UpdateSkillCommandSchema>;

// ---------------------------------------------------------------- reminders

export const RecurrenceSchema = z.enum(['none', 'daily', 'weekly']);
export type Recurrence = z.infer<typeof RecurrenceSchema>;

export const ReminderTextSchema = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .refine((s) => ![...s].some((c) => c.charCodeAt(0) < 32), 'no control characters');

export const ReminderStateSchema = z.enum(['scheduled', 'delivered', 'cancelled']);

export const ReminderViewSchema = z.object({
  id: UuidSchema,
  text: z.string(),
  dueAt: IsoDateTimeSchema,
  recurrence: RecurrenceSchema,
  timezone: z.string(),
  state: ReminderStateSchema,
  source: z.enum(['user', 'agent']),
  createdAt: IsoDateTimeSchema,
  deliveredAt: IsoDateTimeSchema.nullable(),
});
export type ReminderView = z.infer<typeof ReminderViewSchema>;

/** Command `reminder.create` (user, or the Reminder skill on the user's behalf). */
export const CreateReminderCommandSchema = z.object({
  text: ReminderTextSchema,
  dueAt: IsoDateTimeSchema,
  recurrence: RecurrenceSchema.default('none'),
  timezone: z.string().min(1).max(64),
});
export type CreateReminderCommand = z.infer<typeof CreateReminderCommandSchema>;

export const RemindersResponseSchema = z.object({ reminders: z.array(ReminderViewSchema) });

/** At most this many scheduled reminders per user. */
export const MAX_REMINDERS = 50;

// ---------------------------------------------------------------- scheduled tasks

export const SCHEDULE_KINDS = ['daily_briefing'] as const;
export const ScheduleKindSchema = z.enum(SCHEDULE_KINDS);
export type ScheduleKind = z.infer<typeof ScheduleKindSchema>;

export const LocalTimeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'HH:MM');

export const ScheduleViewSchema = z.object({
  id: UuidSchema,
  kind: ScheduleKindSchema,
  localTime: LocalTimeSchema,
  timezone: z.string(),
  /** ISO weekdays 1 (Mon) … 7 (Sun). */
  weekdays: z.array(z.int().min(1).max(7)),
  enabled: z.boolean(),
  nextRunAt: IsoDateTimeSchema.nullable(),
  lastRunAt: IsoDateTimeSchema.nullable(),
});
export type ScheduleView = z.infer<typeof ScheduleViewSchema>;

/** Command `schedule.upsert` (one schedule per kind). */
export const UpsertScheduleCommandSchema = z.object({
  kind: ScheduleKindSchema,
  localTime: LocalTimeSchema,
  timezone: z.string().min(1).max(64),
  weekdays: z
    .array(z.int().min(1).max(7))
    .min(1)
    .max(7)
    .refine((d) => new Set(d).size === d.length, 'duplicate weekday'),
  enabled: z.boolean(),
});
export type UpsertScheduleCommand = z.infer<typeof UpsertScheduleCommandSchema>;

export const SchedulesResponseSchema = z.object({ schedules: z.array(ScheduleViewSchema) });

// ---------------------------------------------------------------- integrations

/**
 * At most two external integrations in the MVP extension (plan 23): a
 * calendar and e-mail, read-only, minimal scopes (ADR 0020).
 */
export const INTEGRATION_PROVIDERS = ['google_calendar', 'microsoft_mail'] as const;
export const IntegrationProviderSchema = z.enum(INTEGRATION_PROVIDERS);
export type IntegrationProvider = z.infer<typeof IntegrationProviderSchema>;

export const IntegrationStatusSchema = z.enum(['active', 'error', 'revoked']);

export const IntegrationViewSchema = z.object({
  id: UuidSchema,
  provider: IntegrationProviderSchema,
  status: IntegrationStatusSchema,
  scopes: z.array(z.string()),
  /** e.g. "a…@example.com"; never the full address. */
  accountHint: z.string().nullable(),
  createdAt: IsoDateTimeSchema,
  lastUsedAt: IsoDateTimeSchema.nullable(),
  error: z.string().nullable(),
});
export type IntegrationView = z.infer<typeof IntegrationViewSchema>;

export const IntegrationsResponseSchema = z.object({
  integrations: z.array(IntegrationViewSchema),
  /** Providers configured on this deployment (OAuth client present). */
  available: z.array(IntegrationProviderSchema),
});
export type IntegrationsResponse = z.infer<typeof IntegrationsResponseSchema>;

/** Normalised calendar event (what the Calendar Reader shows the model). */
export const CalendarEventSchema = z.object({
  title: z.string(),
  start: z.string(),
  end: z.string(),
  allDay: z.boolean(),
  location: z.string().nullable(),
});
export type CalendarEvent = z.infer<typeof CalendarEventSchema>;

/** Normalised mail metadata (no body, no preview). */
export const MailSummarySchema = z.object({
  subject: z.string(),
  fromName: z.string().nullable(),
  /** Sender domain only, never the full address. */
  fromDomain: z.string().nullable(),
  receivedAt: z.string(),
  unread: z.boolean(),
  important: z.boolean(),
});
export type MailSummary = z.infer<typeof MailSummarySchema>;

// ---------------------------------------------------------------- activity log

export const ActivityEntrySchema = z.object({
  id: UuidSchema,
  action: z.string(),
  targetType: z.string().nullable(),
  metadata: z.record(z.string(), z.unknown()),
  createdAt: IsoDateTimeSchema,
});
export type ActivityEntry = z.infer<typeof ActivityEntrySchema>;

export const ActivityResponseSchema = z.object({ entries: z.array(ActivityEntrySchema) });

// ---------------------------------------------------------------- tool arguments
// Validated on the server before any tool runs; the model's JSON is untrusted.

/** Local date-time without offset (`2026-12-21T08:30`) or ISO with offset. */
export const ToolDateTimeSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})?$/);

export const TOOL_ARGUMENT_SCHEMAS = {
  'memory_keeper.search': z.object({ query: z.string().trim().min(1).max(200) }).strict(),
  'timekeeper.now': z.object({}).strict(),
  'reminder.create': z
    .object({
      text: ReminderTextSchema,
      due_at: ToolDateTimeSchema,
      recurrence: RecurrenceSchema.default('none'),
    })
    .strict(),
  'reminder.list': z.object({}).strict(),
  'reminder.cancel': z.object({ reminder_id: UuidSchema }).strict(),
  'calendar_reader.list_events': z.object({ days: z.int().min(1).max(7).default(1) }).strict(),
  'mail_guardian.recent': z
    .object({
      limit: z.int().min(1).max(20).default(10),
      unread_only: z.boolean().default(true),
    })
    .strict(),
} as const;
export type ToolName = keyof typeof TOOL_ARGUMENT_SCHEMAS;
export const TOOL_NAMES = Object.keys(TOOL_ARGUMENT_SCHEMAS) as ToolName[];
