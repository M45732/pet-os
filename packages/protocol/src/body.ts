import { z } from 'zod';
import { IsoDateTimeSchema } from './common';
import {
  CapabilityListSchema,
  DEVICE_PROTOCOL_VERSION,
  DeviceSecretSchema,
  PresenceRoleSchema,
} from './device';
import { PetViewSchema } from './pet';

/**
 * Physical pet bodies and other headless devices (phase 10, ADR 0025). They
 * have no browser to sign in: the user creates a one-time pairing code in the
 * app, the device redeems it once and from then on authenticates with its
 * device token (`x-device-token: <deviceId>.<secret>`) only.
 */

/** 10 characters from the friend-code alphabet, shown as XXXXX-XXXXX. */
export const DevicePairingCodeSchema = z
  .string()
  .max(20)
  .transform((s) => s.toUpperCase().replace(/[\s-]/g, ''))
  .pipe(z.string().regex(/^[A-HJ-NP-Z2-9]{10}$/, 'invalid pairing code'));

export const DEVICE_PAIRING_TTL_MS = 10 * 60_000;

/** POST /api/v1/devices/pairing-codes (signed-in user) → the code to type into the body. */
export const DevicePairingCodeResponseSchema = z.object({
  code: z.string(),
  expiresAt: IsoDateTimeSchema,
});
export type DevicePairingCodeResponse = z.infer<typeof DevicePairingCodeResponseSchema>;

const BodyNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(50)
  .refine((s) => ![...s].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127), {
    message: 'no control characters',
  });

/** POST /api/v1/devices/pair (no session). The body keeps `secret`; the server stores its hash. */
export const PairBodyCommandSchema = z
  .object({
    code: DevicePairingCodeSchema,
    name: BodyNameSchema,
    clientVersion: z.string().regex(/^[0-9A-Za-z.+-]{1,40}$/),
    protocolVersions: z
      .object({ min: z.int().min(1), max: z.int().min(1) })
      .refine((v) => v.min <= v.max, 'min must not exceed max'),
    capabilities: CapabilityListSchema,
    secret: DeviceSecretSchema,
  })
  .strict();
export type PairBodyCommand = z.infer<typeof PairBodyCommandSchema>;

export const PairBodyResponseSchema = z.object({
  deviceId: z.uuid(),
  protocolVersion: z.int().min(1).max(DEVICE_PROTOCOL_VERSION),
});
export type PairBodyResponse = z.infer<typeof PairBodyResponseSchema>;

/**
 * GET /api/v1/devices/body/pet (device token). `pet` is null while the user
 * has no pet, the device is disabled or `render.pet` is not granted.
 */
export const BodyStateSchema = z.object({
  pet: PetViewSchema.nullable(),
  role: PresenceRoleSchema,
  /** The pet is out on an adventure: show the empty home. */
  away: z.boolean(),
  /** Poll again after this many milliseconds (or on the next heartbeat). */
  nextPollMs: z.int().min(1000),
});
export type BodyState = z.infer<typeof BodyStateSchema>;
