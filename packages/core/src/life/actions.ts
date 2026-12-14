import type {
  PetAction,
  PetActivity,
  PetEventType,
  PetLifeState,
  PetNeeds,
  PetRefusal,
} from '@pet-agent/protocol';
import { err, ok, type Result } from '../shared/result';
import { addNeeds, clampNeeds, moodOf } from './needs';
import { levelForXp, XP_REWARDS } from './progression';
import { CURRENT_RULES, rulesFor, type LifeRules } from './rules';
import { floorToStep, NOTABLE_ACTIVITIES, simulate } from './simulate';

export interface LifeEvent {
  type: PetEventType;
  payload: Record<string, unknown>;
}

export interface ActionInput {
  state: PetLifeState;
  /** Pet id: seeds the PRNG. */
  seed: string;
  /** Current total XP, to detect level-ups. */
  xp: number;
  action: PetAction;
  now: Date;
}

export interface ActionOutcome {
  state: PetLifeState;
  /** Episodes simulated since the last snapshot (source `simulated`). */
  simulatedActivities: PetActivity[];
  /** The episode the user started, if any (source `user`). */
  userActivity: PetActivity | null;
  xpGained: number;
  events: LifeEvent[];
}

export interface ActionRefusal {
  code: PetRefusal;
  message: string;
}

const HATCH_NEEDS: PetNeeds = {
  satiety: 80,
  energy: 80,
  joy: 80,
  curiosity: 80,
  social: 80,
  rest: 80,
};

/** Fresh egg. Needs are not simulated until the pet hatches. */
export function createLifeState(now: Date, rules: LifeRules = CURRENT_RULES): PetLifeState {
  const at = new Date(floorToStep(now.getTime(), rules)).toISOString();
  return {
    rulesVersion: rules.version,
    mode: 'egg',
    activity: 'egg',
    activitySince: now.toISOString(),
    needs: { ...HATCH_NEEDS },
    simulatedUntil: at,
    lastInteractionAt: null,
    cooldowns: { feed: null, play: null },
  };
}

const refuse = (code: PetRefusal, message: string) => err<ActionRefusal>({ code, message });

function cooldownPassed(last: string | null, now: Date, rules: LifeRules): boolean {
  return last === null || now.getTime() - Date.parse(last) >= rules.actionCooldownMs;
}

/**
 * Apply a user action at `now`: first simulate up to `now`, then apply the
 * action's effect. Only the server's result is authoritative; clients may call
 * this for optimistic prediction.
 */
