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
  return { status: 'ok' as const, client, user: data.user };
}
