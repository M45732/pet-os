import type { ApiError, ApiErrorCode } from '@pet-agent/protocol';
import type { z } from 'zod';

const STATUS: Record<ApiErrorCode, number> = {
  bad_request: 400,
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  upgrade_required: 426,
  rate_limited: 429,
  unavailable: 503,
  internal: 500,
};

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...headers,
    },
  });
}

export function apiError(
  code: ApiErrorCode,
  message: string,
  issues?: { path: string; message: string }[],
): Response {
  const body: ApiError = { error: { code, message, ...(issues ? { issues } : {}) } };
  return json(body, STATUS[code]);
}

export function validationError(error: z.ZodError): Response {
  return apiError(
    'bad_request',
    'invalid request',
    error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
  );
}

/** Reads a JSON body with a size limit; returns undefined for invalid/oversized bodies. */
export async function readJson(request: Request, maxBytes = 16_384): Promise<unknown> {
  const text = await request.text();
  if (text.length > maxBytes) return undefined;
  if (text.trim() === '') return {};
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}
