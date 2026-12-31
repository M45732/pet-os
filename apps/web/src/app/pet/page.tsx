import { evaluatePet, petRecordFromRows } from '@pet-agent/core';
import type { PetView } from '@pet-agent/protocol';
import { redirect } from 'next/navigation';
import { InstallCard } from '@/components/InstallCard';
import { Card } from '@/components/ui';
import { getPublicEnv } from '@/lib/env';
import { getTranslator } from '@/lib/i18n/server';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { PetHome } from './PetHome';

export const dynamic = 'force-dynamic';

export default async function PetPage() {
  const { locale, t } = await getTranslator();
  const env = getPublicEnv();
  const supabase = await createSupabaseServerClient();
  if (!supabase || !env) {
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

  // Read under RLS as the user and evaluate lazily (docs/LIFE_ENGINE.md); no write here.
  // pets and pet_states are separate reads: retry when a command committed in between.
  let initial: PetView | null = null;
  let failed = true;
  for (let attempt = 0; attempt < 3 && failed; attempt++) {
    const { data: pet, error } = await supabase
      .from('pets')
      .select('*')
      .eq('user_id', user.id)
      .maybeSingle();
    if (error) break;
    if (!pet) {
      failed = false;
      break;
    }
    const [state, activities] = await Promise.all([
      supabase
        .from('pet_states')
        .select('pet_id, state_version, state')
        .eq('pet_id', pet.id)
        .single(),
      supabase
        .from('pet_activities')
        .select('kind, source, started_at, ended_at')
        .eq('pet_id', pet.id)
        .order('started_at', { ascending: false })
        .limit(20),
    ]);
    if (state.error || activities.error) break;
    if (state.data.state_version !== pet.state_version) continue;
    initial = evaluatePet(petRecordFromRows(pet, state.data, activities.data), new Date());
    failed = false;
  }
  if (failed) {
    return (
      <Card className="mt-12">
        <p role="alert">{t('errors.generic')}</p>
      </Card>
    );
  }
  return (
    <>
      <InstallCard locale={locale} />
      <PetHome
        locale={locale}
        userId={user.id}
        initial={initial}
        supabaseUrl={env.NEXT_PUBLIC_SUPABASE_URL}
        supabaseAnonKey={env.NEXT_PUBLIC_SUPABASE_ANON_KEY}
      />
    </>
  );
}
