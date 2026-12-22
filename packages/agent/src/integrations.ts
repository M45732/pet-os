import { createHash, randomBytes } from 'node:crypto';
import type { CalendarEvent, IntegrationProvider, MailSummary } from '@pet-agent/protocol';
import { decryptSecret, encryptSecret, type Kek } from './crypto';
import type { AgentDb, SealedCredential } from './db';
import type { FetchLike } from './providers';
import { z } from 'zod';

/**
 * Read-only integrations (plan 23, ADR 0020): Google Calendar
 * (`calendar.events.readonly`) and Microsoft Outlook mail metadata
 * (`Mail.ReadBasic`). OAuth 2.0 authorisation code flow with PKCE and a
 * hashed single-use state; tokens are sealed with the credentials KEK and
 * never leave the server. Plain fetch, no SDKs.
 */

export interface OAuthClient {
  clientId: string;
  clientSecret: string;
}

export interface IntegrationConfig {
  /** Public base URL of the web app, e.g. https://app.example; redirect URIs hang off it. */
  appUrl: string;
  google?: OAuthClient | null;
  microsoft?: OAuthClient | null;
}

interface ProviderSpec {
  authorizeUrl: string;
  tokenUrl: string;
  scopes: string[];
  extraAuthorizeParams: Record<string, string>;
}

export const INTEGRATION_SPECS: Record<IntegrationProvider, ProviderSpec> = {
  google_calendar: {
    authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    scopes: ['https://www.googleapis.com/auth/calendar.events.readonly'],
    // offline: refresh token; consent: a refresh token also on re-connect.
    extraAuthorizeParams: {
      access_type: 'offline',
      prompt: 'consent',
      include_granted_scopes: 'false',
    },
  },
  microsoft_mail: {
    authorizeUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
    tokenUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
    scopes: ['offline_access', 'https://graph.microsoft.com/Mail.ReadBasic'],
    extraAuthorizeParams: { response_mode: 'query' },
  },
};

export class IntegrationError extends Error {
  constructor(
    readonly code:
      | 'not_configured'
      | 'not_connected'
      | 'revoked'
      | 'provider_error'
      | 'network'
      | 'invalid_response',
    readonly status: number | null = null,
  ) {
    super(`integration ${code}`);
    this.name = 'IntegrationError';
  }
}

function clientFor(cfg: IntegrationConfig, provider: IntegrationProvider): OAuthClient {
  const c = provider === 'google_calendar' ? cfg.google : cfg.microsoft;
  if (!c?.clientId || !c.clientSecret) throw new IntegrationError('not_configured');
  return c;
}

export function availableIntegrations(cfg: IntegrationConfig): IntegrationProvider[] {
  const out: IntegrationProvider[] = [];
  if (cfg.google?.clientId && cfg.google.clientSecret) out.push('google_calendar');
  if (cfg.microsoft?.clientId && cfg.microsoft.clientSecret) out.push('microsoft_mail');
  return out;
}

export function redirectUri(cfg: IntegrationConfig, provider: IntegrationProvider): string {
  return `${cfg.appUrl.replace(/\/$/, '')}/api/v1/integrations/${provider}/callback`;
}

const b64url = (b: Buffer) => b.toString('base64url');

/** SHA-256 of the state as stored in oauth_states (43 chars base64url). */
export function hashState(state: string): string {
  return b64url(createHash('sha256').update(state, 'utf8').digest());
}

export interface AuthorizationStart {
  url: string;
  state: string;
  stateHash: string;
  codeVerifier: string;
}

/** Builds the provider's consent URL with PKCE (S256) and a random state. */
export function startAuthorization(
  cfg: IntegrationConfig,
  provider: IntegrationProvider,
  random: (n: number) => Buffer = randomBytes,
): AuthorizationStart {
  const client = clientFor(cfg, provider);
  const spec = INTEGRATION_SPECS[provider];
  const state = b64url(random(32));
  const codeVerifier = b64url(random(48));
  const challenge = b64url(createHash('sha256').update(codeVerifier, 'ascii').digest());
  const params = new URLSearchParams({
    client_id: client.clientId,
    redirect_uri: redirectUri(cfg, provider),
    response_type: 'code',
    scope: spec.scopes.join(' '),
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    ...spec.extraAuthorizeParams,
  });
  return {
    url: `${spec.authorizeUrl}?${params}`,
    state,
    stateHash: hashState(state),
    codeVerifier,
  };
}

