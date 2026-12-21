import { Card } from '@/components/ui';
import { getTranslator } from '@/lib/i18n/server';
import { loadPetContext } from '@/lib/pet/context';
import { AiSettingsPanel } from './AiSettingsPanel';

export const dynamic = 'force-dynamic';

export default async function AiSettingsPage() {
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
      <h1 className="text-3xl font-semibold">{t('ai.title')}</h1>
      <AiSettingsPanel locale={locale} petName={ctx.pet?.name ?? null} />
    </div>
  );
}
