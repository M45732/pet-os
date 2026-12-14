import { describe, expect, it } from 'vitest';
import { catalogues, createTranslator, negotiateLocale } from './index';

function keys(obj: object, prefix = ''): string[] {
  return Object.entries(obj).flatMap(([k, v]) =>
    typeof v === 'string' ? [`${prefix}${k}`] : keys(v as object, `${prefix}${k}.`),
  );
}

describe('catalogues', () => {
  it('de and en have identical keys', () => {
    expect(keys(catalogues.de).sort()).toEqual(keys(catalogues.en).sort());
  });
  it('have no empty strings', () => {
    for (const cat of Object.values(catalogues)) {
      for (const k of keys(cat)) {
        const value = k
          .split('.')
          .reduce<unknown>((n, p) => (n as Record<string, unknown>)[p], cat);
        expect(value, k).not.toBe('');
      }
    }
  });
  it('use the same placeholders in both languages', () => {
    const placeholders = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort();
    for (const k of keys(catalogues.en)) {
      const get = (c: object) =>
        k.split('.').reduce<unknown>((n, p) => (n as Record<string, unknown>)[p], c) as string;
      expect(placeholders(get(catalogues.de)), k).toEqual(placeholders(get(catalogues.en)));
    }
  });
});

describe('createTranslator', () => {
  it('translates and interpolates', () => {
    expect(createTranslator('de')('auth.codeSent', { email: 'a@b.c' })).toBe(
      'Wir haben einen 6-stelligen Code an a@b.c geschickt.',
    );
  });
  it('keeps unknown placeholders', () => {
    expect(createTranslator('en')('errors.tooYoung')).toContain('{age}');
  });
});

describe('negotiateLocale', () => {
  it('honours q-values', () => {
    expect(negotiateLocale('en;q=0.5,de-DE;q=0.9')).toBe('de');
  });
  it('accepts device locale lists', () => {
    expect(negotiateLocale(['fr-FR', 'de-AT'])).toBe('de');
  });
  it('falls back to English', () => {
    expect(negotiateLocale('fr')).toBe('en');
    expect(negotiateLocale(null)).toBe('en');
  });
});
