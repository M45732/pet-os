import { PROVIDER_REGISTRY, policyOf, RUN_TIMEOUT_MS } from '@pet-agent/core';
import {
  RUNNER_TIMING,
  RunnerTaskPayloadSchema,
  type ProviderId,
  type RunnerTaskEnvelope,
  type RunnerTaskPayload,
} from '@pet-agent/protocol';
import { ProviderError, type ProviderAdapter } from './providers';
import { RunnerHttpError, type RunnerClient } from './runner-client';
import { verifyEnvelope } from './runner-crypto';

/**
 * The Personal Runner's work loop (MASTER_PROMPT 11.6): heartbeat, claim, verify the
 * signed envelope, run the model with the locally configured provider and key, report.
 * No tools, no shell, no code execution: the only thing a task can do is ask for text.
 */

export interface RunnerAuditEntry {
  at: string;
  taskId: string;
  event: 'completed' | 'failed' | 'rejected';
  reason?: string;
  provider?: ProviderId;
  model?: string;
  inputTokens?: number;
  outputTokens?: number;
  durationMs?: number;
}

export interface RunnerLimits {
  /** Local cap on top of the server budget. */
  maxOutputTokens: number;
  maxTasksPerHour: number;
}

export interface RunnerLoopOptions {
  client: RunnerClient;
  runtimeId: string;
  serverPublicKey: string;
  clientVersion: string;
  provider: ProviderId;
  adapter: ProviderAdapter;
  limits: RunnerLimits;
  /** Local kill switch: env flag or pause file. */
  isPaused: () => boolean;
  audit: (entry: RunnerAuditEntry) => void;
  log: (msg: string, fields?: Record<string, unknown>) => void;
  now?: () => number;
  timeoutMs?: number;
}

export type TickResult = 'idle' | 'paused' | 'killed' | 'worked' | 'revoked';

/**
 * Providers a runner may use at all, independent of the server's list: never a
 * disabled one or a subscription login that needs partner approval (plan 11.5).
 */
export function locallyAllowed(provider: ProviderId): boolean {
  const policy = policyOf(PROVIDER_REGISTRY, provider);
  if (!policy) return false;
  if (policy.status === 'disabled' || policy.status === 'requires_partner_approval') return false;
  return (
    policy.runtimeModes.some((m) => m !== 'managed_cloud') &&
    policy.authTypes.some((a) => a === 'user_api_key' || a === 'local_inference')
  );
}

export type EnvelopeCheck =
  | { ok: true; payload: RunnerTaskPayload }
  | { ok: false; reason: string; taskId: string | null; nonce: string | null };

export function checkEnvelope(
  envelope: RunnerTaskEnvelope,
  opts: { serverPublicKey: string; runtimeId: string; provider: ProviderId; now: number },
  seenNonces: Set<string>,
): EnvelopeCheck {
  if (!verifyEnvelope(opts.serverPublicKey, envelope)) {
    return { ok: false, reason: 'bad_signature', taskId: null, nonce: null };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(envelope.payload);
  } catch {
    return { ok: false, reason: 'bad_payload', taskId: null, nonce: null };
  }
  const parsed = RunnerTaskPayloadSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, reason: 'bad_payload', taskId: null, nonce: null };
  const p = parsed.data;
  const fail = (reason: string): EnvelopeCheck => ({
    ok: false,
    reason,
    taskId: p.taskId,
    nonce: p.nonce,
  });
  if (p.runtimeId !== opts.runtimeId) return fail('wrong_runtime');
  if (Date.parse(p.expiresAt) <= opts.now) return fail('expired');
  if (Date.parse(p.issuedAt) > opts.now + RUNNER_TIMING.maxClockSkewMs)
    return fail('not_yet_valid');
  if (seenNonces.has(p.nonce)) return fail('replayed');
  if (p.allowedTools.length > 0) return fail('tools_not_supported');
  if (!p.allowedProviders.includes(opts.provider) || !locallyAllowed(opts.provider)) {
    return fail('provider_not_allowed');
  }
  return { ok: true, payload: p };
}

