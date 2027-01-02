import { PC_TEXT_MAX, PcPastSchema, UuidSchema } from '@pet-agent/protocol';
import { z } from 'zod';

/**
 * PC tasks typed into the shared input (ADR 0036). The pet window decides where
 * a text goes, but only the panel may act on the PC, so it runs the task and
 * tells the pet window what the bubble should say.
 */
export const PC_RUN_EVENT = 'pet-agent://pc-run';
export const PC_RUN_STATE_EVENT = 'pet-agent://pc-run-state';

export const PcRunRequestSchema = z.object({
  id: UuidSchema,
  text: z.string().trim().min(1).max(PC_TEXT_MAX),
  /** The text is already a message in the chat. */
  fromChat: z.boolean(),
  /** Where it was given (ADR 0038); none without a chat. */
  conversationId: UuidSchema.optional(),
});
export type PcRunRequest = z.infer<typeof PcRunRequestSchema>;

export const PcRunStateSchema = z.object({
  id: UuidSchema,
  busy: z.boolean(),
  /** What happens or how it ended, ready to show. */
  line: z.string(),
  /** It ended with a question to the user (ADR 0041). */
  asks: z.boolean(),
  /** Once it has ended: what the pet's next replies are told about it (ADR 0037). */
  past: PcPastSchema.nullable(),
});
export type PcRunState = z.infer<typeof PcRunStateSchema>;
