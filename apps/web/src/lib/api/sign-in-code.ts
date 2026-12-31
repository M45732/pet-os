import { SIGN_IN_CODE_TTL_MS, type SignInCodeResponse } from '@pet-agent/protocol';
import { authenticate, type HandlerDeps } from './handlers';
import { apiError, json } from './http';

export interface SignInCodeDeps extends HandlerDeps {
  /** Issues a one-time sign-in code for this e-mail; null when the backend is not configured. */
  issueSignInCode(email: string): Promise<{ userId: string; code: string } | null>;
  /** Stricter limit than `allow`: false when this user asked for too many codes. */
  allowSignInCode(userId: string): boolean;
}

/**
 * POST /api/v1/me/sign-in-code — a code to sign in the desktop or mobile app (ADR 0030).
 *
 * Web session cookie only: a Bearer token belongs to a paired app, which must not be
 * able to mint new sessions that would outlive its unpairing.
 */
export async function createSignInCode(deps: SignInCodeDeps, request: Request): Promise<Response> {
  if (request.headers.has('authorization'))
    return apiError('forbidden', 'only available in the web app');
  const { auth, response } = await authenticate(deps, request);
  if (!auth) return response;
  const { id, email } = auth.user;
  if (!email) return apiError('bad_request', 'account has no e-mail address');
  const admin = deps.admin();
  if (!admin) return apiError('unavailable', 'backend not configured');
  if (!deps.allowSignInCode(id)) return apiError('rate_limited', 'too many codes');

  const expiresAt = new Date(deps.clock.now().getTime() + SIGN_IN_CODE_TTL_MS).toISOString();
  const issued = await deps.issueSignInCode(email);
  // The code signs in whoever owns the e-mail, so it must be this very account.
  if (!issued || issued.userId !== id) return apiError('internal', 'could not create a code');
  await admin.recordAudit(id, 'account.sign_in_code');
  return json({ email, code: issued.code, expiresAt } satisfies SignInCodeResponse, 201);
}
