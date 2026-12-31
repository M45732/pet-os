import { createHmac, hkdfSync, timingSafeEqual } from 'node:crypto';

/**
 * Proof that the web app itself opened an auth session (ADR 0030). `/auth/callback` sets it
 * after the server exchanged the e-mail link. Clients cannot forge it, unlike the way they
 * send their token or the platform they register with.
 */
export const WEB_SESSION_COOKIE = 'pet_web_session';
/** The only route that reads the cookie. */
export const WEB_SESSION_COOKIE_PATH = '/api/v1/me/sign-in-code';

function proof(sessionId: string, secret: string): Buffer {
  const key = Buffer.from(hkdfSync('sha256', secret, '', 'pet-agent/web-session/v1', 32));
  return createHmac('sha256', key).update(sessionId.toLowerCase()).digest();
}

export function webSessionProof(sessionId: string, secret: string): string {
  return proof(sessionId, secret).toString('base64url');
}

/** True when the request carries the proof for exactly this auth session. */
export function hasWebSessionProof(
  request: Request,
  sessionId: string,
  secret: string | undefined,
): boolean {
  if (!secret) return false;
  const value = (request.headers.get('cookie') ?? '')
    .split(';')
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${WEB_SESSION_COOKIE}=`))
    ?.slice(WEB_SESSION_COOKIE.length + 1);
  if (!value) return false;
  const given = Buffer.from(value, 'base64url');
  const expected = proof(sessionId, secret);
  return given.length === expected.length && timingSafeEqual(given, expected);
}
