import { describe, expect, it } from 'vitest';
import { hasWebSessionProof, WEB_SESSION_COOKIE, webSessionProof } from './web-session';

const session = '5e550000-0000-4000-8000-0000000000e1';
const other = '5e550000-0000-4000-8000-0000000000e2';
const req = (value?: string) =>
  new Request('https://x.test/', {
    headers: value === undefined ? {} : { cookie: `a=1; ${WEB_SESSION_COOKIE}=${value}; b=2` },
  });

describe('web session proof', () => {
  it('accepts the proof of the same session and secret only', () => {
    const value = webSessionProof(session, 's1');
    expect(hasWebSessionProof(req(value), session, 's1')).toBe(true);
    expect(hasWebSessionProof(req(value), other, 's1')).toBe(false);
    expect(hasWebSessionProof(req(value), session, 's2')).toBe(false);
  });
  it('refuses missing, empty and malformed proofs and a missing secret', () => {
    for (const r of [req(), req(''), req('web'), req(session)])
      expect(hasWebSessionProof(r, session, 's1')).toBe(false);
    expect(hasWebSessionProof(req(webSessionProof(session, '')), session, undefined)).toBe(false);
  });
});
