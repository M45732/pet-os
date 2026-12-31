import { SIGN_IN_CODE_TTL_MS, type SignInCodeResponse } from '@pet-agent/protocol';
import { authenticate, type HandlerDeps } from './handlers';
import { apiError, json } from './http';

export interface SignInCodeDeps extends HandlerDeps {
  /** Issues a one-time sign-in code for this e-mail; null when the backend is not configured. */
  issueSignInCode(email: string): Promise<{ userId: string; code: string } | null>;
  /** Whether the server itself opened this session in the web app (signed cookie). */
  isWebSession(request: Request, sessionId: string): boolean;
  /**
   * Whether this auth session may create codes: false for the session of a paired app,
   * null when that cannot be checked.
   */
  canCreateSignInCode(userId: string, sessionId: string): Promise<boolean | null>;
  /** Stricter limit than `allow`: false when this user asked for too many codes. */
  allowSignInCode(userId: string): boolean;
}

/**
 * POST /api/v1/me/sign-in-code — a code to sign in the desktop or mobile app (ADR 0030).
 *
 * Only for sessions that the web app opened itself from an e-mail link, proven by a cookie
 * the server signed. Other apps must not be able to mint new sessions that would outlive
 * their unpairing. The database also refuses sessions of paired apps and ended sessions.
 */
export async function createSignInCode(deps: SignInCodeDeps, request: Request): Promise<Response> {
  if (request.headers.has('authorization'))
    return apiError('forbidden', 'only available in the web app');
  const { auth, response } = await authenticate(deps, request);
  if (!auth) return response;
  const { id, email, sessionId } = auth.user;
  if (!email) return apiError('bad_request', 'account has no e-mail address');
  const admin = deps.admin();
  if (!admin) return apiError('unavailable', 'backend not configured');
  if (!sessionId || !deps.isWebSession(request, sessionId))
    return apiError('forbidden', 'sign in to the web app with the e-mail link first');
  const eligible = await deps.canCreateSignInCode(id, sessionId);
  if (eligible === null) return apiError('unavailable', 'could not check the session');
  if (!eligible) return apiError('forbidden', 'only available in the web app');
  if (!deps.allowSignInCode(id)) return apiError('rate_limited', 'too many codes');

  const expiresAt = new Date(deps.clock.now().getTime() + SIGN_IN_CODE_TTL_MS).toISOString();
  const issued = await deps.issueSignInCode(email);
  // The code signs in whoever owns the e-mail, so it must be this very account.
  if (!issued || issued.userId !== id) return apiError('internal', 'could not create a code');
  await admin.recordAudit(id, 'account.sign_in_code');
  return json({ email, code: issued.code, expiresAt } satisfies SignInCodeResponse, 201);
}
