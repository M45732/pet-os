import 'server-only';
import { createClient } from '@supabase/supabase-js';
import type { Database } from '@pet-agent/database';
import { getPublicEnv } from '../env';
import { createSupabaseServerClient } from './server';

/**
 * Resolves the caller: a Bearer token (mobile/desktop) or the session cookie (web).
 * Returns a client that runs under RLS as that user, plus the verified user.
 */
export async function getRequestAuth(request: Request) {
  const env = getPublicEnv();
  if (!env) return { status: 'unconfigured' as const };

  const header = request.headers.get('authorization');
  const bearer = header?.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : null;

  const client = bearer
    ? createClient<Database>(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
        auth: { persistSession: false, autoRefreshToken: false },
        global: { headers: { Authorization: `Bearer ${bearer}` } },
      })
    : await createSupabaseServerClient();
  if (!client) return { status: 'unconfigured' as const };

  // getUser() validates the JWT with Supabase Auth (never trust getSession() on the server).
  const { data, error } = bearer ? await client.auth.getUser(bearer) : await client.auth.getUser();
  if (error || !data.user) return { status: 'unauthenticated' as const };
  // The token was verified by getUser() above; read its session id for device pairing.
  const token = bearer ?? (await client.auth.getSession()).data.session?.access_token ?? null;
  return { status: 'ok' as const, client, user: data.user, sessionId: sessionIdOf(token) };
}

/** `session_id` claim of a (verified) Supabase access token, or null. */
export function sessionIdOf(token: string | null): string | null {
  const payload = token?.split('.')[1];
  if (!payload) return null;
  try {
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      session_id?: unknown;
    };
    const id = claims.session_id;
    return typeof id === 'string' && /^[0-9a-f-]{36}$/i.test(id) ? id : null;
  } catch {
    return null;
  }
}