export function runAction(input: ActionInput): Result<ActionOutcome, ActionRefusal> {
  const { seed, action, now } = input;
  const rules = rulesFor(input.state.rulesVersion);
  const simulated = simulate(input.state, now, seed);
  const before = simulated.state;
  const nowIso = now.toISOString();
  const events: LifeEvent[] = [];
  let xpGained = 0;
  let next: PetLifeState;
  let userActivity: PetActivity | null = null;

  if (action === 'hatch') {
    if (before.mode !== 'egg') return refuse('invalid_state', 'the pet has already hatched');
    next = {
      ...before,
      mode: 'awake',
      activity: 'idle',
      activitySince: nowIso,
      needs: { ...HATCH_NEEDS },
      lastInteractionAt: nowIso,
    };
    xpGained = XP_REWARDS.hatch;
    events.push({ type: 'pet.hatched', payload: {} });
  } else {
    if (before.mode === 'egg') return refuse('invalid_state', 'the egg has not hatched yet');

    let needs = before.needs;
    const awayMs =
      before.lastInteractionAt === null
        ? Infinity
        : now.getTime() - Date.parse(before.lastInteractionAt);
    const reunion = awayMs >= rules.reunionAfterMs;
    if (reunion) {
      // Fast recovery after absence: a warm greeting, never blame.
      needs = addNeeds(needs, { social: 25, joy: 15 });
      events.push({
        type: 'pet.greeted',
        payload: { awayHours: Number.isFinite(awayMs) ? Math.floor(awayMs / 3_600_000) : null },
      });
    }

    const cooldowns = { ...before.cooldowns };
    let mode = before.mode;
    let activity = before.activity;
    switch (action) {
      case 'feed': {
        if (before.mode === 'asleep') return refuse('pet_asleep', 'the pet is asleep');
        if (before.needs.satiety >= 95) return refuse('not_hungry', 'the pet is not hungry');
        if (before.needs.satiety < 80 && cooldownPassed(cooldowns.feed, now, rules)) {
          xpGained = XP_REWARDS.feed;
        }
        cooldowns.feed = nowIso;
        needs = addNeeds(needs, { satiety: 35, joy: 5, social: 5 });
        activity = 'eat';
        events.push({ type: 'pet.fed', payload: {} });
        break;
      }
      case 'play': {
        if (before.mode === 'asleep') return refuse('pet_asleep', 'the pet is asleep');
        if (before.needs.energy < 20) return refuse('too_tired', 'the pet is too tired to play');
        if (cooldownPassed(cooldowns.play, now, rules)) xpGained = XP_REWARDS.play;
        cooldowns.play = nowIso;
        needs = addNeeds(needs, {
          joy: 25,
          social: 20,
          curiosity: 10,
          energy: -10,
          rest: -10,
          satiety: -5,
        });
        activity = 'play';
        events.push({ type: 'pet.played', payload: {} });
        break;
      }
      case 'sleep': {
        if (before.mode === 'asleep') return refuse('pet_asleep', 'the pet is already asleep');
        mode = 'asleep';
        activity = 'sleep';
        events.push({ type: 'pet.slept', payload: {} });
        break;
      }
      case 'wake': {
        if (before.mode === 'awake') return refuse('pet_awake', 'the pet is already awake');
        mode = 'awake';
        activity = 'idle';
        events.push({ type: 'pet.woke', payload: {} });
        break;
      }
    }
    const activityChanged = activity !== before.activity || mode !== before.mode;
    next = {
      ...before,
      mode,
      activity,
      activitySince:
        activityChanged || activity === 'eat' || activity === 'play'
          ? nowIso
          : before.activitySince,
      needs: clampNeeds(needs, rules.floor),
      lastInteractionAt: nowIso,
      cooldowns,
    };
    if (activity === 'eat' || activity === 'play' || (activity === 'sleep' && activityChanged)) {
      // eat/play are short; sleep stays open until the pet wakes (closed by a later upsert).
      const endedAt =
        activity === 'sleep' ? null : new Date(now.getTime() + rules.stepMs).toISOString();
      userActivity = { kind: activity, source: 'user', startedAt: nowIso, endedAt };
    }
  }

  const moodBefore = moodOf(before);
  const moodAfter = moodOf(next);
  if (before.mode !== 'egg' && moodBefore !== moodAfter) {
    events.push({ type: 'pet.mood.changed', payload: { from: moodBefore, to: moodAfter } });
  }
  const levelBefore = levelForXp(input.xp);
  const levelAfter = levelForXp(input.xp + xpGained);
  if (levelAfter > levelBefore) {
    events.push({ type: 'pet.level.up', payload: { level: levelAfter } });
  }

  // Close the episode that the action interrupted. When no simulation step
  // ran (action within the snapshot's current step), `simulate` reports no
  // episodes, so the snapshot's ongoing one is added here; its stored source
  // is kept by the merge in `evaluatePet` and by the database upsert.
  const ongoing: PetActivity[] =
    simulated.activities.length === 0 &&
    before.mode !== 'egg' &&
    NOTABLE_ACTIVITIES.has(before.activity)
      ? [
          {
            kind: before.activity,
            source: 'simulated',
            startedAt: before.activitySince,
            endedAt: null,
          },
        ]
      : [];
  const simulatedActivities = [...simulated.activities, ...ongoing].map((a) =>
    a.endedAt === null && (a.kind !== next.activity || next.activitySince === nowIso)
      ? { ...a, endedAt: nowIso }
      : a,
  );

  return ok({ state: next, simulatedActivities, userActivity, xpGained, events });
}
