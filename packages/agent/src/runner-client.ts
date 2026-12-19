import {
  MIN_RUNNER_PROTOCOL_VERSION,
  RUNNER_HEADERS,
  RUNNER_PROTOCOL_VERSION,
  RunnerClaimResponseSchema,
  RunnerHeartbeatResponseSchema,
  RunnerPairResponseSchema,
  RunnerTaskAckSchema,
  type RunnerClaimResponse,
  type RunnerHeartbeat,
  type RunnerHeartbeatResponse,
  type RunnerPairRequest,
  type RunnerPairResponse,
  type RunnerTaskFailure,
  type RunnerTaskResult,
} from '@pet-agent/protocol';
import type { KeyObject } from 'node:crypto';
import type { z } from 'zod';
import { signRunnerRequest } from './runner-crypto';

/** Runner side of the HTTP protocol (docs/PERSONAL_RUNTIME.md). Outbound requests only. */

export type RunnerFetch = (url: string, init: RequestInit) => Promise<Response>;

export class RunnerHttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'RunnerHttpError';
  }
  /** 403: revoked or unknown runtime. The runner must stop and not retry. */
  get revoked(): boolean {
    return this.status === 403;
  }
}

const API_PREFIX = '/api/v1';

async function parse<T>(res: Response, schema: z.ZodType<T>): Promise<T> {
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    // handled below
  }
  if (!res.ok) {
    const err = (body ?? {}) as { error?: { code?: string; message?: string } };
    throw new RunnerHttpError(
      res.status,
      err.error?.code ?? 'http_error',
      err.error?.message ?? `HTTP ${res.status}`,
    );
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success)
    throw new RunnerHttpError(res.status, 'invalid_response', 'invalid response');
  return parsed.data;
}

export async function pairRunner(
  serverUrl: string,
  req: Omit<RunnerPairRequest, 'protocolVersions'>,
  fetchImpl: RunnerFetch = fetch,
): Promise<RunnerPairResponse> {
  const res = await fetchImpl(`${serverUrl.replace(/\/$/, '')}${API_PREFIX}/runner/pair`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      ...req,
      protocolVersions: { min: MIN_RUNNER_PROTOCOL_VERSION, max: RUNNER_PROTOCOL_VERSION },
    }),
  });
  return parse(res, RunnerPairResponseSchema);
}

export interface RunnerClientOptions {
  serverUrl: string;
  runtimeId: string;
  privateKey: KeyObject;
  fetchImpl?: RunnerFetch;
  now?: () => number;
}

export function createRunnerClient(opts: RunnerClientOptions) {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const now = opts.now ?? Date.now;
  const base = opts.serverUrl.replace(/\/$/, '');
  let lastSeq = 0;
  // Requests are sent one at a time, so sequence numbers reach the server in order.
  let chain: Promise<unknown> = Promise.resolve();

  function call<T>(path: string, body: unknown, schema: z.ZodType<T>): Promise<T> {
    const run = async () => {
      const fullPath = `${API_PREFIX}${path}`;
      const text = JSON.stringify(body ?? {});
      lastSeq = Math.max(lastSeq + 1, now());
      const signature = signRunnerRequest(opts.privateKey, {
        method: 'POST',
        path: fullPath,
        runtimeId: opts.runtimeId,
        seq: lastSeq,
        body: text,
      });
      const res = await fetchImpl(`${base}${fullPath}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          [RUNNER_HEADERS.runtimeId]: opts.runtimeId,
          [RUNNER_HEADERS.seq]: String(lastSeq),
          [RUNNER_HEADERS.signature]: signature,
        },
        body: text,
      });
      return parse(res, schema);
    };
    const p = chain.then(run, run);
    chain = p.catch(() => undefined);
    return p;
  }

  return {
    heartbeat(body: RunnerHeartbeat): Promise<RunnerHeartbeatResponse> {
      return call('/runner/heartbeat', body, RunnerHeartbeatResponseSchema);
    },
    claim(): Promise<RunnerClaimResponse> {
      return call('/runner/claim', {}, RunnerClaimResponseSchema);
    },
    result(taskId: string, body: RunnerTaskResult) {
      return call(`/runner/tasks/${encodeURIComponent(taskId)}/result`, body, RunnerTaskAckSchema);
    },
    fail(taskId: string, body: RunnerTaskFailure) {
      return call(`/runner/tasks/${encodeURIComponent(taskId)}/fail`, body, RunnerTaskAckSchema);
    },
  };
}

export type RunnerClient = ReturnType<typeof createRunnerClient>;
