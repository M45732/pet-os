import Link from 'next/link';
import { Card } from '@/components/ui';
import { getTranslator } from '@/lib/i18n/server';
import { loadPetContext } from '@/lib/pet/context';
import { CollectionManager } from './CollectionManager';

export const dynamic = 'force-dynamic';

/** Evolution, adventures, inventory, home and achievements (phase 8, ADR 0021). */
export default async function CollectionPage() {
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
      <h1 className="text-3xl font-semibold">{t('collection.title')}</h1>
      <p className="text-[var(--color-muted)]">{t('collection.intro')}</p>
      <CollectionManager
        locale={locale}
        petId={ctx.pet.id}
        petName={ctx.pet.name}
        supabaseUrl={ctx.env.NEXT_PUBLIC_SUPABASE_URL}
        supabaseAnonKey={ctx.env.NEXT_PUBLIC_SUPABASE_ANON_KEY}
      />
    </div>
  );
}
