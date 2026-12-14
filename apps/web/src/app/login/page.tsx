import { Card } from '@/components/ui';
import { getPublicEnv } from '@/lib/env';
import { getTranslator } from '@/lib/i18n/server';
import { LoginForm } from './LoginForm';

export const dynamic = 'force-dynamic';

export default async function LoginPage() {
  const { locale, t } = await getTranslator();
  const env = getPublicEnv();
  if (!env) {
    return (
      <Card className="mx-auto mt-12 max-w-md">
        <p>{t('auth.notConfigured')}</p>
      </Card>
    );
  }
  return (
    <LoginForm
      locale={locale}
      url={env.NEXT_PUBLIC_SUPABASE_URL}
      anonKey={env.NEXT_PUBLIC_SUPABASE_ANON_KEY}
    />
  );
}
