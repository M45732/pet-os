import { createTranslator, negotiateLocale } from '@pet-agent/i18n';
import { getLocales } from 'expo-localization';

export const locale = negotiateLocale(getLocales().map((l) => l.languageTag));
export const t = createTranslator(locale);
