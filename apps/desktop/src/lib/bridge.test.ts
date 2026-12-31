import { describe, expect, it } from 'vitest';
import {
  HubRequestSchema,
  HubStateSchema,
  INITIAL_HUB_STATE,
  isAway,
  isOverlayHidden,
  overlayAllowedFor,
  shouldAcceptPet,
} from './bridge';

describe('window bridge', () => {
  it('validates requests from the panel', () => {
    expect(HubRequestSchema.safeParse({ type: 'action', action: 'feed' }).success).toBe(true);
    expect(HubRequestSchema.safeParse({ type: 'action', action: 'rm -rf' }).success).toBe(false);
    expect(HubRequestSchema.safeParse({ type: 'verify', code: '12345' }).success).toBe(false);
    expect(HubRequestSchema.safeParse({ type: 'haveCode', email: 'no' }).success).toBe(false);
    expect(HubRequestSchema.safeParse({ type: 'sendCode', email: 'no' }).success).toBe(false);
    expect(HubRequestSchema.safeParse({ type: 'create', name: '   ' }).success).toBe(false);
    const chat = { type: 'chatSend', id: '00000000-0000-4000-8000-000000000001' };
    expect(HubRequestSchema.safeParse({ ...chat, text: 'Hallo' }).success).toBe(true);
    expect(HubRequestSchema.safeParse({ ...chat, text: '  ' }).success).toBe(false);
    expect(HubRequestSchema.safeParse({ ...chat, text: 'x'.repeat(2001) }).success).toBe(false);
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

  it('hides the overlay when the pet is elsewhere, even before the name is known', () => {
    const base = INITIAL_HUB_STATE.presence;
    const elsewhere = { ...base, role: 'secondary' as const, otherPrimary: true, elsewhere: null };
    expect(isAway(elsewhere)).toBe(true);
    expect(isOverlayHidden(elsewhere)).toBe(true);
    // Still animating the departure: stay visible until it ends.
    expect(isAway({ ...elsewhere, travel: 'depart' })).toBe(false);
    expect(isAway({ ...base, role: 'primary' })).toBe(false);
  });

  it('hides the overlay when the user withdrew render.overlay', () => {
    const here = { ...INITIAL_HUB_STATE.presence, role: 'primary' as const };
    expect(isOverlayHidden(here)).toBe(false);
    expect(isOverlayHidden({ ...here, overlayAllowed: false })).toBe(true);
    // Calling the pet here is about presence, not about the overlay permission.
    expect(isAway({ ...here, overlayAllowed: false })).toBe(false);
  });

  it('hides the pet when this desktop lost its primary lease while offline', () => {
    const lost = { ...INITIAL_HUB_STATE.presence, role: null, lostLease: true };
    expect(isAway(lost)).toBe(true);
    expect(isOverlayHidden(lost)).toBe(true);
    expect(isAway({ ...lost, lostLease: false })).toBe(false);
  });

  it('needs an active device with render.pet and render.overlay to draw the pet', () => {
    const both = { 'render.pet': true, 'render.overlay': true };
    expect(overlayAllowedFor(null)).toBe(true);
    expect(overlayAllowedFor({ status: 'active', permissions: both })).toBe(true);
    expect(
      overlayAllowedFor({
        status: 'active',
        permissions: { 'render.pet': false, 'render.overlay': true },
      }),
    ).toBe(false);
    expect(
      overlayAllowedFor({
        status: 'active',
        permissions: { 'render.pet': true, 'render.overlay': false },
      }),
    ).toBe(false);
    expect(overlayAllowedFor({ status: 'active', permissions: {} })).toBe(false);
    // Disabled in the device overview: no overlay even with permissions.
    expect(overlayAllowedFor({ status: 'disabled', permissions: both })).toBe(false);
  });
});
