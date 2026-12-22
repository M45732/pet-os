import { Card } from '@/components/ui';
import { getTranslator } from '@/lib/i18n/server';
import { loadPetContext } from '@/lib/pet/context';
import { FriendsManager } from './FriendsManager';

export const dynamic = 'force-dynamic';

/** Friends, visits and play dates (phase 10, ADR 0024). Opt-in. */
export default async function FriendsPage() {
  const { locale, t } = await getTranslator();
  const ctx = await loadPetContext();
  if (ctx.kind === 'unconfigured') {
    return (
      <Card className="mt-12">
        <p>{t('auth.notConfigured')}</p>
      </Card>
    );
  }
  return (
    <div className="flex flex-col gap-6 pt-8">
      <h1 className="text-3xl font-semibold">{t('social.title')}</h1>
      <p className="text-[var(--color-muted)]">{t('social.intro')}</p>
      <FriendsManager locale={locale} petName={ctx.pet?.name ?? null} />
    </div>
  );
}
