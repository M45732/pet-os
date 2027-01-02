import {
  createTranslator,
  negotiateLocale,
  type AppLocale,
  type MessageKey,
  type Translator,
} from '@pet-agent/i18n';
import type { Status } from './bridge';
import type { DesktopSettings } from './settings';

/** Both follow the setting: read them when used, never keep a copy. */
export let locale: AppLocale = negotiateLocale(navigator.languages);
export let t: Translator = createTranslator(locale);

export function setLanguage(language: DesktopSettings['language']) {
  locale = language === 'system' ? negotiateLocale(navigator.languages) : language;
  t = createTranslator(locale);
}

export function statusText(status: Status | null): string {
  return status ? t(status.key as MessageKey, status.params) : '';
}
