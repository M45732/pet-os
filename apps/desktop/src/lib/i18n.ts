import { createTranslator, negotiateLocale, type MessageKey } from '@pet-agent/i18n';
import type { Status } from './bridge';

export const locale = negotiateLocale(navigator.languages);
export const t = createTranslator(locale);

export function statusText(status: Status | null): string {
  return status ? t(status.key as MessageKey, status.params) : '';
}
