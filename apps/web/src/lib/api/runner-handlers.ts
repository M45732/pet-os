import {
  authTypeOf,
  rawPublicKeyOfKey,
  signEnvelope,
  TASK_NOTICES,
  verifyRunnerRequest,
  type RunnerRequest,
} from '@pet-agent/agent';
import {
  canActivate,
  ENVIRONMENT_PROVIDER_CONFIGS,
  finalizeModelReply,
  inQuietHours,
  localTime,
  PROVIDER_REGISTRY,
  reviewMemory,
} from '@pet-agent/core';
import {
  MIN_RUNNER_PROTOCOL_VERSION,
  normalizePairingCode,
  PAIRING_CODE_ALPHABET,
  PAIRING_CODE_LENGTH,
  PROVIDER_IDS,
  RUNNER_HEADERS,
  RUNNER_PROTOCOL_VERSION,
  RUNNER_TIMING,
  RunnerHeartbeatSchema,
  RunnerPairRequestSchema,
  RunnerTaskFailureSchema,
  RunnerTaskResultSchema,
  UuidSchema,
  type DeploymentEnvironment,
  type ProviderConsent,
  type ProviderId,
  type RunnerRuntimeMode,
  type RunnerTaskPayload,
  type RuntimeView,
} from '@pet-agent/protocol';
import type { KeyObject } from 'node:crypto';
import { authenticate, type HandlerDeps } from './handlers';
import { apiError, json, readJson, validationError } from './http';
import type { RuntimeRow } from './runner-types';

export type { RuntimeRow } from './runner-types';

/**
 * Personal Runner API (phase 5b, docs/PERSONAL_RUNTIME.md, ADR 0009).
 * Runner routes carry no user session: each request is signed with the runtime's
 * Ed25519 key and checked here before any SQL function runs. User routes manage
 * pairing codes and runtimes with the normal session.
 */

export interface RuntimeAuthRow {
  id: string;
  user_id: string;
  public_key: string;
  status: 'active' | 'revoked';
  runtime_mode: RunnerRuntimeMode;
}

export interface ClaimedRunnerTask {
  id: string;
  user_id: string;
  pet_id: string;
  type: 'chat.reply' | 'proactive.checkin';
  nonce: string;
  lease_expires_at: string;
  request: RunnerRequest;
  runtime_mode: RunnerRuntimeMode;
  consents: string[];
  disabled_providers: string[];
  /** Current proactive settings of the user. */
  proactive: {
    enabled: boolean;
    blocked: boolean;
    quiet_start: string;
    quiet_end: string;
    timezone: string;
  };
  /** Providers this runtime reported in its last heartbeat. */
  providers: string[];
  /** Other online runtimes of the user. */
  peers: { runtime_mode: RunnerRuntimeMode; providers: string[] }[];
}

export interface RunnerTaskInfo {
  id: string;
  user_id: string;
  type: 'chat.reply' | 'proactive.checkin';
  attempt: number;
  max_attempts: number;
  request: RunnerRequest;
  runtime_mode: RunnerRuntimeMode;
  consents: string[];
  disabled_providers: string[];
}

type AuthFailure = 'unauthorised' | 'replayed' | 'error';

export interface RunnerRunRecord {
  provider: string;
  model: string;
  runtime_mode: RunnerRuntimeMode;
  auth_type: 'user_api_key' | 'local_inference';
  input_tokens: number;
  output_tokens: number;
  cost_micro_usd: 0;
  tools: [];
  outcome: 'ok' | 'error' | 'blocked';
  error?: string;
  started_at: string;
  connection_id: null;
}

export interface RunnerCompletion {
  result: Record<string, unknown>;
  reply: {
    kind: 'chat' | 'proactive' | 'notice';
    content: string;
    suggestion?: string | null;
  } | null;
  proposals: { kind: 'semantic'; content: string }[];
  run: RunnerRunRecord | null;
}

