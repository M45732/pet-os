import { describe, expect, it } from 'vitest';
import { createRateLimiter } from './rate-limit';

describe('createRateLimiter', () => {
  it('allows up to the limit per window', () => {
    let t = 0;
    const allow = createRateLimiter(2, 1000, () => t);
    expect([allow('a'), allow('a'), allow('a')]).toEqual([true, true, false]);
    expect(allow('b')).toBe(true);
    t = 1000;
    expect(allow('a')).toBe(true);
  });

  it('keeps at most maxKeys keys under a flood of fresh keys', () => {
    const t = 0;
    const allow = createRateLimiter(2, 60_000, () => t, 100);
    for (let i = 0; i < 1000; i++) allow(`k${i}`);
    // The newest keys still count; the map never grew past the cap.
    expect([allow('k999'), allow('k999')]).toEqual([true, false]);
    expect(allow('k0')).toBe(true);
  });
});
