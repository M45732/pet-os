import { ApiClientError } from '@pet-agent/api-client';
import type { MessageKey, Translator } from '@pet-agent/i18n';
import { SocialRefusalSchema } from '@pet-agent/protocol';

/** User-facing text for a failed social command (phase 10). */
export function socialErrorText(t: Translator, err: unknown, petName: string): string {
  if (err instanceof ApiClientError) {
    const refusal = SocialRefusalSchema.safeParse(err.message);
    if (err.code === 'conflict' && refusal.success) {
      return t(`social.refusals.${refusal.data}` as MessageKey, { name: petName });
    }
    if (err.code === 'unauthorized') return t('errors.unauthorized');
    if (err.code === 'rate_limited') return t('errors.rateLimited');
  }
  return t('errors.generic');
}