/** Privileged runner writes (service role), see the phase 5b migration. */
export interface RunnerAdminDb {
  createPairingCode(
    userId: string,
    codeHash: string,
    expiresAt: string,
  ): Promise<{ ok: true } | { ok: false; reason: 'limit' | 'error' }>;
  pair(args: {
    codeHash: string;
    runtimeId: string;
    publicKey: string;
    name: string;
    runtimeMode: RunnerRuntimeMode;
    clientVersion: string;
  }): Promise<
    { ok: true } | { ok: false; reason: 'invalid_code' | 'limit' | 'key_in_use' | 'error' }
  >;
  lookup(runtimeId: string): Promise<RuntimeAuthRow | null>;
  heartbeat(
    runtimeId: string,
    seq: number,
    beat: { clientVersion: string; providers: string[]; paused: boolean; activeTaskIds: string[] },
    leaseSeconds: number,
  ): Promise<{ ok: true; killed: boolean; renewed: string[] } | { ok: false; reason: AuthFailure }>;
  claim(
    runtimeId: string,
    seq: number,
    leaseSeconds: number,
  ): Promise<
    | { ok: true; killed: boolean; task: ClaimedRunnerTask | null }
    | { ok: false; reason: AuthFailure }
  >;
  task(
    runtimeId: string,
    seq: number,
    taskId: string,
    nonce: string,
  ): Promise<
    | { ok: true; task: RunnerTaskInfo }
    | { ok: false; reason: AuthFailure | 'not_found' | 'lease_lost' }
  >;
  /** Gives a claimed task back to the queue untouched. */
  release(runtimeId: string, taskId: string): Promise<boolean>;
  complete(taskId: string, worker: string, c: RunnerCompletion): Promise<boolean>;
  fail(taskId: string, worker: string, error: string, run: RunnerRunRecord): Promise<boolean>;
  revoke(userId: string, runtimeId: string): Promise<'ok' | 'not_found' | 'error'>;
}

export interface RunnerHandlerDeps extends HandlerDeps {
  runner(): RunnerAdminDb | null;
  /** Server Ed25519 key that signs task envelopes; null disables runners. */
  runnerSigningKey(): KeyObject | null;
  environment: DeploymentEnvironment;
  randomUuid(): string;
  randomBytes(n: number): Uint8Array;
}

const LEASE = RUNNER_TIMING.leaseSeconds;
const workerOf = (runtimeId: string) => `runtime:${runtimeId}`;

// ------------------------------------------------------------------ policy

/** Providers this runtime may use for this user now (default deny, plan 11.4). */
export function allowedRunnerProviders(
  environment: DeploymentEnvironment,
  runtimeMode: RunnerRuntimeMode,
  consents: readonly string[],
  disabled: readonly string[],
): ProviderId[] {
  return PROVIDER_IDS.filter(
    (provider) =>
      canActivate(
        PROVIDER_REGISTRY,
        ENVIRONMENT_PROVIDER_CONFIGS[environment],
        disabled as ProviderId[],
        {
          provider,
          runtimeMode,
          authType: authTypeOf(provider),
          background: true,
          consents: consents as ProviderConsent[],
        },
      ).ok,
  );
}

// ------------------------------------------------------------------ runner authentication

type RunnerAuth =
  | { ok: false; response: Response }
  | { ok: true; db: RunnerAdminDb; runtime: RuntimeAuthRow; seq: number; body: unknown };

