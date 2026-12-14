import { isLocale } from '@pet-agent/i18n';
import { NextResponse } from 'next/server';
import { LOCALE_COOKIE } from '@/lib/i18n/server';

/** POST form target of the language switch: stores the locale and goes back. */
export async function POST(request: Request) {
  const form = await request.formData();
  const locale = form.get('locale');
  const referer = request.headers.get('referer');
  const target = referer && new URL(referer).origin === new URL(request.url).origin ? referer : '/';
  const res = NextResponse.redirect(new URL(target, request.url), 303);
  if (isLocale(locale)) {
    res.cookies.set(LOCALE_COOKIE, locale, {
      path: '/',
      maxAge: 60 * 60 * 24 * 365,
      sameSite: 'lax',
    });
  }
  return res;
}
