import { NextResponse } from 'next/server';
import {
  WEB_SESSION_COOKIE,
  WEB_SESSION_COOKIE_PATH,
  webSessionProof,
} from '@/lib/auth/web-session';
import { sessionIdOf } from '@/lib/supabase/request';
import { createSupabaseServerClient } from '@/lib/supabase/server';

/** Magic-link landing: exchanges the one-time code for a session cookie. */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get('code');
  if (code) {
    const supabase = await createSupabaseServerClient();
    const result = await supabase?.auth.exchangeCodeForSession(code);
    if (result && !result.error) {
      const response = NextResponse.redirect(new URL('/pet', url.origin));
      const sessionId = sessionIdOf(result.data.session.access_token);
      const secret = process.env.SUPABASE_SERVICE_ROLE_KEY;
      if (sessionId && secret) {
        response.cookies.set(WEB_SESSION_COOKIE, webSessionProof(sessionId, secret), {
          httpOnly: true,
          secure: url.protocol === 'https:',
          sameSite: 'strict',
          path: WEB_SESSION_COOKIE_PATH,
          maxAge: 60 * 60 * 24 * 400,
        });
      }
      return response;
    }
  }
  return NextResponse.redirect(new URL('/login', url.origin));
}
