import Link from 'next/link';
import { Card } from '@/components/ui';
import { getTranslator } from '@/lib/i18n/server';

export default async function LandingPage() {
  const { t } = await getTranslator();
  return (
    <div className="flex flex-col gap-8 pt-12">
      <p className="text-sm uppercase tracking-widest text-[var(--color-muted)]">
        {t('app.tagline')}
      </p>
      <h1 className="text-4xl font-bold sm:text-5xl">{t('landing.title')}</h1>
      <p className="max-w-2xl text-lg text-[var(--color-muted)]">{t('landing.body')}</p>
      <div>
        <Link
          href="/login"
          className="inline-block rounded-xl bg-[var(--color-accent)] px-5 py-3 font-medium text-[var(--color-accent-contrast)]"
        >
          {t('landing.cta')}
        </Link>
      </div>
      <Card>
        <p className="text-[var(--color-muted)]">{t('landing.comingSoon')}</p>
      </Card>
    </div>
  );
}
