import { redirect } from 'next/navigation';
import { Card } from '@/components/ui';
import { getTranslator } from '@/lib/i18n/server';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { DevicesManager } from './DevicesManager';

export const dynamic = 'force-dynamic';

export default async function DevicesPage() {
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
      <h1 className="text-3xl font-semibold">{t('devices.title')}</h1>
      <p className="text-[var(--color-muted)]">{t('devices.intro')}</p>
      <DevicesManager locale={locale} userId={user.id} />
    </div>
  );
}