export interface TokenSet {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: string | null;
  scopes: string[];
}

/** Upper bound for one provider request, body read included. */
export const INTEGRATION_TIMEOUT_MS = 10_000;

/** The request's own timeout, combined with the task's cancellation when there is one. */
function requestSignal(signal?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(INTEGRATION_TIMEOUT_MS);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

// Provider responses are external input: validated with Zod (AGENTS.md); unknown keys are dropped.
const TokenResponseSchema = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().nullish(),
  expires_in: z.union([z.number(), z.string()]).nullish(),
  scope: z.string().nullish(),
});
const TokenErrorSchema = z.object({ error: z.string() });
const EventTimeSchema = z.object({ dateTime: z.string().nullish(), date: z.string().nullish() });
const CalendarResponseSchema = z.object({
  items: z
    .array(
      z.object({
        summary: z.string().nullish(),
        location: z.string().nullish(),
        status: z.string().nullish(),
        start: EventTimeSchema.nullish(),
        end: EventTimeSchema.nullish(),
      }),
    )
    .nullish(),
});
const MailResponseSchema = z.object({
  value: z
    .array(
      z.object({
        subject: z.string().nullish(),
        receivedDateTime: z.string().nullish(),
        isRead: z.boolean().nullish(),
        importance: z.string().nullish(),
        from: z
          .object({
            emailAddress: z
              .object({ name: z.string().nullish(), address: z.string().nullish() })
              .nullish(),
          })
          .nullish(),
      }),
    )
    .nullish(),
});

async function tokenRequest(
  fetchImpl: FetchLike,
  provider: IntegrationProvider,
  body: Record<string, string>,
  previousRefresh: string | null,
  now: Date,
  signal?: AbortSignal,
): Promise<TokenSet> {
  let res: Response;
  try {
    res = await fetchImpl(INTEGRATION_SPECS[provider].tokenUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: new URLSearchParams(body).toString(),
      signal: requestSignal(signal),
    });
  } catch {
    throw new IntegrationError('network');
  }
  let payload: unknown = null;
  try {
    payload = await res.json();
  } catch {
    // An aborted body read is a network failure, not a bad grant.
    if (res.ok) throw new IntegrationError('network');
  }
  if (!res.ok) {
    // invalid_grant: the user revoked access or the refresh token expired.
    const err = TokenErrorSchema.safeParse(payload);
    if (err.success && err.data.error === 'invalid_grant') {
      throw new IntegrationError('revoked', res.status);
    }
    throw new IntegrationError('provider_error', res.status);
  }
  const parsed = TokenResponseSchema.safeParse(payload);
  if (!parsed.success) throw new IntegrationError('invalid_response');
  const json = parsed.data;
  const expiresIn = json.expires_in == null ? Number.NaN : Number(json.expires_in);
  return {
    accessToken: json.access_token,
    // Providers may rotate refresh tokens; keep the old one when none is returned.
    refreshToken: json.refresh_token ?? previousRefresh,
    expiresAt: Number.isFinite(expiresIn)
      ? new Date(now.getTime() + Math.max(0, expiresIn - 60) * 1000).toISOString()
      : null,
    scopes: json.scope ? json.scope.split(' ').filter(Boolean) : [],
  };
}

export function exchangeCode(
  cfg: IntegrationConfig,
  provider: IntegrationProvider,
  code: string,
  codeVerifier: string,
  fetchImpl: FetchLike = fetch,
  now: Date = new Date(),
): Promise<TokenSet> {
  const client = clientFor(cfg, provider);
  return tokenRequest(
    fetchImpl,
    provider,
    {
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri(cfg, provider),
      client_id: client.clientId,
      client_secret: client.clientSecret,
      code_verifier: codeVerifier,
    },
    null,
    now,
  );
}

/** Required scopes must all be granted (Google lets users untick scopes). */
export function hasRequiredScopes(provider: IntegrationProvider, granted: string[]): boolean {
  if (granted.length === 0) return true; // provider did not echo scopes
  const need = INTEGRATION_SPECS[provider].scopes.filter((s) => s !== 'offline_access');
  const norm = (s: string) => s.replace('https://graph.microsoft.com/', '').toLowerCase();
  const have = new Set(granted.map(norm));
  return need.every((s) => have.has(norm(s)));
}

