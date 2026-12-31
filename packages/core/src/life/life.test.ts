import * as fc from 'fast-check';
import { NEED_KEYS, PetLifeStateSchema, type PetLifeState } from '@pet-agent/protocol';
import { describe, expect, it } from 'vitest';
import {
  createLifeState,
  evaluatePet,
  levelForXp,
  moodOf,
  RULES_V1,
  rulesFor,
  runAction,
  simulate,
  wellbeing,
  xpForLevel,
  type PetRecord,
} from './index';

const PET = '7b0c1f7e-2a4c-4f7e-9b1a-3f2d1c0b9a88';
const HOUR = 3_600_000;
const T0 = Date.parse('2026-12-14T08:00:00.000Z');
const at = (ms: number) => new Date(ms);

function hatched(now = T0): PetLifeState {
  const r = runAction({
    state: createLifeState(at(now)),
    seed: PET,
    xp: 0,
    action: 'hatch',
    now: at(now),
  });
  if (!r.ok) throw new Error(r.error.code);
  return r.value.state;
}

const needsArb = fc.record({
  satiety: fc.double({ min: 15, max: 100, noNaN: true }),
  energy: fc.double({ min: 15, max: 100, noNaN: true }),
  joy: fc.double({ min: 15, max: 100, noNaN: true }),
  curiosity: fc.double({ min: 15, max: 100, noNaN: true }),
  social: fc.double({ min: 15, max: 100, noNaN: true }),
  rest: fc.double({ min: 15, max: 100, noNaN: true }),
});

const stateArb = fc
  .record({
    needs: needsArb,
    asleep: fc.boolean(),
    seed: fc.uuid(),
    startOffset: fc.integer({ min: 0, max: 1000 }),
  })
  .map(({ needs, asleep, seed, startOffset }) => {
    const start = T0 + startOffset * RULES_V1.stepMs;
    const state: PetLifeState = {
      ...hatched(start),
      needs,
      mode: asleep ? 'asleep' : 'awake',
      activity: asleep ? 'sleep' : 'idle',
    };
    return { state, seed, start };
  });

const inRange = (s: PetLifeState) =>
  NEED_KEYS.every((k) => s.needs[k] >= RULES_V1.floor && s.needs[k] <= 100);

describe('life engine: simulate (properties)', () => {
  it('is deterministic', () => {
    fc.assert(
      fc.property(stateArb, fc.integer({ min: 0, max: 96 * HOUR }), ({ state, seed, start }, d) => {
        expect(simulate(state, at(start + d), seed)).toEqual(simulate(state, at(start + d), seed));
      }),
      { numRuns: 50 },
    );
  });

  it('keeps every need within [floor, 100] and produces a valid state', () => {
    fc.assert(
      fc.property(
        stateArb,
        fc.integer({ min: 0, max: 10 * 24 * HOUR }),
        ({ state, seed, start }, d) => {
          const { state: out, activities } = simulate(state, at(start + d), seed);
          expect(inRange(out)).toBe(true);
          expect(PetLifeStateSchema.safeParse(out).success).toBe(true);
          expect(activities.every((a) => a.source === 'simulated')).toBe(true);
          expect(activities.length).toBeLessThanOrEqual(50);
        },
      ),
      { numRuns: 60 },
    );
  });

  it('composes: simulating in two windows equals one window', () => {
    fc.assert(
      fc.property(
        stateArb,
        fc.integer({ min: 0, max: 48 * HOUR }),
        fc.integer({ min: 0, max: 48 * HOUR }),
        ({ state, seed, start }, a, b) => {
          const mid = simulate(state, at(start + a), seed).state;
          const twoStep = simulate(mid, at(start + a + b), seed).state;
          expect(twoStep).toEqual(simulate(state, at(start + a + b), seed).state);
        },
      ),
      { numRuns: 40 },
    );
  });

  it('never moves backwards in time', () => {
    const s = hatched();
    expect(simulate(s, at(T0 - HOUR), PET).state).toBe(s);
  });
});

describe('life engine: absence (MVP criterion 6)', () => {
  for (const hours of [72, 96, 24 * 30]) {
    it(`is consistent and plausible after ${hours} h without any client`, () => {
      const start = hatched();
      const now = at(T0 + hours * HOUR);
      const { state, activities } = simulate(start, now, PET);
      expect(inRange(state)).toBe(true);
      expect(['awake', 'asleep']).toContain(state.mode);
      expect(Date.parse(state.simulatedUntil)).toBeLessThanOrEqual(now.getTime());
      expect(now.getTime() - Date.parse(state.simulatedUntil)).toBeLessThan(RULES_V1.stepMs);
      expect(activities.length).toBeGreaterThan(0);

      const view = evaluatePet(record(start), now);
      expect(view.welcomeBack).toBe(true);
      expect(view.animation === 'greeting' || view.animation === 'sleep').toBe(true);

      // Fast recovery: waking (if needed), one meal and one play session lift the pet clearly.
      let s = state;
      if (s.mode === 'asleep')
        s = must(runAction({ state: s, seed: PET, xp: 10, action: 'wake', now })).state;
      s = must(runAction({ state: s, seed: PET, xp: 10, action: 'feed', now })).state;
      if (s.needs.energy >= 20)
        s = must(runAction({ state: s, seed: PET, xp: 10, action: 'play', now })).state;
      expect(wellbeing(s.needs)).toBeGreaterThan(wellbeing(state.needs));
      expect(s.needs.social).toBeGreaterThanOrEqual(50);
    });
  }

  it('sleeps on its own within two days and snacks when hungry', () => {
    const { activities } = simulate(hatched(), at(T0 + 48 * HOUR), PET);
    const kinds = new Set(activities.map((a) => a.kind));
    expect(kinds.has('sleep')).toBe(true);
    expect(kinds.has('snack')).toBe(true);
  });

  it('keeps an egg unchanged until it hatches', () => {
    const egg = createLifeState(at(T0));
    const { state } = simulate(egg, at(T0 + 100 * HOUR), PET);
    expect(state.needs).toEqual(egg.needs);
    expect(state.mode).toBe('egg');
  });
});

