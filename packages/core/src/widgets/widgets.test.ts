import type { PetLifeState } from '@pet-agent/protocol';
import { describe, expect, it } from 'vitest';
import { createLifeState, evaluatePet, runAction, type PetRecord } from '../life/index';
import {
  petWidgetProps,
  petWidgetTimeline,
  predictWake,
  sleepActivityProps,
  type WidgetTranslate,
} from './index';

const PET = '7b0c1f7e-2a4c-4f7e-9b1a-3f2d1c0b9a88';
const T0 = Date.parse('2026-12-20T08:00:00.000Z');
const HOUR = 3_600_000;
const at = (ms: number) => new Date(ms);

// Echoes key and params, so tests see exactly what was asked for.
const t: WidgetTranslate = (key, params) =>
  params
    ? `${key}(${Object.entries(params)
        .map(([k, v]) => `${k}=${v}`)
        .join(',')})`
    : key;

function hatched(): PetLifeState {
  const r = runAction({
    state: createLifeState(at(T0)),
    seed: PET,
    xp: 0,
    action: 'hatch',
    now: at(T0),
  });
  if (!r.ok) throw new Error(r.error.code);
  return r.value.state;
}

function view(state: PetLifeState, stage: 'egg' | 'baby' = 'baby') {
  const record: PetRecord = {
    id: PET,
    speciesId: 'sprout',
    name: 'Pip',
    stage,
    form: null,
    appearance: { head: null, neck: null, home: null },
    xp: 40,
    createdAt: at(T0).toISOString(),
    hatchedAt: stage === 'egg' ? null : at(T0).toISOString(),
    stateVersion: 3,
    state,
    recentActivities: [],
  };
  return evaluatePet(record, at(T0));
}

function asleep(energy: number): PetLifeState {
  const s = hatched();
  return { ...s, mode: 'asleep', activity: 'sleep', needs: { ...s.needs, energy } };
}

describe('petWidgetProps', () => {
  it('shows a placeholder without a pet', () => {
    const p = petWidgetProps(null, at(T0), { t });
    expect(p).toMatchObject({ hasPet: false, title: 'app.name', line: 'widgets.noPet', needs: [] });
    expect(p.url).toBe('petagent://pet');
  });

  it('shows mood, level and the three lowest needs', () => {
    const s = hatched();
    const v = view({
      ...s,
      needs: { satiety: 20, energy: 90, joy: 35, curiosity: 80, social: 10, rest: 70 },
    });
    const p = petWidgetProps(v, at(T0), { t, scheme: 'x://' });
    expect(p.hasPet).toBe(true);
    expect(p.title).toBe('Pip');
    expect(p.line).toMatch(/^pet\.moodLine\(name=Pip,mood=pet\.moods\./);
    expect(p.level).toBe(`pet.level(level=${v.level})`);
    expect(p.needs.map((n) => n.key)).toEqual(['social', 'satiety', 'joy']);
    expect(p.needs[0]).toEqual({ key: 'social', label: 'pet.needs.social', value: 10 });
    expect(p.url).toBe('x://pet');
    expect(p.wellbeing).toBeGreaterThanOrEqual(0);
    expect(p.wellbeing).toBeLessThanOrEqual(100);
  });

  it('says where the pet is when it is on another device', () => {
    const p = petWidgetProps(view(hatched()), at(T0), { t, elsewhereOn: 'Laptop' });
    expect(p.line).toBe('presence.elsewhere(name=Pip,device=Laptop)');
    const away = petWidgetProps(view(hatched()), at(T0), { t, away: true });
    expect(away.line).toBe('presence.away(name=Pip)');
  });

  it('shows the egg hint and no needs for an egg', () => {
    const p = petWidgetProps(view(createLifeState(at(T0)), 'egg'), at(T0), { t });
    expect(p).toMatchObject({ isEgg: true, level: '', needs: [], line: 'pet.eggHint(name=Pip)' });
  });

  it('never carries more than the pet name and numbers', () => {
    const p = petWidgetProps(view(hatched()), at(T0), { t });
    expect(Object.keys(p).sort()).toEqual(
      [
        'asleep',
        'at',
        'hasPet',
        'isEgg',
        'level',
        'line',
        'needs',
        'title',
        'url',
        'wellbeing',
        'wellbeingLabel',
      ].sort(),
    );
  });
});

describe('petWidgetTimeline', () => {
  it('predicts entries ahead, the first one now', () => {
    const entries = petWidgetTimeline(
      view(hatched()),
      at(T0),
      { t },
      { hours: 2, stepMinutes: 30 },
    );
    expect(entries).toHaveLength(5);
    expect(entries[0]!.date.getTime()).toBe(T0);
    expect(entries[4]!.date.getTime()).toBe(T0 + 2 * HOUR);
    // Needs drift down while nobody cares for the pet.
    expect(entries[4]!.props.wellbeing).toBeLessThanOrEqual(entries[0]!.props.wellbeing);
  });

  it('clamps the horizon and returns a single entry without a pet', () => {
    expect(petWidgetTimeline(null, at(T0), { t })).toHaveLength(1);
    const long = petWidgetTimeline(view(hatched()), at(T0), { t }, { hours: 100, stepMinutes: 1 });
    expect(long).toHaveLength(24 * 4 + 1);
  });
});

describe('sleep activity', () => {
  it('is null for an awake pet or no pet', () => {
    expect(sleepActivityProps(view(hatched()), at(T0), { t })).toBeNull();
    expect(sleepActivityProps(null, at(T0), { t })).toBeNull();
    expect(predictWake(view(hatched()), at(T0))).toBeNull();
  });

  it('predicts when a sleeping pet wakes up on its own', () => {
    const v = view(asleep(40));
    const p = sleepActivityProps(v, at(T0), { t });
    expect(p).not.toBeNull();
    expect(p!.line).toBe('widgets.sleeping(name=Pip)');
    expect(p!.energy).toBe(40);
    expect(p!.wakeAt).not.toBeNull();
    const wake = Date.parse(p!.wakeAt!);
    expect(wake).toBeGreaterThan(T0);
    expect(wake).toBeLessThanOrEqual(T0 + 12 * HOUR);
    // The prediction matches what the life engine shows at that time.
    expect(evaluatePet({ ...recordOf(v) }, at(wake)).state.mode).toBe('awake');
    expect(evaluatePet({ ...recordOf(v) }, at(wake - 10 * 60_000)).state.mode).toBe('asleep');
  });

  it('a nearly rested pet wakes sooner than a tired one', () => {
    const tired = predictWake(view(asleep(10)), at(T0))!;
    const rested = predictWake(view(asleep(85)), at(T0))!;
    expect(rested.getTime()).toBeLessThan(tired.getTime());
  });

  it('returns null beyond the horizon', () => {
    expect(predictWake(view(asleep(5)), at(T0), 10 * 60_000)).toBeNull();
  });
});

function recordOf(v: ReturnType<typeof view>): PetRecord {
  return {
    id: v.id,
    speciesId: v.speciesId,
    name: v.name,
    stage: v.stage,
    form: null,
    appearance: { head: null, neck: null, home: null },
    xp: v.xp,
    createdAt: v.createdAt,
    hatchedAt: v.hatchedAt,
    stateVersion: v.stateVersion,
    state: v.state,
    recentActivities: [],
  };
}
