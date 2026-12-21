import { NextResponse } from 'next/server';
import { createSupabaseServerClient } from '@/lib/supabase/server';

export async function POST(request: Request) {
  const supabase = await createSupabaseServerClient();
  // `?scope=local` ends only this browser's session (used after the device was unpaired).
  const local = new URL(request.url).searchParams.get('scope') === 'local';
  await supabase?.auth.signOut(local ? { scope: 'local' } : undefined);
  return NextResponse.redirect(new URL('/', request.url), 303);
}
