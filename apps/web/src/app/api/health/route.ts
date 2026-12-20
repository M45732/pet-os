import { systemClock } from '@pet-agent/core';
import { health } from '@/lib/api/billing-handlers';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';

export const dynamic = 'force-dynamic';

/** Liveness and database check for uptime monitoring (docs/MONITORING.md). */
export function GET() {
  const db = createSupabaseAdminClient();
  return health({
    clock: systemClock,
    version: process.env.NEXT_PUBLIC_APP_VERSION ?? process.env.VERCEL_GIT_COMMIT_SHA ?? 'dev',
    pingDb: db
      ? async () => {
          const { error } = await db.from('billing_config').select('id').limit(1);
          return !error;
        }
      : null,
  });
}
