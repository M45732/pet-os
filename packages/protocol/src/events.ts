import { z } from 'zod';
import { IsoDateTimeSchema, SensitivitySchema, UuidSchema } from './common';

/** Dotted lowercase event type, e.g. `pet.fed` or `agent.task.created`. */
export const EventTypeSchema = z
  .string()
  .regex(/^[a-z]+(\.[a-z_]+)+$/, 'event type must be dotted lowercase');

export const EventSourceSchema = z.enum(['server', 'worker', 'runner', 'client']);

/** Event envelope, see docs/EVENT_SYSTEM.md. */
export const EventEnvelopeSchema = z.object({
  eventId: UuidSchema,
  type: EventTypeSchema,
  schemaVersion: z.int().min(1),
  occurredAt: IsoDateTimeSchema,
  userId: UuidSchema,
  petId: UuidSchema.nullable(),
  deviceId: UuidSchema.nullable(),
  runtimeId: UuidSchema.nullable(),
  source: EventSourceSchema,
  payload: z.record(z.string(), z.unknown()),
  correlationId: UuidSchema,
  idempotencyKey: z.string().max(200).nullable(),
  sensitivity: SensitivitySchema,
});
export type EventEnvelope = z.infer<typeof EventEnvelopeSchema>;
