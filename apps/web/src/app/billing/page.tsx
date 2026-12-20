import { Card } from '@/components/ui';
import { getTranslator } from '@/lib/i18n/server';
import { loadPetContext } from '@/lib/pet/context';
import { BillingManager } from './BillingManager';

export const dynamic = 'force-dynamic';

/** Plan, limits and subscription management (phase 9, ADR 0023). */
export default async function BillingPage({
  searchParams,
}: {
  searchParams: Promise<{ checkout?: string }>;
}) {
  const { locale, t } = await getTranslator();
  const ctx = await loadPetContext();
  if (ctx.kind === 'unconfigured') {
    return (
      <Card className="mt-12">
        <p>{t('auth.notConfigured')}</p>
      </Card>
    );
  }
  const { checkout } = await searchParams;
  return (
    <div className="flex flex-col gap-6 pt-8">
      <h1 className="text-3xl font-semibold">{t('billing.title')}</h1>
      <p className="text-[var(--color-muted)]">{t('billing.intro')}</p>
      <BillingManager
        locale={locale}
        checkout={checkout === 'done' || checkout === 'cancelled' ? checkout : null}
      />
    </div>
  );
}
