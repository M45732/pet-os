import * as fc from 'fast-check';
import {
  ACHIEVEMENT_IDS,
  ADVENTURE_IDS,
  ITEM_CATALOGUE,
  TRAITS,
  type TraitValues,
} from '@pet-agent/protocol';
import { describe, expect, it } from 'vitest';
import { createLifeState, evaluatePet, planPetAction, runAction, type PetRecord } from '../life';
import {
  ACHIEVEMENTS,
  achievementViews,
  ADVENTURES,
  adventureRefusal,
  adventureView,
  DUPLICATE_FIND_XP,
  evolutionView,
  formFor,
  isOnAdventure,
  newlyReached,
  planAdventure,
  slotRefusal,
  type ProgressFacts,
} from './index';

const PET = '7b0c1f7e-2a4c-4f7e-9b1a-3f2d1c0b9a88';
const DAY = 24 * 3_600_000;
const T0 = Date.parse('2026-12-14T08:00:00.000Z');
const at = (ms: number) => new Date(ms);

function traits(over: Partial<TraitValues> = {}): TraitValues {
  const t = Object.fromEntries(TRAITS.map((k) => [k, 50])) as TraitValues;
  return { ...t, ...over };
}

function pet(over: Partial<PetRecord> = {}): PetRecord {
  const hatch = runAction({
    state: createLifeState(at(T0)),
    seed: PET,
    xp: 0,
    action: 'hatch',
    now: at(T0),
  });
  if (!hatch.ok) throw new Error('hatch');
  return {
    id: PET,
    speciesId: 'sprout',
    name: 'Pip',
    stage: 'baby',
    form: null,
    appearance: { head: null, neck: null, home: null },
    xp: 10,
    createdAt: at(T0).toISOString(),
    hatchedAt: at(T0).toISOString(),
    stateVersion: 2,
    state: hatch.value.state,
    recentActivities: [],
    ...over,
  };
}

const facts = (over: Partial<ProgressFacts> = {}): ProgressFacts => ({
  stage: 'baby',
  level: 1,
  feeds: 0,
  plays: 0,
  adventures: 0,
  items: 0,
  decorationsPlaced: 0,
  ...over,
});

describe('evolution', () => {
  it('picks the adult form from the personality, deterministically', () => {
    expect(formFor(traits({ playfulness: 80, sociability: 80 }))).toBe('bright');
    expect(formFor(traits({ curiosity: 80, courage: 80 }))).toBe('wild');
    expect(formFor(traits())).toBe('bright');
  });

  it('needs level and age; the egg first hatches', () => {
    expect(evolutionView(pet(), null, at(T0))).toMatchObject({
      nextStage: 'child',
      ready: false,
      needsLevel: 4,
      needsAgeDays: 2,
    });
    expect(evolutionView(pet({ xp: 225 }), null, at(T0 + DAY)).ready).toBe(false);
    expect(evolutionView(pet({ xp: 225 }), null, at(T0 + 2 * DAY)).ready).toBe(true);
    expect(evolutionView(pet({ stage: 'adult', xp: 9999 }), null, at(T0)).nextStage).toBeNull();
    const child = evolutionView(pet({ stage: 'child' }), traits({ courage: 90 }), at(T0));
    expect(child).toMatchObject({ nextStage: 'adult', formPreview: 'wild' });
  });

  it('plans pet.evolve with stage, form, XP and an event', () => {
    const refused = planPetAction(pet(), 'evolve', at(T0));
    expect(refused.ok ? null : refused.error.code).toBe('not_ready');
    const egg = planPetAction(pet({ stage: 'egg' }), 'evolve', at(T0));
    expect(egg.ok ? null : egg.error.code).toBe('invalid_state');

    const toChild = planPetAction(pet({ xp: 225 }), 'evolve', at(T0 + 3 * DAY));
    if (!toChild.ok) throw new Error(toChild.error.code);
    expect(toChild.value.petPatch).toMatchObject({ stage: 'child' });
    expect(toChild.value.petPatch).not.toHaveProperty('form');
    expect(toChild.value.xp).toEqual([{ amount: 20, reason: 'pet.evolve' }]);
    expect(toChild.value.events[0]).toEqual({
      type: 'pet.evolved',
      payload: { stage: 'child', form: null },
    });

    const toAdult = planPetAction(pet({ stage: 'child', xp: 1225 }), 'evolve', at(T0 + 8 * DAY), {
      traits: traits({ sociability: 95 }),
    });
    if (!toAdult.ok) throw new Error(toAdult.error.code);
    expect(toAdult.value.petPatch).toMatchObject({ stage: 'adult', form: 'bright' });
    // The life state only moves on in time; growing up leaves the needs alone.
    const before = evaluatePet(pet({ stage: 'child', xp: 1225 }), at(T0 + 8 * DAY));
    expect(toAdult.value.state.needs).toEqual(before.state.needs);
  });
});