function must<T>(r: { ok: true; value: T } | { ok: false; error: { code: string } }): T {
  if (!r.ok) throw new Error(r.error.code);
  return r.value;
}

function record(state: PetLifeState, xp = 10): PetRecord {
  return {
    id: PET,
    speciesId: 'sprout',
    name: 'Pip',
    stage: state.mode === 'egg' ? 'egg' : 'baby',
    form: null,
    appearance: { head: null, neck: null, home: null },
    xp,
    createdAt: new Date(T0).toISOString(),
    hatchedAt: new Date(T0).toISOString(),
    stateVersion: 1,
    state,
    recentActivities: [],
  };
}

describe('life engine: actions', () => {
  it('hatches an egg once', () => {
    const egg = createLifeState(at(T0));
    const out = must(runAction({ state: egg, seed: PET, xp: 0, action: 'hatch', now: at(T0) }));
    expect(out.state.mode).toBe('awake');
    expect(out.xpGained).toBe(10);
    expect(out.events.map((e) => e.type)).toEqual(['pet.hatched']);
    const again = runAction({ state: out.state, seed: PET, xp: 10, action: 'hatch', now: at(T0) });
    expect(again.ok).toBe(false);
  });

  it('refuses actions on an egg', () => {
    const r = runAction({
      state: createLifeState(at(T0)),
      seed: PET,
      xp: 0,
      action: 'feed',
      now: at(T0),
    });
    expect(r.ok ? null : r.error.code).toBe('invalid_state');
  });

  it('feeds a hungry pet, refuses a full one and grants XP only after the cooldown', () => {
    const s = { ...hatched(), needs: { ...hatched().needs, satiety: 40 } };
    const fed = must(
      runAction({ state: s, seed: PET, xp: 10, action: 'feed', now: at(T0 + 60_000) }),
    );
    expect(fed.state.needs.satiety).toBeCloseTo(75, 5);
    expect(fed.xpGained).toBe(5);
    expect(fed.userActivity?.kind).toBe('eat');
    const soon = must(
      runAction({ state: fed.state, seed: PET, xp: 15, action: 'feed', now: at(T0 + 120_000) }),
    );
    expect(soon.xpGained).toBe(0);
    const full = { ...s, needs: { ...s.needs, satiety: 96 } };
    const r = runAction({ state: full, seed: PET, xp: 10, action: 'feed', now: at(T0 + 60_000) });
    expect(r.ok ? null : r.error.code).toBe('not_hungry');
  });

  it('plays when rested and refuses when too tired or asleep', () => {
    const s = hatched();
    const played = must(
      runAction({ state: s, seed: PET, xp: 10, action: 'play', now: at(T0 + 60_000) }),
    );
    expect(played.state.needs.joy).toBeGreaterThan(s.needs.joy);
    expect(played.events.some((e) => e.type === 'pet.played')).toBe(true);
    const tired = { ...s, needs: { ...s.needs, energy: 18 } };
    const r1 = runAction({ state: tired, seed: PET, xp: 10, action: 'play', now: at(T0 + 60_000) });
    expect(r1.ok ? null : r1.error.code).toBe('too_tired');
    const asleep = must(
      runAction({ state: s, seed: PET, xp: 10, action: 'sleep', now: at(T0 + 60_000) }),
    );
    const r2 = runAction({
      state: asleep.state,
      seed: PET,
      xp: 10,
      action: 'play',
      now: at(T0 + 120_000),
    });
    expect(r2.ok ? null : r2.error.code).toBe('pet_asleep');
    const woke = must(
      runAction({ state: asleep.state, seed: PET, xp: 10, action: 'wake', now: at(T0 + 120_000) }),
    );
    expect(woke.state.mode).toBe('awake');
    const r3 = runAction({
      state: woke.state,
      seed: PET,
      xp: 10,
      action: 'wake',
      now: at(T0 + 180_000),
    });
    expect(r3.ok ? null : r3.error.code).toBe('pet_awake');
  });

  it('greets after a long absence instead of blaming', () => {
    const s = hatched();
    const later = at(T0 + 20 * HOUR);
    const sim = simulate(s, later, PET).state;
    const action = sim.mode === 'asleep' ? 'wake' : 'play';
    const out = must(runAction({ state: s, seed: PET, xp: 10, action, now: later }));
    expect(out.events[0]?.type).toBe('pet.greeted');
  });

  it('emits a level-up event when XP crosses a level', () => {
    const out = must(
      runAction({ state: hatched(), seed: PET, xp: 20, action: 'play', now: at(T0 + 60_000) }),
    );
    expect(out.events.some((e) => e.type === 'pet.level.up')).toBe(true);
  });

  it('closes a simulated episode interrupted by the user', () => {
    const s = hatched();
    const now = at(T0 + 30 * HOUR);
    const sim = simulate(s, now, PET);
    const open = sim.activities.find((a) => a.endedAt === null);
    const action = sim.state.mode === 'asleep' ? 'wake' : 'play';
    const out = must(runAction({ state: s, seed: PET, xp: 10, action, now }));
    if (open) {
      const closed = out.simulatedActivities.find((a) => a.startedAt === open.startedAt);
      expect(closed?.endedAt).toBe(now.toISOString());
    }
  });
  it('closes an episode interrupted within the current step (no simulation ran)', () => {
    const start = T0 + 3 * RULES_V1.stepMs;
    const thinking: PetLifeState = {
      ...hatched(),
      activity: 'think',
      activitySince: new Date(start).toISOString(),
      simulatedUntil: new Date(start).toISOString(),
    };
    const now = at(start + 60_000);
    const out = must(runAction({ state: thinking, seed: PET, xp: 10, action: 'play', now }));
    const closed = out.simulatedActivities.find((a) => a.kind === 'think');
    expect(closed).toMatchObject({ startedAt: thinking.activitySince, endedAt: now.toISOString() });
  });

  it('keeps the closure of the snapshot episode beyond the history limit', () => {
    const slept = must(
      runAction({ state: hatched(), seed: PET, xp: 10, action: 'sleep', now: at(T0 + 60_000) }),
    );
    const startedAt = slept.userActivity?.startedAt;
    for (const hours of [48, 24 * 10]) {
      const sim = simulate(slept.state, at(T0 + hours * HOUR), PET);
      const closure = sim.activities.find((a) => a.kind === 'sleep' && a.startedAt === startedAt);
      expect(closure?.endedAt).toEqual(expect.any(String));
    }
  });

  it('gives user-started eating and playing a fixed end', () => {
    const fed = must(
      runAction({ state: hatched(), seed: PET, xp: 10, action: 'play', now: at(T0 + 60_000) }),
    );
    expect(fed.userActivity?.endedAt).toBe(new Date(T0 + 60_000 + RULES_V1.stepMs).toISOString());
  });

  it('closes a user-started sleep when woken within the same step', () => {
    const slept = must(
      runAction({ state: hatched(), seed: PET, xp: 10, action: 'sleep', now: at(T0 + 60_000) }),
    );
    const now = at(T0 + 120_000);
    const woke = must(runAction({ state: slept.state, seed: PET, xp: 10, action: 'wake', now }));
    expect(woke.simulatedActivities).toEqual([
      expect.objectContaining({
        kind: 'sleep',
        startedAt: slept.userActivity?.startedAt,
        endedAt: now.toISOString(),
      }),
    ]);
  });
});

