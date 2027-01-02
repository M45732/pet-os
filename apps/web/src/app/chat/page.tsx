import Link from 'next/link';
import { Card } from '@/components/ui';
import { getTranslator } from '@/lib/i18n/server';
import { loadPetContext } from '@/lib/pet/context';
import { ChatPanel } from './ChatPanel';
import { KeyboardSpace } from './KeyboardSpace';

export const dynamic = 'force-dynamic';

export default async function ChatPage() {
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
    <div className="chat-page flex flex-col gap-3 lg:gap-6 lg:pt-8">
      <KeyboardSpace />
      <h1 className="text-xl font-semibold lg:text-3xl">
        {t('chat.title', { name: ctx.pet.name })}
      </h1>
      <ChatPanel
        locale={locale}
        petId={ctx.pet.id}
        petName={ctx.pet.name}
        supabaseUrl={ctx.env.NEXT_PUBLIC_SUPABASE_URL}
        supabaseAnonKey={ctx.env.NEXT_PUBLIC_SUPABASE_ANON_KEY}
      />
    </div>
  );
}
