import 'server-only';
import { createClient } from '@supabase/supabase-js';
import type { Database } from '@pet-agent/database';
import { getPublicEnv } from '../env';

/**
 * Service-role client: bypasses RLS. Use only in route handlers after the user has
 * been authenticated, and always pass that user's id explicitly (docs/SECURITY_MODEL.md).
 */
export function createSupabaseAdminClient() {
  const env = getPublicEnv();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!env || !key) return null;
  return createClient<Database>(env.NEXT_PUBLIC_SUPABASE_URL, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
