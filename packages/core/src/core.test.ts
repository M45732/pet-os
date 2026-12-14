import { describe, expect, it } from 'vitest';
import {
  asUserId,
  buildDataExport,
  checkMinimumAge,
  fixedClock,
  planProfileUpdate,
  stableStringify,
} from './index';

describe('checkMinimumAge', () => {
  const now = new Date('2026-12-14T00:00:00Z');
  it('accepts users clearly over 16', () => {
    expect(checkMinimumAge(2009, now).ok).toBe(true);
  });
  it('rejects the ambiguous year and younger (conservative)', () => {
    expect(checkMinimumAge(2010, now)).toMatchObject({ ok: false, error: { code: 'too_young' } });
    expect(checkMinimumAge(2020, now).ok).toBe(false);
  });
  it('rejects future years', () => {
    expect(checkMinimumAge(2030, now)).toMatchObject({
      ok: false,
      error: { code: 'invalid_birth_year' },
    });
  });
});

describe('planProfileUpdate', () => {
  const clock = fixedClock('2026-12-14T00:00:00Z');
  it('maps fields to columns', () => {
    expect(planProfileUpdate({ displayName: 'Mo', locale: 'de' }, clock)).toEqual({
      ok: true,
      value: { display_name: 'Mo', locale: 'de' },
    });
  });
  it('passes null through to clear optional fields', () => {
    expect(planProfileUpdate({ displayName: null, birthYear: null }, clock)).toEqual({
      ok: true,
      value: { display_name: null, birth_year: null },
    });
  });
  it('enforces the age gate', () => {
    expect(planProfileUpdate({ birthYear: 2015 }, clock).ok).toBe(false);
  });
});

describe('stableStringify', () => {
  it('is independent of key order and drops undefined', () => {
    expect(stableStringify({ b: 1, a: { d: [1, { y: 2, x: 1 }], c: undefined } })).toBe(
      stableStringify({ a: { d: [1, { x: 1, y: 2 }] }, b: 1 }),
    );
  });
});

describe('asUserId', () => {
  it('rejects non-uuids', () => {
    expect(() => asUserId('nope')).toThrow();
  });
});

describe('buildDataExport', () => {
  it('maps rows to the export format', () => {
    const out = buildDataExport({
      user: { id: '0b0e7c3e-5d1f-4a43-9a6c-1f3a3f3b2a11', email: 'a@example.org', createdAt: null },
      profile: {
        id: '0b0e7c3e-5d1f-4a43-9a6c-1f3a3f3b2a11',
        display_name: null,
        locale: 'de',
        birth_year: 1990,
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
      },
      privacyPreferences: [],
      auditLogs: [
        {
          id: 'x',
          action: 'profile.update',
          target_type: null,
          target_id: null,
          metadata: null,
          created_at: 't',
        },
      ],
      exportedAt: new Date('2026-12-14T00:00:00Z'),
    });
    expect(out.profile?.locale).toBe('de');
    expect(out.auditLogs[0]?.metadata).toEqual({});
    expect(out.exportedAt).toBe('2026-12-14T00:00:00.000Z');
  });
});
