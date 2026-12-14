import { describe, expect, it } from 'vitest';
import {
  DataExportSchema,
  DeleteAccountCommandSchema,
  EventEnvelopeSchema,
  UpdateProfileCommandSchema,
} from './index';

const uuid = '0b0e7c3e-5d1f-4a43-9a6c-1f3a3f3b2a11';

describe('UpdateProfileCommandSchema', () => {
  it('accepts a partial update and trims the name', () => {
    expect(UpdateProfileCommandSchema.parse({ displayName: '  Mo  ' })).toEqual({
      displayName: 'Mo',
    });
  });
  it('accepts null to clear optional fields', () => {
    expect(UpdateProfileCommandSchema.parse({ displayName: null, birthYear: null })).toEqual({
      displayName: null,
      birthYear: null,
    });
  });
  it('rejects an empty body', () => {
    expect(UpdateProfileCommandSchema.safeParse({}).success).toBe(false);
  });
  it('rejects unknown fields (no user_id smuggling)', () => {
    expect(UpdateProfileCommandSchema.safeParse({ locale: 'de', userId: uuid }).success).toBe(
      false,
    );
  });
  it('rejects control characters and unsupported locales', () => {
    expect(UpdateProfileCommandSchema.safeParse({ displayName: 'a\u0007' }).success).toBe(false);
    expect(UpdateProfileCommandSchema.safeParse({ locale: 'fr' }).success).toBe(false);
  });
});

describe('DeleteAccountCommandSchema', () => {
  it('requires the exact confirmation word', () => {
    expect(DeleteAccountCommandSchema.safeParse({ confirm: 'DELETE' }).success).toBe(true);
    expect(DeleteAccountCommandSchema.safeParse({ confirm: 'delete' }).success).toBe(false);
  });
});

describe('EventEnvelopeSchema', () => {
  const base = {
    eventId: uuid,
    type: 'pet.fed',
    schemaVersion: 1,
    occurredAt: '2026-12-14T12:00:00Z',
    userId: uuid,
    petId: null,
    deviceId: null,
    runtimeId: null,
    source: 'server',
    payload: {},
    correlationId: uuid,
    idempotencyKey: null,
    sensitivity: 'low',
  };
  it('accepts a valid envelope', () => {
    expect(EventEnvelopeSchema.safeParse(base).success).toBe(true);
  });
  it('rejects malformed event types', () => {
    expect(EventEnvelopeSchema.safeParse({ ...base, type: 'PetFed' }).success).toBe(false);
    expect(EventEnvelopeSchema.safeParse({ ...base, type: 'pet' }).success).toBe(false);
  });
});

describe('DataExportSchema', () => {
  it('accepts an export without profile', () => {
    const r = DataExportSchema.safeParse({
      format: 'pet-agent.export',
      formatVersion: 1,
      exportedAt: '2026-12-14T12:00:00Z',
      user: { id: uuid, email: null, createdAt: null },
      profile: null,
      privacyPreferences: [],
      auditLogs: [],
    });
    expect(r.success).toBe(true);
  });
});
