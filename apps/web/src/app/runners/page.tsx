import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { Card } from '@/components/ui';
import { getTranslator } from '@/lib/i18n/server';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { RunnersManager } from './RunnersManager';

export const dynamic = 'force-dynamic';

/** The URL a runner should talk to: the configured site URL, else this request's origin. */
async function serverUrl(): Promise<string> {
  const configured = process.env.NEXT_PUBLIC_SITE_URL;
  if (configured) return configured.replace(/\/$/, '');
  const h = await headers();
  const host = h.get('host') ?? 'localhost:3000';
  const proto = h.get('x-forwarded-proto') ?? (host.startsWith('localhost') ? 'http' : 'https');
  return `${proto}://${host}`;
}

export default async function RunnersPage() {
  const { locale, t } = await getTranslator();
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return (
      <Card className="mt-12">
        <p>{t('auth.notConfigured')}</p>
      </Card>
    );
  }
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect('/login');

  return (
    <div className="flex flex-col gap-6 pt-8">
      <h1 className="text-3xl font-semibold">{t('runners.title')}</h1>
      <p className="text-[var(--color-muted)]">{t('runners.intro')}</p>
      <RunnersManager locale={locale} serverUrl={await serverUrl()} />
    </div>
  );
}
