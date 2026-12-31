import { Card } from '@/components/ui';
import { getTranslator } from '@/lib/i18n/server';
import { loadPetContext } from '@/lib/pet/context';
import { PcRemote } from './PcRemote';

export const dynamic = 'force-dynamic';

export default async function PcPage() {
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
      <h1 className="text-3xl font-semibold">{t('pcRemote.title')}</h1>
      <p className="text-[var(--color-muted)]">{t('pcRemote.intro')}</p>
      <PcRemote
        locale={locale}
        petId={ctx.pet?.id ?? null}
        supabaseUrl={ctx.env.NEXT_PUBLIC_SUPABASE_URL}
        supabaseAnonKey={ctx.env.NEXT_PUBLIC_SUPABASE_ANON_KEY}
      />
    </div>
  );
}
