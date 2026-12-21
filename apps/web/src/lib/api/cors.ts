import { DEVICE_TOKEN_HEADER, IDEMPOTENCY_HEADER } from '@pet-agent/protocol';

/**
 * Origins of the desktop app's WebView (Tauri 2): `http://tauri.localhost` on
 * Windows, `tauri://localhost` on macOS and Linux. The API authenticates
 * cross-origin calls only with a Bearer token; cookies are never allowed
 * cross-origin (no Access-Control-Allow-Credentials), so CORS cannot be used
 * to ride on a browser session.
 */
export const DESKTOP_ORIGINS = [
  'tauri://localhost',
  'http://tauri.localhost',
  'https://tauri.localhost',
] as const;

/** Desktop origins plus `API_CORS_ORIGINS` (comma-separated, e.g. the Vite dev server). */
export function allowedOrigins(extra: string | undefined): ReadonlySet<string> {
  const list = (extra ?? '')
    .split(',')
    .map((o) => o.trim())
    .filter((o) => /^https?:\/\/[^/\s]+$/.test(o));
  return new Set([...DESKTOP_ORIGINS, ...list]);
}

/** CORS response headers for an allowed origin, or null (no CORS headers at all). */
export function corsHeaders(
  origin: string | null,
  allowed: ReadonlySet<string>,
): Record<string, string> | null {
  if (!origin || !allowed.has(origin)) return null;
  return {
    'access-control-allow-origin': origin,
    'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'access-control-allow-headers': `authorization, content-type, ${IDEMPOTENCY_HEADER}, ${DEVICE_TOKEN_HEADER}`,
    'access-control-max-age': '600',
    vary: 'Origin',
  };
}
