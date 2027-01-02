import { z } from 'zod';
import { IsoDateTimeSchema, UuidSchema } from './common';

/**
 * PC control (ADR 0028, 0029) and its use from the web (ADR 0031). The actions
 * are a closed set: no shell, no free command lines (MASTER_PROMPT 13).
 */
export const PcActionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('open'), app: z.string() }),
  z.object({ type: z.literal('play') }),
  z.object({ type: z.literal('pause') }),
  z.object({ type: z.literal('click'), app: z.string(), label: z.string() }),
  z.object({
    type: z.literal('type'),
    app: z.string(),
    text: z.string(),
    field: z.string().nullish(),
  }),
  z.object({ type: z.literal('screenshot'), app: z.string() }),
]);
export type PcAction = z.infer<typeof PcActionSchema>;

/** Steps that only ChatGPT can name (ADR 0029). */
export const PcAiActionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('look'), app: z.string() }),
  z.object({ type: z.literal('draw'), what: z.string() }),
  /** A tool of an MCP server; only for tasks given at the PC (ADR 0035). */
  z.object({ type: z.literal('tool'), server: z.string(), tool: z.string() }),
]);
export type PcAiAction = z.infer<typeof PcAiActionSchema>;

export const PC_TEXT_MAX = 500;

/** The device permission behind control from the web (MASTER_PROMPT 13). */
export const PC_REMOTE_CAPABILITY = 'action.execute_approved_task' as const;

export const PC_OUTCOMES = ['opened', 'done', 'already', 'clicked', 'saved', 'drawn'] as const;
export const PC_FAILURES = [
  'unsupported',
  'winapp_missing',
  'invalid',
  'busy',
  'denied',
  'expired',
  'app_not_installed',
  'app_ambiguous',
  'app_not_open',
  'app_blocked',
  'not_found',
  'ambiguous',
  'no_field',
  'field_ambiguous',
  'password',
  'changed',
  'not_verified',
  'no_picture',
  'covered',
  'interrupted',
  'mcp_unavailable',
  'mcp_no_tool',
  'mcp_args',
  'mcp_failed',
  'failed',
] as const;
export type PcOutcome = (typeof PC_OUTCOMES)[number];
export type PcFailure = (typeof PC_FAILURES)[number];

/**
 * `failure` of a command that ended with a question to the user (ADR 0041): its
 * `message` is the question, its status `completed`. Same name in `remote.rs`.
 */
export const PC_NEEDS_INPUT = 'needs_input';

/** One step as the PC reports it. Pictures stay on the PC. */
export const PcRemoteStepSchema = z.object({
  action: z.union([PcActionSchema, PcAiActionSchema]),
  state: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('running') }),
    z.object({ kind: z.literal('done'), outcome: z.enum(PC_OUTCOMES) }),
    z.object({ kind: z.literal('failed'), failure: z.enum(PC_FAILURES) }),
  ]),
});
export type PcRemoteStep = z.infer<typeof PcRemoteStepSchema>;

export const PcCommandStatusSchema = z.enum([
  'pending',
  'running',
  'completed',
  'failed',
  'cancelled',
  'expired',
]);
export type PcCommandStatus = z.infer<typeof PcCommandStatusSchema>;

export const PcCommandViewSchema = z.object({
  id: UuidSchema,
  deviceId: UuidSchema,
  text: z.string(),
  status: PcCommandStatusSchema,
  /** The user pressed Stop; the PC has not confirmed it yet. */
  stopping: z.boolean(),
  steps: z.array(PcRemoteStepSchema),
  message: z.string().nullable(),
  /** Why the whole command failed: a failure name of the PC, ChatGPT or the server. */
  failure: z.string().nullable(),
  /** The PC waits for this answer. */
  question: z.object({ id: UuidSchema, text: z.string(), expiresAt: IsoDateTimeSchema }).nullable(),
  createdAt: IsoDateTimeSchema,
  finishedAt: IsoDateTimeSchema.nullable(),
  /** The conversation it was given in (ADR 0038); older servers omit it. */
  conversationId: UuidSchema.nullish(),
});
export type PcCommandView = z.infer<typeof PcCommandViewSchema>;

export const PcCommandsResponseSchema = z.object({
  commands: z.array(PcCommandViewSchema),
  /** The code of the asking browser, for the question at the PC. */
  browser: z.string().nullable(),
});
export const PcCommandResponseSchema = z.object({ command: PcCommandViewSchema });

/** Command `pc.command.create`. */
export const CreatePcCommandSchema = z.object({
  deviceId: UuidSchema,
  text: z.string().trim().min(1).max(PC_TEXT_MAX),
  /** Where it was given (ADR 0038); default: the active conversation. */
  conversationId: UuidSchema.optional(),
});
export type CreatePcCommand = z.infer<typeof CreatePcCommandSchema>;

/** Command `pc.command.answer`. */
export const AnswerPcCommandSchema = z.object({ questionId: UuidSchema, approve: z.boolean() });
export type AnswerPcCommand = z.infer<typeof AnswerPcCommandSchema>;

/** An earlier PC task as the models are told about it (ADR 0037). */
export const PcPastSchema = z.object({
  text: z.string().min(1).max(PC_TEXT_MAX),
  at: IsoDateTimeSchema,
  /** How it ended, in short. */
  result: z.string().max(600),
  /** The conversation it was given in (ADR 0038); older apps and commands have none. */
  conversationId: UuidSchema.nullish(),
});
export type PcPast = z.infer<typeof PcPastSchema>;
export const PC_PAST_MAX = 10;

/** What the PC gets when it claims a command. */
export const PcClaimResponseSchema = z.object({
  command: z
    .object({
      id: UuidSchema,
      /** The session of the browser that sent it; the PC must have allowed it once. */
      browser: UuidSchema,
      text: z.string(),
      /** null: only ChatGPT on the PC can read the sentence. */
      plan: z.array(PcActionSchema).nullable(),
      /** What was said and done before, as information for ChatGPT (ADR 0037). */
      context: z.string().nullable(),
    })
    .nullable(),
});

/** Progress of the PC. Sent again every few seconds, which also fetches answer and stop. */
export const PcReportSchema = z.object({
  status: z.enum(['running', 'completed', 'failed', 'cancelled']),
  steps: z.array(PcRemoteStepSchema).max(40),
  question: z.object({ id: UuidSchema, text: z.string().min(1).max(2000) }).nullable(),
  message: z.string().max(1000).nullable(),
  failure: z
    .string()
    .regex(/^[a-z_]{2,40}$/)
    .nullable(),
});
export type PcReport = z.infer<typeof PcReportSchema>;

export const PcReportResponseSchema = z.object({
  stop: z.boolean(),
  answer: z.boolean().nullable(),
});

/** Realtime hint on the pet topic (ADR 0004). */
export const PcCommandBroadcastSchema = z.object({
  type: z.literal('pc.command.changed'),
  commandId: UuidSchema,
  deviceId: UuidSchema,
  status: PcCommandStatusSchema,
});