export function integrationAad(userId: string, provider: IntegrationProvider): string {
  return `pet-agent:integration-credential:v1:${userId}:${provider}`;
}

export function sealTokens(
  kek: Kek,
  userId: string,
  provider: IntegrationProvider,
  tokens: TokenSet,
): SealedCredential {
  const enc = encryptSecret(
    kek,
    JSON.stringify({ a: tokens.accessToken, r: tokens.refreshToken }),
    integrationAad(userId, provider),
  );
  return {
    key_id: enc.keyId,
    wrapped_key: enc.wrappedKey,
    nonce: enc.nonce,
    ciphertext: enc.ciphertext,
    access_expires_at: tokens.expiresAt,
  };
}

function openTokens(
  keks: readonly Kek[],
  userId: string,
  provider: IntegrationProvider,
  c: SealedCredential,
): { a: string; r: string | null } {
  const plain = decryptSecret(
    keks,
    { keyId: c.key_id, wrappedKey: c.wrapped_key, nonce: c.nonce, ciphertext: c.ciphertext },
    integrationAad(userId, provider),
  );
  return JSON.parse(plain) as { a: string; r: string | null };
}

export interface IntegrationDeps {
  db: Pick<AgentDb, 'integrationCredential' | 'integrationTouch'>;
  config: IntegrationConfig;
  keks: readonly Kek[];
  fetchImpl?: FetchLike;
  now: () => Date;
  /** The task's cancellation; every request also has its own timeout. */
  signal?: AbortSignal;
}

/**
 * Returns a valid access token, refreshing (and re-sealing) it when it
 * expires within a minute. A revoked grant deletes the stored tokens.
 */
async function accessToken(
  deps: IntegrationDeps,
  userId: string,
  provider: IntegrationProvider,
): Promise<{ token: string; integrationId: string }> {
  const row = await deps.db.integrationCredential(userId, provider);
  if (!row) throw new IntegrationError('not_connected');
  const tokens = openTokens(deps.keks, userId, provider, row);
  const now = deps.now();
  const fresh = row.access_expires_at && new Date(row.access_expires_at).getTime() > now.getTime();
  if (fresh) return { token: tokens.a, integrationId: row.integration_id };
  if (!tokens.r) {
    await deps.db.integrationTouch(row.integration_id, null, 'access expired', true);
    throw new IntegrationError('revoked');
  }
  const client = clientFor(deps.config, provider);
  try {
    const next = await tokenRequest(
      deps.fetchImpl ?? fetch,
      provider,
      {
        grant_type: 'refresh_token',
        refresh_token: tokens.r,
        client_id: client.clientId,
        client_secret: client.clientSecret,
        ...(provider === 'microsoft_mail'
          ? { scope: INTEGRATION_SPECS[provider].scopes.join(' ') }
          : {}),
      },
      tokens.r,
      now,
      deps.signal,
    );
    const kek = deps.keks[0];
    if (!kek) throw new IntegrationError('not_configured');
    await deps.db.integrationTouch(
      row.integration_id,
      sealTokens(kek, userId, provider, next),
      null,
      false,
    );
    return { token: next.accessToken, integrationId: row.integration_id };
  } catch (e) {
    if (e instanceof IntegrationError && e.code === 'revoked') {
      await deps.db.integrationTouch(row.integration_id, null, 'access revoked', true);
    }
    throw e;
  }
}

async function getJson<T>(
  fetchImpl: FetchLike,
  url: string,
  token: string,
  schema: z.ZodType<T>,
  signal?: AbortSignal,
): Promise<T> {
  const bounded = requestSignal(signal);
  let res: Response;
  try {
    res = await fetchImpl(url, {
      method: 'GET',
      headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
      signal: bounded,
    });
  } catch {
    throw new IntegrationError('network');
  }
  if (res.status === 401) throw new IntegrationError('revoked', 401);
  if (!res.ok) throw new IntegrationError('provider_error', res.status);
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    throw new IntegrationError(bounded.aborted ? 'network' : 'invalid_response');
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new IntegrationError('invalid_response');
  return parsed.data;
}

const str = (v: unknown, max: number): string =>
  typeof v === 'string'
    ? [...v.slice(0, max)].map((c) => (c.charCodeAt(0) < 32 ? ' ' : c)).join('')
    : '';

