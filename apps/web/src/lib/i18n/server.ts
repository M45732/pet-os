import 'server-only';
import { createTranslator, isLocale, negotiateLocale, type AppLocale } from '@pet-agent/i18n';
import { cookies, headers } from 'next/headers';

export const LOCALE_COOKIE = 'locale';

export async function getLocale(): Promise<AppLocale> {
  const cookieLocale = (await cookies()).get(LOCALE_COOKIE)?.value;
  if (isLocale(cookieLocale)) return cookieLocale;
  return negotiateLocale((await headers()).get('accept-language'));
}

export async function getTranslator() {
  const locale = await getLocale();
  return { locale, t: createTranslator(locale) };
}
