import { createTranslator } from '@pet-agent/i18n';
import { describe, expect, it } from 'vitest';
import { failureKey, refusalKey } from './text';

describe('texts for PC commands', () => {
  it('finds a text for failures of the server, the PC and ChatGPT', () => {
    expect(failureKey('pc_lost')).toBe('pcRemote.failure.pc_lost');
    expect(failureKey('app_not_open')).toBe('desktop.pc.failure.app_not_open');
    expect(failureKey('limit')).toBe('desktop.ai.failure.limit');
    expect(createTranslator('de')(failureKey('not_understood'))).toContain('ChatGPT');
  });
  it('never shows an unknown name', () => {
    for (const name of [null, 'new_reason', 'constructor']) {
      expect(failureKey(name)).toBe('errors.generic');
      expect(refusalKey(name)).toBe('errors.generic');
    }
    expect(refusalKey('pc_busy')).toBe('pcRemote.error.pc_busy');
  });
});