async function runnerAuth(deps: RunnerHandlerDeps, request: Request): Promise<RunnerAuth> {
  const db = deps.runner();
  if (!db || !deps.runnerSigningKey()) {
    return { ok: false, response: apiError('unavailable', 'runners are not configured') };
  }
  const runtimeId = UuidSchema.safeParse(request.headers.get(RUNNER_HEADERS.runtimeId));
  const seqRaw = request.headers.get(RUNNER_HEADERS.seq) ?? '';
  const signature = request.headers.get(RUNNER_HEADERS.signature) ?? '';
  const seq = /^\d{1,16}$/.test(seqRaw) ? Number(seqRaw) : NaN;
  if (!runtimeId.success || !Number.isSafeInteger(seq) || !signature) {
    return { ok: false, response: apiError('forbidden', 'runtime_unknown') };
  }
  if (!deps.allow(`runner:${runtimeId.data}`)) {
    return { ok: false, response: apiError('rate_limited', 'too many requests') };
  }
  if (Math.abs(seq - deps.clock.now().getTime()) > RUNNER_TIMING.maxClockSkewMs) {
    return { ok: false, response: apiError('bad_request', 'clock_skew') };
  }
  const body = await request.text();
  if (body.length > 65_536)
    return { ok: false, response: apiError('bad_request', 'body too large') };
  const runtime = await db.lookup(runtimeId.data);
  const path = new URL(request.url).pathname;
  // Same answer for unknown, revoked and badly signed: nothing to probe.
  if (
    !runtime ||
    runtime.status !== 'active' ||
    !verifyRunnerRequest(
      runtime.public_key,
      { method: request.method, path, runtimeId: runtime.id, seq, body },
      signature,
    )
  ) {
    return { ok: false, response: apiError('forbidden', 'runtime_unknown') };
  }
  let parsed: unknown;
  try {
    parsed = body.trim() === '' ? {} : (JSON.parse(body) as unknown);
  } catch {
    return { ok: false, response: apiError('bad_request', 'invalid JSON body') };
  }
  return { ok: true, db, runtime, seq, body: parsed };
}

function authFailure(reason: AuthFailure | 'not_found' | 'lease_lost'): Response {
  if (reason === 'unauthorised') return apiError('forbidden', 'runtime_unknown');
  if (reason === 'replayed') return apiError('conflict', 'request_replayed');
  if (reason === 'not_found') return apiError('not_found', 'task not found');
  if (reason === 'lease_lost') return apiError('conflict', 'lease_lost');
  return apiError('internal', 'runner request failed');
}

// ------------------------------------------------------------------ runner routes

/** POST /api/v1/runner/pair — one-time code + public key → runtime id. */
export async function pairRunner(deps: RunnerHandlerDeps, request: Request): Promise<Response> {
  const db = deps.runner();
  const key = deps.runnerSigningKey();
  if (!db || !key) return apiError('unavailable', 'runners are not configured');
  const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown';
  if (!deps.allow(`pair:${ip}`)) return apiError('rate_limited', 'too many pairing attempts');
  const body = await readJson(request);
  if (body === undefined) return apiError('bad_request', 'invalid JSON body');
  const parsed = RunnerPairRequestSchema.safeParse(body);
  if (!parsed.success) return validationError(parsed.error);
  const req = parsed.data;
  if (
    req.protocolVersions.max < MIN_RUNNER_PROTOCOL_VERSION ||
    req.protocolVersions.min > RUNNER_PROTOCOL_VERSION
  ) {
    return apiError('upgrade_required', 'unsupported_protocol');
  }
  const code = normalizePairingCode(req.code);
  if (!code) return apiError('not_found', 'invalid_pairing_code');
  const runtimeId = deps.randomUuid();
  const result = await db.pair({
    codeHash: await deps.sha256(code),
    runtimeId,
    publicKey: req.publicKey,
    name: req.name,
    runtimeMode: req.runtimeMode,
    clientVersion: req.clientVersion,
  });
  if (!result.ok) {
    if (result.reason === 'invalid_code') return apiError('not_found', 'invalid_pairing_code');
    if (result.reason === 'limit') return apiError('conflict', 'too_many_runtimes');
    if (result.reason === 'key_in_use') return apiError('conflict', 'key_in_use');
    return apiError('internal', 'pairing failed');
  }
  return json(
    {
      runtimeId,
      protocolVersion: Math.min(req.protocolVersions.max, RUNNER_PROTOCOL_VERSION),
      serverPublicKey: rawPublicKeyOfKey(key),
      heartbeatIntervalMs: RUNNER_TIMING.heartbeatIntervalMs,
      pollIntervalMs: RUNNER_TIMING.pollIntervalMs,
    },
    201,
  );
}

