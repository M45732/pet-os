import { FRIEND_CODE_ALPHABET, normalizeFriendCode } from '@pet-agent/protocol';
import { describe, expect, it } from 'vitest';
import { createLifeState, evaluatePet, runAction, type PetRecord } from '../life';
import { codeFromBytes, formatPairingCode, visitRefusal } from './index';

const T0 = new Date('2026-12-20T08:00:00.000Z');

function pet(over: Partial<PetRecord> = {}): PetRecord {
  const hatch = runAction({
    state: createLifeState(T0),
    seed: 'p',
    xp: 0,
    action: 'hatch',
    now: T0,
  });
  if (!hatch.ok) throw new Error('hatch');
  return {
    id: '7b0c1f7e-2a4c-4f7e-9b1a-3f2d1c0b9a88',
    speciesId: 'sprout',
    name: 'Pip',
    stage: 'baby',
    form: null,
    appearance: { head: null, neck: null, home: null },
    xp: 10,
    createdAt: T0.toISOString(),
    hatchedAt: T0.toISOString(),
    stateVersion: 2,
    state: hatch.value.state,
    recentActivities: [],
    ...over,
  };
}

describe('visitRefusal', () => {
  it('needs a hatched pet at home', () => {
    expect(visitRefusal(null, false, 'visit')).toBe('no_pet');
    expect(visitRefusal(evaluatePet(pet({ stage: 'egg' }), T0), false, 'visit')).toBe('no_pet');
    expect(visitRefusal(evaluatePet(pet(), T0), true, 'visit')).toBe('pet_away');
    expect(visitRefusal(evaluatePet(pet(), T0), false, 'play')).toBeNull();
  });
  it('lets a sleeping pet send a greeting but not go out to play', () => {
    const asleep = pet();
    asleep.state = { ...asleep.state, mode: 'asleep', activity: 'sleep' };
    const view = evaluatePet(asleep, T0);
    expect(visitRefusal(view, false, 'visit')).toBeNull();
    expect(visitRefusal(view, false, 'play')).toBe('pet_asleep');
  });
});

describe('codes', () => {
  it('maps every byte into the alphabet without bias', () => {
    const bytes = Uint8Array.from({ length: 256 }, (_, i) => i);
    const counts = new Map<string, number>();
    for (const ch of codeFromBytes(bytes, 256)) counts.set(ch, (counts.get(ch) ?? 0) + 1);
    expect(counts.size).toBe(32);
    expect([...counts.values()].every((n) => n === 8)).toBe(true);
    expect([...codeFromBytes(bytes, 10)].every((c) => FRIEND_CODE_ALPHABET.includes(c))).toBe(true);
    expect(() => codeFromBytes(new Uint8Array(3), 10)).toThrow();
  });
  it('formats pairing codes and normalises typed friend codes', () => {
    expect(formatPairingCode('ABCDEFGHJK')).toBe('ABCDE-FGHJK');
    expect(normalizeFriendCode(' abcd-efgh ')).toBe('ABCDEFGH');
  });
});
