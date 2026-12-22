import Link from 'next/link';
import { Card } from '@/components/ui';
import { getTranslator } from '@/lib/i18n/server';
import { loadPetContext } from '@/lib/pet/context';
import { SkillsManager } from './SkillsManager';

export const dynamic = 'force-dynamic';

export default async function SkillsPage({
  searchParams,
}: {
  searchParams: Promise<{ connected?: string; error?: string }>;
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
  const params = await searchParams;
  return (
    <div className="flex flex-col gap-6 pt-8">
      <h1 className="text-3xl font-semibold">{t('skills.title')}</h1>
      <p className="text-[var(--color-muted)]">{t('skills.intro', { name: ctx.pet.name })}</p>
      <SkillsManager
        locale={locale}
        petName={ctx.pet.name}
        connected={params.connected ?? null}
        error={params.error ?? null}
      />
    </div>
  );
}