/** POST /api/v1/runner/heartbeat */
export async function runnerHeartbeat(
  deps: RunnerHandlerDeps,
  request: Request,
): Promise<Response> {
  const a = await runnerAuth(deps, request);
  if (!a.ok) return a.response;
  const parsed = RunnerHeartbeatSchema.safeParse(a.body);
  if (!parsed.success) return validationError(parsed.error);
  const res = await a.db.heartbeat(a.runtime.id, a.seq, parsed.data, LEASE);
  if (!res.ok) return authFailure(res.reason);
  return json({
    status: 'active',
    killed: res.killed,
    renewedTaskIds: res.renewed,
    heartbeatIntervalMs: RUNNER_TIMING.heartbeatIntervalMs,
  });
}

/** POST /api/v1/runner/claim — at most one signed task envelope. */
export async function runnerClaim(deps: RunnerHandlerDeps, request: Request): Promise<Response> {
  const a = await runnerAuth(deps, request);
  if (!a.ok) return a.response;
  const res = await a.db.claim(a.runtime.id, a.seq, LEASE);
  if (!res.ok) return authFailure(res.reason);
  if (res.killed || !res.task) return json({ killed: res.killed, task: null });
  const t = res.task;
  if (t.type === 'proactive.checkin') {
    // The check-in may have waited for the runner: opt-out, kill switch and quiet hours
    // apply to the moment it would go out.
    const p = t.proactive;
    const local = localTime(deps.clock.now(), p.timezone);
    const skip = !p.enabled
      ? 'disabled'
      : p.blocked
        ? 'kill_switch'
        : inQuietHours(local.minutes, p.quiet_start, p.quiet_end)
          ? 'quiet_hours'
          : null;
    if (skip) {
      await a.db.complete(t.id, workerOf(a.runtime.id), {
        result: { skipped: skip },
        reply: null,
        proposals: [],
        run: null,
      });
      return json({ killed: false, task: null });
    }
  }
  const providers = allowedRunnerProviders(
    deps.environment,
    t.runtime_mode,
    t.consents,
    t.disabled_providers,
  );
  if (providers.length === 0) {
    // Nothing this runtime may use (e.g. consent missing): answer instead of leaking the prompt.
    await a.db.complete(t.id, workerOf(a.runtime.id), {
      result: { blocked: 'no_allowed_provider' },
      reply:
        t.type === 'chat.reply'
          ? { kind: 'notice', content: TASK_NOTICES[t.request.locale].consent }
          : null,
      proposals: [],
      run: null,
    });
    return json({ killed: false, task: null });
  }
  // A runner whose providers cannot run this task leaves it to another online runner
  // of the user that can, instead of failing it.
  const fits = (mode: RunnerRuntimeMode, reported: readonly string[]) =>
    allowedRunnerProviders(deps.environment, mode, t.consents, t.disabled_providers).some((p) =>
      reported.includes(p),
    );
  if (
    !providers.some((p) => t.providers.includes(p)) &&
    t.peers.some((peer) => fits(peer.runtime_mode, peer.providers))
  ) {
    await a.db.release(a.runtime.id, t.id);
    return json({ killed: false, task: null });
  }
  const payload: RunnerTaskPayload = {
    protocolVersion: 1,
    taskId: t.id,
    runtimeId: a.runtime.id,
    userId: t.user_id,
    type: t.type,
    nonce: t.nonce,
    issuedAt: deps.clock.now().toISOString(),
    expiresAt: new Date(t.lease_expires_at).toISOString(),
    allowedTools: [],
    allowedProviders: providers,
    budget: { maxOutputTokens: Math.min(2048, Math.max(1, t.request.maxOutputTokens ?? 220)) },
    messages: t.request.messages,
  };
  const key = deps.runnerSigningKey()!;
  return json({ killed: false, task: signEnvelope(key, JSON.stringify(payload)) });
}

function taskIdFrom(params: { id: string }): string | null {
  const id = UuidSchema.safeParse(params.id);
  return id.success ? id.data : null;
}