/** Wraps a provider call: records use or error on the integration row. */
async function withToken<T>(
  deps: IntegrationDeps,
  userId: string,
  provider: IntegrationProvider,
  fn: (token: string) => Promise<T>,
): Promise<T> {
  const { token, integrationId } = await accessToken(deps, userId, provider);
  try {
    const out = await fn(token);
    await deps.db.integrationTouch(integrationId, null, null, false);
    return out;
  } catch (e) {
    const code = e instanceof IntegrationError ? e.code : 'provider_error';
    await deps.db.integrationTouch(integrationId, null, code, code === 'revoked').catch(() => {});
    throw e;
  }
}

/** Calendar events from now for `days` days (Calendar Reader skill). */
export function listCalendarEvents(
  deps: IntegrationDeps,
  userId: string,
  days: number,
): Promise<CalendarEvent[]> {
  return withToken(deps, userId, 'google_calendar', async (token) => {
    const now = deps.now();
    const params = new URLSearchParams({
      timeMin: now.toISOString(),
      timeMax: new Date(now.getTime() + days * 86_400_000).toISOString(),
      singleEvents: 'true',
      orderBy: 'startTime',
      maxResults: '20',
      // Only what the skill shows: no attendees, descriptions or links.
      fields: 'items(summary,start,end,location,status)',
    });
    const json = await getJson(
      deps.fetchImpl ?? fetch,
      `https://www.googleapis.com/calendar/v3/calendars/primary/events?${params}`,
      token,
      CalendarResponseSchema,
      deps.signal,
    );
    return (json.items ?? [])
      .filter((i) => i.status !== 'cancelled')
      .map((i) => {
        const start = i.start ?? {};
        const end = i.end ?? {};
        return {
          title: str(i.summary, 200) || '(untitled)',
          start: str(start.dateTime ?? start.date, 40),
          end: str(end.dateTime ?? end.date, 40),
          allDay: typeof start.date === 'string' && !start.dateTime,
          location: str(i.location, 120) || null,
        };
      });
  });
}

/** Recent inbox mail metadata (Mail Guardian skill). No bodies, no previews. */
export function listRecentMail(
  deps: IntegrationDeps,
  userId: string,
  limit: number,
  unreadOnly: boolean,
): Promise<MailSummary[]> {
  return withToken(deps, userId, 'microsoft_mail', async (token) => {
    const params = new URLSearchParams({
      $select: 'subject,from,receivedDateTime,isRead,importance',
      $orderby: 'receivedDateTime desc',
      $top: String(Math.min(50, limit)),
    });
    // Unread is filtered by Graph, not locally, so older unread mail is not cut off by
    // $top. Graph needs the $orderby property in $filter too (and first).
    if (unreadOnly)
      params.set('$filter', 'receivedDateTime ge 1900-01-01T00:00:00Z and isRead eq false');
    const json = await getJson(
      deps.fetchImpl ?? fetch,
      `https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages?${params}`,
      token,
      MailResponseSchema,
      deps.signal,
    );
    return (json.value ?? [])
      .map((m) => {
        const from = m.from?.emailAddress;
        const address = from?.address ?? '';
        return {
          subject: str(m.subject, 200) || '(no subject)',
          fromName: str(from?.name, 80) || null,
          // Domain only: the full address is personal data the pet does not need.
          fromDomain: address.includes('@') ? str(address.split('@').pop(), 80) : null,
          receivedAt: str(m.receivedDateTime, 40),
          unread: m.isRead === false,
          important: m.importance === 'high',
        };
      })
      .filter((m) => !unreadOnly || m.unread)
      .slice(0, limit);
  });
}

/** Best-effort revocation at the provider when the user disconnects. */
export async function revokeAtProvider(
  deps: Omit<IntegrationDeps, 'now'>,
  userId: string,
  provider: IntegrationProvider,
): Promise<boolean> {
  if (provider !== 'google_calendar') return false; // Microsoft has no token revocation endpoint
  const row = await deps.db.integrationCredential(userId, provider);
  if (!row) return false;
  const tokens = openTokens(deps.keks, userId, provider, row);
  try {
    const res = await (deps.fetchImpl ?? fetch)('https://oauth2.googleapis.com/revoke', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token: tokens.r ?? tokens.a }).toString(),
      signal: requestSignal(),
    });
    return res.ok;
  } catch {
    return false;
  }
}
