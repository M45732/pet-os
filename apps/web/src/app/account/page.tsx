import { MINIMUM_AGE } from '@pet-agent/protocol';
import { redirect } from 'next/navigation';
import { Card } from '@/components/ui';
import { getTranslator } from '@/lib/i18n/server';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { AccountForms } from './AccountForms';

export const dynamic = 'force-dynamic';

export default async function AccountPage() {
  const { locale, t } = await getTranslator();
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return (
      <Card className="mt-12">
        <p>{t('auth.notConfigured')}</p>
      </Card>
    );
  }
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect('/login');

  // Read under RLS as the user (docs/ARCHITECTURE.md §3).
  const { data: profile, error: profileError } = await supabase
    .from('profiles')
    .select('*')
    .eq('id', user.id)
    .maybeSingle();
  // Never render the editable form from empty defaults after a failed read:
  // saving it would overwrite stored values (Codex review on PR #2).
  if (profileError) {
    return (
      <Card className="mt-12">
        <p role="alert">{t('errors.generic')}</p>
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-6 pt-8">
      <div className="flex items-center justify-between">
        <h1 className="text-3xl font-semibold">{t('account.title')}</h1>
        <form action="/auth/signout" method="post">
          <button className="text-sm underline">{t('nav.signOut')}</button>
        </form>
      </div>
      <p className="text-sm text-[var(--color-muted)]">{user.email}</p>
      <AccountForms
        locale={locale}
        minimumAge={MINIMUM_AGE}
        initial={{
          displayName: profile?.display_name ?? '',
          birthYear: profile?.birth_year ?? null,
          locale: profile?.locale ?? locale,
        }}
      />
    </div>
  );
}
