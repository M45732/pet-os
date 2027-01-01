import { describe, expect, it } from 'vitest';
import {
  DataExportSchema,
  DeleteAccountCommandSchema,
  EventEnvelopeSchema,
  UpdateProfileCommandSchema,
  CreatePetCommandSchema,
  PetActionCommandSchema,
  PetNeedsSchema,
  HeartbeatCommandSchema,
  RegisterDeviceCommandSchema,
  UpdateDeviceCommandSchema,
  SocialCommandSchema,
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

describe('device protocol', () => {
  it('rejects control characters in device names and duplicate capabilities', () => {
    const base = {
      platform: 'web',
      name: 'Laptop',
      clientVersion: '0.1.0',
      protocolVersions: { min: 1, max: 1 },
      capabilities: ['render.pet'],
      secret: 'a'.repeat(43),
    };
    expect(RegisterDeviceCommandSchema.safeParse(base).success).toBe(true);
    expect(RegisterDeviceCommandSchema.safeParse({ ...base, name: 'a\u0007b' }).success).toBe(
      false,
    );
    expect(
      RegisterDeviceCommandSchema.safeParse({ ...base, capabilities: ['render.pet', 'render.pet'] })
        .success,
    ).toBe(false);
    expect(
      RegisterDeviceCommandSchema.safeParse({ ...base, protocolVersions: { min: 2, max: 1 } })
        .success,
    ).toBe(false);
  });
  it('heartbeats need a positive sequence number; updates need a field', () => {
    expect(
      HeartbeatCommandSchema.safeParse({
        seq: 0,
        foreground: true,
        userActive: false,
        protocolVersion: 1,
      }).success,
    ).toBe(false);
    expect(UpdateDeviceCommandSchema.safeParse({}).success).toBe(false);
    expect(UpdateDeviceCommandSchema.safeParse({ priority: 101 }).success).toBe(false);
  });
});

describe('DataExportSchema', () => {
  it('accepts an export without profile', () => {
    const r = DataExportSchema.safeParse({
      format: 'pet-agent.export',
      formatVersion: 11,
      exportedAt: '2026-12-14T12:00:00Z',
      user: { id: uuid, email: null, createdAt: null },
      profile: null,
      privacyPreferences: [],
      auditLogs: [],
      pets: [],
      petActivities: [],
      petExperience: [],
      events: [],
      devices: [],
      presence: [],
      ai: {
        settings: null,
        conversations: [],
        chatMessages: [],
        memories: [],
        memoryHistory: [],
        personalities: [],
        personalityChanges: [],
        tasks: [],
        runs: [],
        approvals: [],
        providerConnections: [],
        runtimes: [],
      },
      skills: { installedSkills: [], reminders: [], schedules: [], integrations: [] },
      progress: { inventory: [], adventures: [], achievements: [] },
      billing: { entitlements: [], customers: [] },
      social: {
        profile: [],
        restrictions: [],
        friendships: [],
        blocks: [],
        visits: [],
        reports: [],
        requestAttempts: [],
      },
      pc: { commands: [] },
    });
    expect(r.success).toBe(true);
  });
});

describe('social schemas', () => {
  it('normalises typed friend codes', () => {
    const r = SocialCommandSchema.safeParse({ type: 'friend.request', code: 'abcd-efgh' });
    expect(r.success && r.data.type === 'friend.request' && r.data.code).toBe('ABCDEFGH');
    expect(
      SocialCommandSchema.safeParse({ type: 'friend.request', code: 'ABCDEFG0' }).success,
    ).toBe(false);
  });
  it('accepts only preset greetings and defaults the gift to none', () => {
    const r = SocialCommandSchema.safeParse({
      type: 'pet.visit',
      userId: uuid,
      kind: 'play',
      greeting: 'wave',
    });
    expect(r.success && r.data.type === 'pet.visit' && r.data.giftItemId).toBe(null);
    expect(
      SocialCommandSchema.safeParse({
        type: 'pet.visit',
        userId: uuid,
        kind: 'visit',
        greeting: 'hi there',
      }).success,
    ).toBe(false);
  });
  it('rejects unknown commands and extra fields', () => {
    expect(SocialCommandSchema.safeParse({ type: 'friend.spy', userId: uuid }).success).toBe(false);
    expect(SocialCommandSchema.safeParse({ type: 'social.enable', name: 'x' }).success).toBe(false);
  });
});

describe('pet schemas', () => {
  it('defaults the species and trims the name of pet.create', () => {
    const r = CreatePetCommandSchema.parse({ name: '  Pip  ' });
    expect(r).toEqual({ name: 'Pip', speciesId: 'sprout' });
  });
  it('rejects empty, overlong or control-character names and unknown fields', () => {
    expect(CreatePetCommandSchema.safeParse({ name: ' ' }).success).toBe(false);
    expect(CreatePetCommandSchema.safeParse({ name: 'x'.repeat(31) }).success).toBe(false);
    expect(CreatePetCommandSchema.safeParse({ name: 'a\u0007b' }).success).toBe(false);
    expect(CreatePetCommandSchema.safeParse({ name: 'Pip', xp: 999 }).success).toBe(false);
  });
  it('accepts only a pet id for actions, never client-side rewards', () => {
    expect(PetActionCommandSchema.safeParse({ petId: uuid }).success).toBe(true);
    expect(PetActionCommandSchema.safeParse({ petId: uuid, xp: 10 }).success).toBe(false);
  });
  it('rejects needs outside 0..100', () => {
    const needs = { satiety: 50, energy: 50, joy: 50, curiosity: 50, social: 50, rest: 101 };
    expect(PetNeedsSchema.safeParse(needs).success).toBe(false);
  });
});
