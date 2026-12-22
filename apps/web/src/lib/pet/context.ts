import { redirect } from 'next/navigation';
import { getPublicEnv, type PublicEnv } from '@/lib/env';
import { createSupabaseServerClient } from '@/lib/supabase/server';

export type PetContext =
  | { kind: 'unconfigured' }
  | {
      kind: 'ready';
      userId: string;
      env: PublicEnv;
      pet: { id: string; name: string } | null;
    };

/** Signed-in user and their pet, read under RLS. Redirects to /login without a session. */
export async function loadPetContext(): Promise<PetContext> {
  const env = getPublicEnv();
  const supabase = await createSupabaseServerClient();
  if (!supabase || !env) return { kind: 'unconfigured' };
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect('/login');
  const { data: pet } = await supabase
    .from('pets')
    .select('id, name')
    .eq('user_id', user.id)
    .maybeSingle();
  return { kind: 'ready', userId: user.id, env, pet: pet ?? null };
}
