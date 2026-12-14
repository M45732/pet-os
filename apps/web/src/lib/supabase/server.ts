import 'server-only';
import { createServerClient } from '@supabase/ssr';
import type { Database } from '@pet-agent/database';
import { cookies } from 'next/headers';
import { getPublicEnv } from '../env';

/** Supabase client bound to the request's cookies; queries run under RLS as the user. */
export async function createSupabaseServerClient() {
  const env = getPublicEnv();
  if (!env) return null;
  const cookieStore = await cookies();
  return createServerClient<Database>(
    env.NEXT_PUBLIC_SUPABASE_URL,
    env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    {
      cookies: {
        getAll: () => cookieStore.getAll(),
        setAll: (toSet) => {
          try {
            for (const { name, value, options } of toSet) cookieStore.set(name, value, options);
          } catch {
            // Called from a Server Component: cookies are read-only there; proxy.ts refreshes them.
          }
        },
      },
    },
  );
}
