import { z } from 'zod';

export const UuidSchema = z.uuid();
export const IsoDateTimeSchema = z.iso.datetime({ offset: true });

export const LocaleSchema = z.enum(['de', 'en']);
export type Locale = z.infer<typeof LocaleSchema>;

/** Header name every non-idempotent command must carry (ADR 0010). */
export const IDEMPOTENCY_HEADER = 'idempotency-key';
export const IdempotencyKeySchema = z.uuid();

export const SensitivitySchema = z.enum(['low', 'medium', 'high']);
export type Sensitivity = z.infer<typeof SensitivitySchema>;