export function createRunnerLoop(opts: RunnerLoopOptions) {
  const now = opts.now ?? Date.now;
  const seenNonces = new Set<string>();
  const recent: number[] = [];
  const active = new Set<string>();
  let killed = false;

  function underRateLimit(): boolean {
    const hourAgo = now() - 3_600_000;
    while (recent.length > 0 && recent[0]! < hourAgo) recent.shift();
    return recent.length < opts.limits.maxTasksPerHour;
  }

  async function heartbeat(): Promise<TickResult> {
    try {
      const res = await opts.client.heartbeat({
        clientVersion: opts.clientVersion,
        providers: [opts.provider],
        activeTaskIds: [...active],
        paused: opts.isPaused(),
      });
      killed = res.killed;
      return killed ? 'killed' : 'idle';
    } catch (e) {
      if (e instanceof RunnerHttpError && e.revoked) return 'revoked';
      throw e;
    }
  }

  async function execute(p: RunnerTaskPayload): Promise<void> {
    const started = now();
    active.add(p.taskId);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? RUN_TIMEOUT_MS);
    try {
      const out = await opts.adapter.generate({
        messages: p.messages,
        maxOutputTokens: Math.min(p.budget.maxOutputTokens, opts.limits.maxOutputTokens),
        signal: controller.signal,
      });
      const durationMs = now() - started;
      await opts.client.result(p.taskId, {
        nonce: p.nonce,
        text: out.text.slice(0, 8_000),
        provider: opts.provider,
        model: opts.adapter.model,
        authType: authTypeOf(opts.provider),
        inputTokens: out.inputTokens,
        outputTokens: out.outputTokens,
        durationMs,
      });
      opts.audit({
        at: new Date(now()).toISOString(),
        taskId: p.taskId,
        event: 'completed',
        provider: opts.provider,
        model: opts.adapter.model,
        inputTokens: out.inputTokens,
        outputTokens: out.outputTokens,
        durationMs,
      });
    } catch (e) {
      if (e instanceof RunnerHttpError) throw e;
      const retryable = e instanceof ProviderError ? e.retryable : false;
      const message = e instanceof ProviderError ? e.message : 'runner error';
      opts.audit({
        at: new Date(now()).toISOString(),
        taskId: p.taskId,
        event: 'failed',
        reason: message,
        provider: opts.provider,
      });
      await opts.client.fail(p.taskId, {
        nonce: p.nonce,
        error: message.slice(0, 300),
        retryable,
        provider: opts.provider,
      });
    } finally {
      clearTimeout(timer);
      active.delete(p.taskId);
    }
  }

  /** One poll: claim at most one task and run it to the end. */
  async function tick(): Promise<TickResult> {
    if (opts.isPaused()) return 'paused';
    if (killed) return 'killed';
    if (!underRateLimit()) return 'idle';
    let claim;
    try {
      claim = await opts.client.claim();
    } catch (e) {
      if (e instanceof RunnerHttpError && e.revoked) return 'revoked';
      throw e;
    }
    killed = claim.killed;
    if (killed) return 'killed';
    if (!claim.task) return 'idle';
    const check = checkEnvelope(
      claim.task,
      {
        serverPublicKey: opts.serverPublicKey,
        runtimeId: opts.runtimeId,
        provider: opts.provider,
        now: now(),
      },
      seenNonces,
    );
    if (!check.ok) {
      opts.log('task rejected', { reason: check.reason });
      if (check.taskId) {
        opts.audit({
          at: new Date(now()).toISOString(),
          taskId: check.taskId,
          event: 'rejected',
          reason: check.reason,
        });
      }
      // A forged or foreign envelope gets no answer: its nonce may not be ours to spend.
      if (check.taskId && check.nonce && check.reason !== 'wrong_runtime') {
        await opts.client
          .fail(check.taskId, {
            nonce: check.nonce,
            error: `rejected: ${check.reason}`,
            retryable: false,
            provider: null,
          })
          .catch(() => undefined);
      }
      return 'worked';
    }
    seenNonces.add(check.payload.nonce);
    if (seenNonces.size > 1000) seenNonces.delete(seenNonces.values().next().value as string);
    recent.push(now());
    await execute(check.payload);
    return 'worked';
  }

  return { heartbeat, tick, isKilled: () => killed };
}

const LOCAL: readonly ProviderId[] = ['ollama', 'lmstudio', 'openai_compatible'];
export function authTypeOf(p: ProviderId): 'user_api_key' | 'local_inference' {
  return LOCAL.includes(p) ? 'local_inference' : 'user_api_key';
}
