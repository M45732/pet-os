import { ApiClientError } from '@pet-agent/api-client';
import type { MessageKey, Translator } from '@pet-agent/i18n';
import { ProgressRefusalSchema } from '@pet-agent/protocol';

/** User-facing text for a failed collection or adventure command (phase 8). */
export function progressErrorText(t: Translator, err: unknown, petName: string): string {
  if (err instanceof ApiClientError) {
    const refusal = ProgressRefusalSchema.safeParse(err.message);
    if (err.code === 'conflict' && refusal.success) {
      const section =
        refusal.data === 'not_owned' || refusal.data === 'wrong_slot' ? 'collection' : 'adventures';
      return t(`${section}.refusals.${refusal.data}` as MessageKey, { name: petName });
    }
    if (err.code === 'unauthorized') return t('errors.unauthorized');
    if (err.code === 'rate_limited') return t('errors.rateLimited');
  }
  return t('errors.generic');
}