/** POST /api/v1/runner/tasks/<id>/result — the server, not the runner, writes the chat. */
export async function runnerResult(
  deps: RunnerHandlerDeps,
  request: Request,
  params: { id: string },
): Promise<Response> {
  const a = await runnerAuth(deps, request);
  if (!a.ok) return a.response;
  const taskId = taskIdFrom(params);
  if (!taskId) return apiError('not_found', 'task not found');
  const parsed = RunnerTaskResultSchema.safeParse(a.body);
  if (!parsed.success) return validationError(parsed.error);
  const r = parsed.data;
  const found = await a.db.task(a.runtime.id, a.seq, taskId, r.nonce);
  if (!found.ok) return authFailure(found.reason);
  const t = found.task;
  const locale = t.request.locale;
  const proactive = t.type === 'proactive.checkin';
  const run: RunnerRunRecord = {
    provider: r.provider,
    model: r.model,
    runtime_mode: t.runtime_mode,
    auth_type: authTypeOf(r.provider),
    input_tokens: r.inputTokens,
    output_tokens: r.outputTokens,
    cost_micro_usd: 0,
    tools: [],
    outcome: 'ok',
    started_at: new Date(deps.clock.now().getTime() - r.durationMs).toISOString(),
    connection_id: null,
  };
  const worker = workerOf(a.runtime.id);
  // The runner must have used a provider it was allowed to use.
  const allowed = allowedRunnerProviders(
    deps.environment,
    t.runtime_mode,
    t.consents,
    t.disabled_providers,
  );
  if (!allowed.includes(r.provider) || r.authType !== authTypeOf(r.provider)) {
    await a.db.complete(taskId, worker, {
      result: { blocked: 'provider_not_allowed' },
      reply: proactive ? null : { kind: 'notice', content: TASK_NOTICES[locale].unavailable },
      proposals: [],
      run: { ...run, outcome: 'blocked', error: 'provider_not_allowed' },
    });
    return json({ accepted: false });
  }
  // Same output filter as the managed worker (plan 25): the runner is not trusted with it.
  const final = finalizeModelReply(r.text, locale, t.request.petName);
  const proposals = final.remember
    .map((content) => ({ kind: 'semantic' as const, content }))
    .filter((p) => reviewMemory({ ...p, source: 'model', allowSensitive: false }).ok);
  const ok = await a.db.complete(taskId, worker, {
    result: { filtered: final.filtered },
    reply: {
      kind: proactive ? 'proactive' : 'chat',
      content: final.text,
      suggestion: final.suggestion,
    },
    proposals,
    run,
  });
  if (!ok) return apiError('conflict', 'lease_lost');
  return json({ accepted: true });
}

/** POST /api/v1/runner/tasks/<id>/fail */
export async function runnerFail(
  deps: RunnerHandlerDeps,
  request: Request,
  params: { id: string },
): Promise<Response> {
  const a = await runnerAuth(deps, request);
  if (!a.ok) return a.response;
  const taskId = taskIdFrom(params);
  if (!taskId) return apiError('not_found', 'task not found');
  const parsed = RunnerTaskFailureSchema.safeParse(a.body);
  if (!parsed.success) return validationError(parsed.error);
  const f = parsed.data;
  const found = await a.db.task(a.runtime.id, a.seq, taskId, f.nonce);
  if (!found.ok) return authFailure(found.reason);
  const t = found.task;
  const provider = f.provider ?? 'openrouter';
  const run: RunnerRunRecord = {
    provider,
    model: 'n/a',
    runtime_mode: t.runtime_mode,
    auth_type: authTypeOf(provider),
    input_tokens: 0,
    output_tokens: 0,
    cost_micro_usd: 0,
    tools: [],
    outcome: f.error.startsWith('rejected:') ? 'blocked' : 'error',
    error: f.error,
    started_at: deps.clock.now().toISOString(),
    connection_id: null,
  };
  const worker = workerOf(a.runtime.id);
  if (f.retryable && t.attempt + 1 < t.max_attempts) {
    await a.db.fail(taskId, worker, f.error, run);
    return json({ accepted: true });
  }
  await a.db.complete(taskId, worker, {
    result: { error: f.error },
    reply:
      t.type === 'chat.reply'
        ? { kind: 'notice', content: TASK_NOTICES[t.request.locale].unavailable }
        : null,
    proposals: [],
    run,
  });
  return json({ accepted: true });
}