describe('adventures', () => {
  const view = (over: Partial<PetRecord> = {}, now = T0) => evaluatePet(pet(over), at(now));

  it('refuses for eggs, low level or stage, sleep, tiredness and a pet already away', () => {
    expect(adventureRefusal(view({ stage: 'egg' }), 'meadow_walk', false)).toBe('not_hatched');
    expect(adventureRefusal(view(), 'meadow_walk', true)).toBe('already_away');
    expect(adventureRefusal(view(), 'creek', false)).toBe('level_too_low');
    expect(adventureRefusal(view({ xp: 9999 }), 'hilltop', false)).toBe('stage_too_low');
    const tired = pet();
    tired.state = { ...tired.state, needs: { ...tired.state.needs, energy: 10 } };
    expect(adventureRefusal(evaluatePet(tired, at(T0)), 'meadow_walk', false)).toBe('too_tired');
    const asleep = pet();
    asleep.state = { ...asleep.state, mode: 'asleep', activity: 'sleep' };
    expect(adventureRefusal(evaluatePet(asleep, at(T0)), 'meadow_walk', false)).toBe('pet_asleep');
    expect(adventureRefusal(view(), 'meadow_walk', false)).toBeNull();
  });

  it('fixes the outcome at the start: same inputs, same result; finds come from the list', () => {
    fc.assert(
      fc.property(
        fc.uuid(),
        fc.nat({ max: 500 }),
        fc.constantFrom(...ADVENTURE_IDS),
        (id, n, adventure) => {
          const a = planAdventure(id, adventure, n, new Set(), at(T0));
          const b = planAdventure(id, adventure, n, new Set(), at(T0));
          expect(a).toEqual(b);
          const def = ADVENTURES[adventure];
          if (a.outcome.itemId) expect(def.finds).toContain(a.outcome.itemId);
          expect(a.outcome.xp).toBe(def.xp);
          expect(def.stories).toContain(a.outcome.story);
          expect(Date.parse(a.endsAt) - T0).toBe(def.durationMinutes * 60_000);
        },
      ),
    );
  });

  it('turns an item the pet already owns into a little XP', () => {
    let seq = 0;
    let plan = planAdventure(PET, 'old_forest', seq, new Set(), at(T0));
    while (!plan.outcome.itemId) plan = planAdventure(PET, 'old_forest', ++seq, new Set(), at(T0));
    const again = planAdventure(PET, 'old_forest', seq, new Set([plan.outcome.itemId]), at(T0));
    expect(again.outcome).toMatchObject({
      itemId: null,
      duplicate: true,
      xp: ADVENTURES.old_forest.xp + DUPLICATE_FIND_XP,
    });
  });

  it('hides the outcome until the pet is back', () => {
    const plan = planAdventure(PET, 'meadow_walk', 0, new Set(), at(T0));
    const row = {
      id: 'a0000000-0000-4000-8000-000000000001',
      adventure_id: 'meadow_walk',
      started_at: plan.startedAt,
      ends_at: plan.endsAt,
      claimed_at: null,
      outcome: plan.outcome,
    };
    expect(adventureView(row, at(T0 + 60_000)).outcome).toBeNull();
    expect(isOnAdventure(row, at(T0 + 60_000))).toBe(true);
    expect(adventureView(row, at(T0 + 31 * 60_000)).outcome).toEqual(plan.outcome);
    expect(isOnAdventure(row, at(T0 + 31 * 60_000))).toBe(false);
  });
});

describe('achievements and inventory', () => {
  it('unlocks once, shows capped progress and fixed rewards', () => {
    const f = facts({ feeds: 12, level: 3 });
    expect(newlyReached(f, new Set()).map((a) => a.id)).toEqual(['first_steps', 'good_appetite']);
    expect(newlyReached(f, new Set(['first_steps', 'good_appetite']))).toEqual([]);
    const views = achievementViews(f, new Map([['first_steps', '2026-12-14T08:00:00Z']]));
    expect(views).toHaveLength(ACHIEVEMENT_IDS.length);
    expect(views.find((v) => v.id === 'good_appetite')).toMatchObject({ progress: 10, goal: 10 });
    expect(views.find((v) => v.id === 'level_five')).toMatchObject({ progress: 3, goal: 5 });
    expect(views.find((v) => v.id === 'first_steps')?.unlockedAt).toBe('2026-12-14T08:00:00.000Z');
  });

  it('rewards and finds only use catalogue items; no achievement is about attendance', () => {
    const ids = new Set<string>(ITEM_CATALOGUE.map((i) => i.id));
    for (const a of Object.values(ACHIEVEMENTS)) if (a.reward) expect(ids.has(a.reward)).toBe(true);
    for (const a of Object.values(ADVENTURES))
      for (const f of a.finds) expect(ids.has(f)).toBe(true);
    for (const id of ACHIEVEMENT_IDS) expect(id).not.toMatch(/streak|daily|login/);
  });

  it('accepts items only in matching slots', () => {
    expect(slotRefusal('party_hat', 'head')).toBeNull();
    expect(slotRefusal('party_hat', 'neck')).toBe('wrong_slot');
    expect(slotRefusal('scarf', 'neck')).toBeNull();
    expect(slotRefusal('home_burrow', 'home')).toBeNull();
    expect(slotRefusal('home_burrow', 'deco_1')).toBe('wrong_slot');
    expect(slotRefusal('deco_lamp', 'deco_6')).toBeNull();
    expect(slotRefusal('deco_lamp', 'home')).toBe('wrong_slot');
    expect(slotRefusal('deco_lamp', null)).toBeNull();
    expect(slotRefusal('nope', 'head')).toBe('wrong_slot');
  });
});
