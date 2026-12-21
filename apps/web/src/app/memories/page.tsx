import Link from 'next/link';
import { Card } from '@/components/ui';
import { getTranslator } from '@/lib/i18n/server';
import { loadPetContext } from '@/lib/pet/context';
import { MemoriesManager } from './MemoriesManager';

export const dynamic = 'force-dynamic';

export default async function MemoriesPage() {
  const { locale, t } = await getTranslator();
  const ctx = await loadPetContext();
  if (ctx.kind === 'unconfigured') {
    return (
      <Card className="mt-12">
        <p>{t('auth.notConfigured')}</p>
      </Card>
    );
  }
  if (!ctx.pet) {
    return (
      <Card className="mt-12">
        <p className="mb-2">{t('chat.noPet')}</p>
        <Link className="underline" href="/pet">
          {t('nav.pet')}
        </Link>
      </Card>
    );
  }
  return (
    <div className="flex flex-col gap-6 pt-8">
      <h1 className="text-3xl font-semibold">{t('memories.title')}</h1>
      <p className="text-[var(--color-muted)]">{t('memories.intro', { name: ctx.pet.name })}</p>
      <MemoriesManager locale={locale} petId={ctx.pet.id} petName={ctx.pet.name} />
    </div>
  );
}
