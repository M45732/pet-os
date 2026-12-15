import { describe, expect, it } from 'vitest';
import { HubRequestSchema, HubStateSchema, INITIAL_HUB_STATE, shouldAcceptPet } from './bridge';

describe('window bridge', () => {
  it('validates requests from the panel', () => {
    expect(HubRequestSchema.safeParse({ type: 'action', action: 'feed' }).success).toBe(true);
    expect(HubRequestSchema.safeParse({ type: 'action', action: 'rm -rf' }).success).toBe(false);
    expect(HubRequestSchema.safeParse({ type: 'verify', code: '12345' }).success).toBe(false);
    expect(HubRequestSchema.safeParse({ type: 'sendCode', email: 'no' }).success).toBe(false);
    expect(HubRequestSchema.safeParse({ type: 'create', name: '   ' }).success).toBe(false);
    expect(HubRequestSchema.safeParse({ type: 'eval', code: 'x' }).success).toBe(false);
  });

  it('round-trips the hub state', () => {
    expect(HubStateSchema.parse(INITIAL_HUB_STATE)).toEqual(INITIAL_HUB_STATE);
  });

  it('never goes back in state_version', () => {
    expect(shouldAcceptPet(0, null)).toBe(true);
    expect(shouldAcceptPet(3, null)).toBe(false);
    expect(shouldAcceptPet(3, { stateVersion: 2 })).toBe(false);
    expect(shouldAcceptPet(3, { stateVersion: 3 })).toBe(true);
    expect(shouldAcceptPet(3, { stateVersion: 4 })).toBe(true);
  });
});
