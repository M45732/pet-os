import { catalogues, LOCALES } from '@pet-agent/i18n';
import { describe, expect, it } from 'vitest';
import { offlinePage } from './offline-page';

describe('offlinePage', () => {
  it('carries the catalogue texts of every language and loads nothing else', () => {
    const html = offlinePage();
    for (const locale of LOCALES) {
      expect(html).toContain(catalogues[locale].offline.body);
      expect(html).toContain(catalogues[locale].offline.reload);
    }
    expect(html).not.toMatch(/\ssrc=|<link|https?:/);
  });
});
