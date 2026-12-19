import { z } from 'zod';
import { AuthTypeSchema, ProviderIdSchema, RuntimeModeSchema } from './ai';
import { IsoDateTimeSchema, UuidSchema } from './common';

/**
 * Personal Runner protocol v1 (MASTER_PROMPT 11.6, ADR 0009, docs/PERSONAL_RUNTIME.md).
 *
 * Transport: outbound HTTPS only. Every runner request is signed with the runtime's
 * Ed25519 key (`runnerRequestSigningInput`); every task envelope is signed by the
 * server (`envelope.payload` is the exact signed string). No tools in v1.
 */

export const RUNNER_PROTOCOL_VERSION = 1;
export const MIN_RUNNER_PROTOCOL_VERSION = 1;

export const RUNNER_HEADERS = {
  runtimeId: 'x-runtime-id',
  seq: 'x-runtime-seq',
  signature: 'x-runtime-signature',
} as const;

export const RUNNER_TIMING = {
  heartbeatIntervalMs: 30_000,
  pollIntervalMs: 5_000,
  /** A task lease; the heartbeat renews leases of tasks the runner is working on. */
  leaseSeconds: 90,
  /** Request timestamps (`seq`, ms since epoch) must be this close to server time. */
  maxClockSkewMs: 5 * 60_000,
  pairingCodeTtlMs: 10 * 60_000,
} as const;

/** Crockford base32 without I, L, O, U: easy to read and type. */
export const PAIRING_CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const PAIRING_CODE_LENGTH = 8;

/** Accepts lower case, spaces and dashes; returns the canonical code or null. */
export function normalizePairingCode(input: string): string | null {
  const code = input.toUpperCase().replace(/[\s-]/g, '').replace(/[IL]/g, '1').replace(/O/g, '0');
  if (code.length !== PAIRING_CODE_LENGTH) return null;
  for (const ch of code) if (!PAIRING_CODE_ALPHABET.includes(ch)) return null;
  return code;
}

/** Ed25519 public key, raw 32 bytes in base64url. */
export const PublicKeySchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{43}$/, 'raw Ed25519 key, base64url');
export const SignatureSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{86}$/, 'Ed25519 signature, base64url');

export const RunnerRuntimeModeSchema = RuntimeModeSchema.extract([
  'personal_local',
  'personal_remote',
  'self_hosted',
]);
export type RunnerRuntimeMode = z.infer<typeof RunnerRuntimeModeSchema>;

export const RunnerPairRequestSchema = z.object({
  code: z.string().min(1).max(20),
  publicKey: PublicKeySchema,
  name: z.string().trim().min(1).max(50),
  runtimeMode: RunnerRuntimeModeSchema,
  clientVersion: z.string().max(40),
  protocolVersions: z.object({ min: z.int().min(1), max: z.int().min(1) }),
});
export type RunnerPairRequest = z.infer<typeof RunnerPairRequestSchema>;

export const RunnerPairResponseSchema = z.object({
  runtimeId: UuidSchema,
  protocolVersion: z.int().min(1),
  serverPublicKey: PublicKeySchema,
  heartbeatIntervalMs: z.int().min(1000),
  pollIntervalMs: z.int().min(1000),
});
export type RunnerPairResponse = z.infer<typeof RunnerPairResponseSchema>;

export const RunnerHeartbeatSchema = z.object({
  clientVersion: z.string().max(40),
  /** Providers configured locally (key or endpoint present); never the key itself. */
  providers: z.array(ProviderIdSchema).max(10),
  /** Tasks the runner is still working on: their leases are renewed. */
  activeTaskIds: z.array(UuidSchema).max(10),
  paused: z.boolean(),
});
export type RunnerHeartbeat = z.infer<typeof RunnerHeartbeatSchema>;

export const RunnerHeartbeatResponseSchema = z.object({
  status: z.enum(['active']),
  /** User or system kill switch for runners or the agent: accept no tasks. */
  killed: z.boolean(),
  renewedTaskIds: z.array(UuidSchema),
  heartbeatIntervalMs: z.int().min(1000),
});
export type RunnerHeartbeatResponse = z.infer<typeof RunnerHeartbeatResponseSchema>;

export const RunnerMessageSchema = z.object({
  role: z.enum(['system', 'user', 'assistant']),
  content: z.string().max(20_000),
});