describe('life engine: derived values', () => {
  it('maps XP to levels', () => {
    expect(levelForXp(0)).toBe(1);
    expect(levelForXp(24)).toBe(1);
    expect(levelForXp(25)).toBe(2);
    expect(levelForXp(100)).toBe(3);
    expect(xpForLevel(3)).toBe(100);
  });

  it('derives mood from the lowest need', () => {
    const s = hatched();
    expect(moodOf({ ...s, needs: { ...s.needs, satiety: 20 } })).toBe('hungry');
    expect(moodOf({ ...s, needs: { ...s.needs, social: 20 } })).toBe('lonely');
    expect(moodOf({ ...s, mode: 'asleep' })).toBe('sleepy');
    expect(moodOf(s)).toBe('happy');
  });

  it('rejects unknown rule versions', () => {
    expect(() => rulesFor(99)).toThrow(RangeError);
  });

  it('evaluates a pet for display without a welcome right after an interaction', () => {
    const view = evaluatePet(record(hatched()), at(T0 + HOUR));
    expect(view.welcomeBack).toBe(false);
    expect(view.level).toBe(1);
    expect(view.xpForNextLevel).toBe(25);
  });

  it('keeps the source of a user-started episode when the simulation reports it', () => {
    const slept = must(
      runAction({ state: hatched(), seed: PET, xp: 10, action: 'sleep', now: at(T0 + 60_000) }),
    );
    const view = evaluatePet(
      { ...record(slept.state), recentActivities: [slept.userActivity!] },
      at(T0 + 20 * 60_000),
    );
    const sleep = view.recentActivities.find((a) => a.kind === 'sleep');
    expect(sleep?.source).toBe('user');
  });
});
