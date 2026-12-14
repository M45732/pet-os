import { de } from './messages/de';
import { en } from './messages/en';
import type { MessageKey, Messages } from './types';

export type { MessageKey, Messages } from './types';

export const LOCALES = ['de', 'en'] as const;
export type AppLocale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: AppLocale = 'en';

export const catalogues: Record<AppLocale, Messages> = { de, en };

export function isLocale(value: unknown): value is AppLocale {
  return typeof value === 'string' && (LOCALES as readonly string[]).includes(value);
}

/**
 * Picks the best supported locale from an Accept-Language header or a list of
 * device locales (e.g. "de-DE,de;q=0.9,en;q=0.8" or ["de-AT", "en-US"]).
 */
export function negotiateLocale(input: string | readonly string[] | null | undefined): AppLocale {
  if (!input) return DEFAULT_LOCALE;
  const tags =
    typeof input === 'string'
      ? input
          .split(',')
          .map((part) => {
            const [tag = '', ...params] = part.trim().split(';');
            const q = params.find((p) => p.trim().startsWith('q='));
            return { tag, q: q ? Number(q.trim().slice(2)) : 1 };
          })
          .filter((t) => t.tag && !Number.isNaN(t.q))
          .sort((a, b) => b.q - a.q)
          .map((t) => t.tag)
      : [...input];
  for (const tag of tags) {
    const base = tag.toLowerCase().split('-')[0];
    if (isLocale(base)) return base;
  }
  return DEFAULT_LOCALE;
}

function lookup(messages: Messages, key: string): string | undefined {
  let node: unknown = messages;
  for (const part of key.split('.')) {
    if (node === null || typeof node !== 'object') return undefined;
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === 'string' ? node : undefined;
}

export type Translator = (key: MessageKey, params?: Record<string, string | number>) => string;

/** Returns `t(key, params)`; falls back to English, then to the key itself. */
export function createTranslator(locale: AppLocale): Translator {
  const messages = catalogues[locale];
  return (key, params) => {
    const template = lookup(messages, key) ?? lookup(en, key) ?? key;
    if (!params) return template;
    return template.replace(/\{(\w+)\}/g, (match, name: string) =>
      name in params ? String(params[name]) : match,
    );
  };
}