/** What the server signs. The runner only executes what is in here. */
export const RunnerTaskPayloadSchema = z.object({
  protocolVersion: z.literal(1),
  taskId: UuidSchema,
  runtimeId: UuidSchema,
  userId: UuidSchema,
  type: z.enum(['chat.reply', 'proactive.checkin']),
  nonce: UuidSchema,
  issuedAt: IsoDateTimeSchema,
  expiresAt: IsoDateTimeSchema,
  /** v1 has no tools: the model may only answer with text. */
  allowedTools: z.array(z.string()).max(0),
  allowedProviders: z.array(ProviderIdSchema),
  budget: z.object({ maxOutputTokens: z.int().min(1).max(2048) }),
  messages: z.array(RunnerMessageSchema).min(1).max(40),
});
export type RunnerTaskPayload = z.infer<typeof RunnerTaskPayloadSchema>;

export const RunnerTaskEnvelopeSchema = z.object({
  /** JSON of `RunnerTaskPayload`, exactly as signed. */
  payload: z.string().max(200_000),
  signature: SignatureSchema,
});
export type RunnerTaskEnvelope = z.infer<typeof RunnerTaskEnvelopeSchema>;

export const RunnerClaimResponseSchema = z.object({
  killed: z.boolean(),
  task: RunnerTaskEnvelopeSchema.nullable(),
});
export type RunnerClaimResponse = z.infer<typeof RunnerClaimResponseSchema>;

export const RunnerTaskResultSchema = z.object({
  nonce: UuidSchema,
  text: z.string().max(8_000),
  provider: ProviderIdSchema,
  model: z.string().min(1).max(120),
  authType: AuthTypeSchema.extract(['user_api_key', 'local_inference']),
  inputTokens: z.int().min(0).max(10_000_000),
  outputTokens: z.int().min(0).max(10_000_000),
  durationMs: z.int().min(0).max(3_600_000),
});
export type RunnerTaskResult = z.infer<typeof RunnerTaskResultSchema>;

export const RunnerTaskFailureSchema = z.object({
  nonce: UuidSchema,
  error: z.string().min(1).max(300),
  retryable: z.boolean(),
  provider: ProviderIdSchema.nullable(),
});
export type RunnerTaskFailure = z.infer<typeof RunnerTaskFailureSchema>;

export const RunnerTaskAckSchema = z.object({ accepted: z.boolean() });

/** Signing input of a runner request. Body hash is SHA-256 hex of the raw body ('' for none). */
export function runnerRequestSigningInput(parts: {
  method: string;
  path: string;
  runtimeId: string;
  seq: number;
  bodySha256: string;
}): string {
  return [
    'pet-agent-runner-request-v1',
    parts.method.toUpperCase(),
    parts.path,
    parts.runtimeId,
    String(parts.seq),
    parts.bodySha256,
  ].join('\n');
}

/** Domain separation for envelope signatures. */
export function runnerEnvelopeSigningInput(payload: string): string {
  return `pet-agent-runner-task-v1\n${payload}`;
}

// ---------------------------------------------------------------------------
// User side: runtimes in the dashboard
// ---------------------------------------------------------------------------

export const RuntimeViewSchema = z.object({
  id: UuidSchema,
  name: z.string(),
  runtimeMode: RunnerRuntimeModeSchema,
  status: z.enum(['active', 'revoked']),
  clientVersion: z.string().nullable(),
  providers: z.array(ProviderIdSchema),
  /** First 8 characters of the public key, to compare with the runner's `status`. */
  keyFingerprint: z.string().max(16),
  online: z.boolean(),
  lastSeenAt: IsoDateTimeSchema.nullable(),
  createdAt: IsoDateTimeSchema,
});
export type RuntimeView = z.infer<typeof RuntimeViewSchema>;

export const RuntimesResponseSchema = z.object({ runtimes: z.array(RuntimeViewSchema) });
export type RuntimesResponse = z.infer<typeof RuntimesResponseSchema>;

export const PairingCodeResponseSchema = z.object({
  code: z.string().length(PAIRING_CODE_LENGTH),
  expiresAt: IsoDateTimeSchema,
});
export type PairingCodeResponse = z.infer<typeof PairingCodeResponseSchema>;
