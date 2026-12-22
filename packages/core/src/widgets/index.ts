import { NEED_KEYS, type NeedKey, type PetView } from '@pet-agent/protocol';
import { rulesFor } from '../life/rules';
import { simulate } from '../life/simulate';
import { evaluatePet, recordFromView } from '../life/view';

/**
 * Widget and Live Activity content (phase 6, docs/MOBILE_CAPABILITIES.md).
 * Home-screen widgets and Live Activities render outside the app from plain
 * props, without network or app code. Everything they show is computed here:
 * flat, already translated strings and numbers, no personal data beyond the
 * pet's name. Pure and framework-free; the app passes its translator.
 */

/** Translator as the app has it (`createTranslator(locale)` from @pet-agent/i18n). */
export type WidgetTranslate = (key: string, params?: Record<string, string | number>) => string;

export interface WidgetNeed {
  key: NeedKey;
  label: string;
  /** 0..100, rounded. */
  value: number;
}

export interface PetWidgetProps {
  hasPet: boolean;
  /** Pet name, or the app's name when there is no pet yet. */
  title: string;
  /** One sentence: mood, egg hint, or where the pet is. */
  line: string;
  /** "Level 3", empty for eggs and without a pet. */
  level: string;
  /** 0..100. */
  wellbeing: number;
  wellbeingLabel: string;
  asleep: boolean;
  isEgg: boolean;
  /** The three lowest needs (what the pet needs next), lowest first. */
  needs: WidgetNeed[];
  /** Time the content describes (ISO). */
  at: string;
  /** Deep link opened by a tap. */
  url: string;
}

export interface WidgetContext {
  t: WidgetTranslate;
  /** Name of the device the pet is on, when it is not this one. */
  elsewhereOn?: string | null;
  /** The pet is on another device whose name is unknown here. */
  away?: boolean;
  /** Deep link base, e.g. `petagent://`. */
  scheme?: string;
}

const DEFAULT_SCHEME = 'petagent://';
const round = (n: number) => Math.max(0, Math.min(100, Math.round(n)));

/** Props for a pet evaluated at `now` (predicted from the last server view). */
export function petWidgetProps(
  view: PetView | null,
  now: Date,
  ctx: WidgetContext,
): PetWidgetProps {
  const url = `${ctx.scheme ?? DEFAULT_SCHEME}pet`;
  if (!view) {
    return {
      hasPet: false,
      title: ctx.t('app.name'),
      line: ctx.t('widgets.noPet'),
      level: '',
      wellbeing: 0,
      wellbeingLabel: ctx.t('pet.wellbeing'),
      asleep: false,
      isEgg: false,
      needs: [],
      at: now.toISOString(),
      url,
    };
  }
  const pet = evaluatePet(recordFromView(view), now, 0);
  const isEgg = pet.state.mode === 'egg';
  const asleep = pet.state.mode === 'asleep';
  const needs = isEgg
    ? []
    : [...NEED_KEYS]
        .map((key) => ({
          key,
          label: ctx.t(`pet.needs.${key}`),
          value: round(pet.state.needs[key]),
        }))
        .sort((a, b) => a.value - b.value || NEED_KEYS.indexOf(a.key) - NEED_KEYS.indexOf(b.key))
        .slice(0, 3);
  let line: string;
  if (isEgg) line = ctx.t('pet.eggHint', { name: pet.name });
  else if (ctx.elsewhereOn)
    line = ctx.t('presence.elsewhere', { name: pet.name, device: ctx.elsewhereOn });
  else if (ctx.away) line = ctx.t('presence.away', { name: pet.name });
  else line = ctx.t('pet.moodLine', { name: pet.name, mood: ctx.t(`pet.moods.${pet.mood}`) });
  return {
    hasPet: true,
    title: pet.name,
    line,
    level: isEgg ? '' : ctx.t('pet.level', { level: pet.level }),
    wellbeing: round(pet.wellbeing),
    wellbeingLabel: ctx.t('pet.wellbeing'),
    asleep,
    isEgg,
    needs,
    at: now.toISOString(),
    url,
  };
}

export interface WidgetTimelineEntry {
  date: Date;
  props: PetWidgetProps;
}

/**
 * A timeline of predicted states (iOS WidgetKit shows each entry at its time),
 * so the widget stays plausible while the app is closed. The server stays
 * authoritative: the app replaces the timeline with every fresh view.
 */
export function petWidgetTimeline(
  view: PetView | null,
  now: Date,
  ctx: WidgetContext,
  opts: { hours?: number; stepMinutes?: number } = {},
): WidgetTimelineEntry[] {
  const hours = Math.min(Math.max(opts.hours ?? 6, 1), 24);
  const stepMs = Math.max(opts.stepMinutes ?? 30, 15) * 60_000;
  const count = view ? Math.floor((hours * 3_600_000) / stepMs) + 1 : 1;
  const entries: WidgetTimelineEntry[] = [];
  for (let i = 0; i < count; i++) {
    const date = new Date(now.getTime() + i * stepMs);
    entries.push({ date, props: petWidgetProps(view, date, ctx) });
  }
  return entries;
}

export interface SleepActivityProps {
  name: string;
  /** "Pip is asleep." */
  line: string;
  /** 0..100 energy now. */
  energy: number;
  energyLabel: string;
  /** When the pet fell asleep (ISO). */
  since: string;
  /** Predicted wake-up (ISO) if it happens within the horizon, else null. */
  wakeAt: string | null;
  wakeLabel: string;
  /** Shown once the activity is stale (the app did not run since wakeAt). */
  staleLine: string;
  url: string;
}

/**
 * When a sleeping pet will wake on its own, predicted with the same rules the
 * server uses (deterministic per pet). Null when awake or beyond the horizon.
 */
export function predictWake(view: PetView, now: Date, horizonMs = 12 * 3_600_000): Date | null {
  let state = evaluatePet(recordFromView(view), now, 0).state;
  if (state.mode !== 'asleep') return null;
  const stepMs = rulesFor(state.rulesVersion).stepMs;
  const end = now.getTime() + horizonMs;
  for (let t = Date.parse(state.simulatedUntil) + stepMs; t <= end; t += stepMs) {
    state = simulate(state, new Date(t), view.id).state;
    if (state.mode !== 'asleep') return new Date(Date.parse(state.activitySince));
  }
  return null;
}

/**
 * Props for the "sleeping pet" Live Activity (iOS Lock Screen and Dynamic
 * Island). Null when the pet is not asleep: the app then ends the activity.
 */
export function sleepActivityProps(
  view: PetView | null,
  now: Date,
  ctx: WidgetContext,
): SleepActivityProps | null {
  if (!view) return null;
  const pet = evaluatePet(recordFromView(view), now, 0);
  if (pet.state.mode !== 'asleep') return null;
  const wake = predictWake(view, now);
  return {
    name: pet.name,
    line: ctx.t('widgets.sleeping', { name: pet.name }),
    energy: round(pet.state.needs.energy),
    energyLabel: ctx.t('pet.needs.energy'),
    since: pet.state.activitySince,
    wakeAt: wake ? wake.toISOString() : null,
    wakeLabel: ctx.t('widgets.wakesAround'),
    staleLine: ctx.t('widgets.maybeAwake', { name: pet.name }),
    url: `${ctx.scheme ?? DEFAULT_SCHEME}pet`,
  };
}