// ------------------------------------------------------------------ user routes

function runtimeView(r: RuntimeRow, now: Date): RuntimeView {
  const providers = Array.isArray(r.providers)
    ? (r.providers as unknown[]).filter((p): p is ProviderId =>
        (PROVIDER_IDS as readonly unknown[]).includes(p),
      )
    : [];
  const lastSeen = r.last_seen_at ? new Date(r.last_seen_at) : null;
  return {
    id: r.id,
    name: r.name,
    runtimeMode: r.runtime_mode,
    status: r.status,
    clientVersion: r.client_version,
    providers,
    keyFingerprint: r.public_key.slice(0, 8),
    online:
      r.status === 'active' &&
      lastSeen !== null &&
      now.getTime() - lastSeen.getTime() < RUNNER_TIMING.heartbeatIntervalMs * 3,
    lastSeenAt: lastSeen ? lastSeen.toISOString() : null,
    createdAt: new Date(r.created_at).toISOString(),
  };
}

/** GET /api/v1/runtimes */
export async function listRuntimes(deps: RunnerHandlerDeps, request: Request): Promise<Response> {
  const { auth, response } = await authenticate(deps, request);
  if (!auth) return response;
  if (!auth.db.listRuntimes) return apiError('unavailable', 'backend not configured');
  const rows = await auth.db.listRuntimes();
  const now = deps.clock.now();
  return json({ runtimes: rows.map((r) => runtimeView(r, now)) });
}

function newPairingCode(bytes: Uint8Array): string {
  let code = '';
  for (let i = 0; i < PAIRING_CODE_LENGTH; i++) {
    code += PAIRING_CODE_ALPHABET[bytes[i]! % PAIRING_CODE_ALPHABET.length];
  }
  return code;
}

/** POST /api/v1/runtimes/pairing — a one-time code, valid for 10 minutes. */
export async function createPairingCode(
  deps: RunnerHandlerDeps,
  request: Request,
): Promise<Response> {
  const { auth, response } = await authenticate(deps, request);
  if (!auth) return response;
  const db = deps.runner();
  if (!db || !deps.runnerSigningKey()) return apiError('unavailable', 'runners are not configured');
  // 32 symbols divide 256 evenly, so `byte % 32` is unbiased: 40 bits per code.
  const code = newPairingCode(deps.randomBytes(PAIRING_CODE_LENGTH));
  const expiresAt = new Date(
    deps.clock.now().getTime() + RUNNER_TIMING.pairingCodeTtlMs,
  ).toISOString();
  const res = await db.createPairingCode(auth.user.id, await deps.sha256(code), expiresAt);
  if (!res.ok) {
    return res.reason === 'limit'
      ? apiError('conflict', 'too_many_pairing_codes')
      : apiError('internal', 'could not create a pairing code');
  }
  return json({ code, expiresAt }, 201);
}

/** DELETE /api/v1/runtimes/<id> — revoke (criterion 13, 19). */
export async function revokeRuntime(
  deps: RunnerHandlerDeps,
  request: Request,
  params: { id: string },
): Promise<Response> {
  const { auth, response } = await authenticate(deps, request);
  if (!auth) return response;
  const db = deps.runner();
  if (!db) return apiError('unavailable', 'backend not configured');
  const id = UuidSchema.safeParse(params.id);
  if (!id.success) return apiError('not_found', 'runtime not found');
  const res = await db.revoke(auth.user.id, id.data);
  if (res === 'not_found') return apiError('not_found', 'runtime not found');
  if (res === 'error') return apiError('internal', 'could not revoke');
  return json({ revoked: true, runtimeId: id.data });
}
