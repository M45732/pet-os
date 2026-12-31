import type { MessageKey } from '@pet-agent/i18n';
import { z } from 'zod';

/**
 * PC control prototype (ADR 0028). This file only turns a sentence into named
 * actions, with fixed rules and without AI. Whether an action may run is decided
 * by the user in a native dialog that Rust opens (`pc_control.rs`).
 */
export const PcActionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('open'), app: z.string() }),
  z.object({ type: z.literal('play') }),
  z.object({ type: z.literal('pause') }),
  z.object({ type: z.literal('click'), app: z.string(), label: z.string() }),
  z.object({
    type: z.literal('type'),
    app: z.string(),
    text: z.string(),
    field: z.string().nullish(),
  }),
  z.object({ type: z.literal('screenshot'), app: z.string() }),
]);
export type PcAction = z.infer<typeof PcActionSchema>;

/** Steps that only ChatGPT can name (ADR 0029). */
export type AiAction = { type: 'look'; app: string } | { type: 'draw'; what: string };

export type PcPlan = { ok: true; steps: PcAction[] } | { ok: false; clause: string };

export const PC_TEXT_MAX = 500;

const ARTICLE = String.raw`(?:(?:die|den|das|der|dem|the|my|meine|meinen|meinem|some|etwas)\s+)?`;
const MUSIC = String.raw`(?:musik|music|wiedergabe|playback)`;
const IN = String.raw`(?:in|im|ins|into|bei)\s+`;
const APP = String.raw`(?<app>.+?)`;
const LABEL = String.raw`(?<label>.+)`;
const TEXT = String.raw`(?<text>.+)`;
const FIELD = String.raw`(?:das\s+|the\s+)?(?:feld|textfeld|field)\s+(?<field>.+)`;
const CLICK_VERB = String.raw`(?:klicke?|drücke?|click|press)\s+`;
const WRITE_VERB = String.raw`(?:schreibe?|tippe?|gib|write|type|enter)\s+`;
const PHOTO = String.raw`(?:screenshot|bildschirmfoto|screen shot)`;

const rule = (source: string) => new RegExp(`^${source}$`, 'iu');

const PAUSE = [
  rule(String.raw`(?:pausiere?|stoppe?|pause|stop)\s+${ARTICLE}${MUSIC}`),
  rule(String.raw`(?:mach|mache|schalte?)\s+${ARTICLE}${MUSIC}\s+aus`),
];
const PLAY = [
  rule(String.raw`(?:starte?|spiele?|play|start)\s+${ARTICLE}${MUSIC}(?:\s+ab)?`),
  rule(String.raw`(?:mach|mache|schalte?|turn on)\s+${ARTICLE}${MUSIC}(?:\s+(?:an|ein))?`),
];
const SCREENSHOT = [
  rule(
    String.raw`(?:(?:mach|mache|erstelle?|take|make)\s+)?(?:(?:einen|ein|a)\s+)?${PHOTO}\s+(?:von|vom|of)\s+${ARTICLE}${APP}`,
  ),
];
const TYPE = [
  rule(`${WRITE_VERB}${TEXT}\\s+${IN}${FIELD}\\s+(?:in|im|von|of)\\s+${ARTICLE}${APP}(?:\\s+ein)?`),
  rule(`${WRITE_VERB}${TEXT}\\s+${IN}${ARTICLE}${APP}(?:\\s+ein)?`),
];
const CLICK = [
  rule(String.raw`${CLICK_VERB}(?:in|im)\s+${ARTICLE}${APP}\s+auf\s+${LABEL}`),
  rule(String.raw`${CLICK_VERB}(?:(?:auf|on)\s+)?${LABEL}\s+${IN}${ARTICLE}${APP}`),
];
const OPEN = [
  rule(String.raw`(?:öffne|starte?|open|start|launch)\s+${ARTICLE}${APP}`),
  rule(String.raw`(?:mach|mache)\s+${ARTICLE}${APP}\s+auf`),
];

interface Clause {
  /** Quoted parts are replaced by placeholders, so no rule cuts them. */
  masked: string;
  unmask: (text: string) => string;
}

/** Each opening mark with its closing one, so other marks inside stay text. */
const QUOTED = /"[^"]*"|„[^„“”]*[“”]|„[^"]*"|“[^“”]*[“”]|“[^"]*"/gu;

/** Splits at "und", "and", "dann", "then" and commas, but never inside quotes. */
function clauses(text: string): Clause[] {
  const quoted: string[] = [];
  const hidden = text.replace(QUOTED, (all) => {
    quoted.push(all.slice(1, -1));
    return `\uE000${quoted.length - 1}\uE000`;
  });
  // Only now, so that spaces inside quotes stay as they are.
  const masked = hidden.replace(/\s+/gu, ' ').trim();
  const unmask = (part: string) =>
    part.replace(/\uE000(\d+)\uE000/gu, (_, i: string) => quoted[Number(i)] ?? '');
  return masked
    .split(
      /\s*,\s*(?:(?:und|and)\s+)?(?:(?:dann|then)\s+)?|\s+(?:und|and)\s+(?:(?:dann|then)\s+)?|\s+(?:dann|then)\s+/iu,
    )
    .map((c) =>
      c
        .replace(/[.!?]+$/u, '')
        .replace(/^(?:bitte|please)\s+|\s+(?:bitte|please)$/giu, '')
        .trim(),
    )
    .filter(Boolean)
    .map((c) => ({ masked: c, unmask }));
}

function parseClause({ masked, unmask }: Clause): PcAction | null {
  const match = (rules: RegExp[]) => {
    for (const r of rules) {
      const m = r.exec(masked);
      if (m) return (name: string) => unmask(m.groups?.[name] ?? '');
    }
    return null;
  };
  if (match(PAUSE)) return { type: 'pause' };
  if (match(PLAY)) return { type: 'play' };
  let get = match(SCREENSHOT);
  if (get) return { type: 'screenshot', app: get('app').trim() };
  get = match(TYPE);
  if (get) {
    const field = get('field').trim();
    return {
      type: 'type',
      app: get('app').trim(),
      text: get('text'),
      ...(field ? { field } : {}),
    };
  }
  get = match(CLICK);
  if (get) return { type: 'click', app: get('app').trim(), label: get('label').trim() };
  get = match(OPEN);
  if (get) return { type: 'open', app: get('app').trim() };
  return null;
}

/** All or nothing: one clause the pet does not understand stops the whole plan. */
export function planFromText(text: string): PcPlan {
  const parts = clauses(text.trim().slice(0, PC_TEXT_MAX));
  if (parts.length === 0) return { ok: false, clause: text.trim() };
  const steps: PcAction[] = [];
  for (const clause of parts) {
    const step = parseClause(clause);
    if (!step) return { ok: false, clause: clause.unmask(clause.masked) };
    steps.push(step);
  }
  return { ok: true, steps };
}

/** How often the pet asks, from strict to loose (Rust `trust.rs`, ADR 0032). */
export const PC_TRUST = ['always', 'critical', 'full'] as const;
export type PcTrustLevel = (typeof PC_TRUST)[number];

export const PC_OUTCOMES = ['opened', 'done', 'already', 'clicked', 'saved', 'drawn'] as const;
export const PC_FAILURES = [
  'unsupported',
  'winapp_missing',
  'invalid',
  'busy',
  'denied',
  'expired',
  'app_not_installed',
  'app_ambiguous',
  'app_not_open',
  'app_blocked',
  'not_found',
  'ambiguous',
  'no_field',
  'field_ambiguous',
  'password',
  'changed',
  'not_verified',
  'no_picture',
  'covered',
  'interrupted',
  'failed',
] as const;
export type PcOutcome = (typeof PC_OUTCOMES)[number];
export type PcFailure = (typeof PC_FAILURES)[number];
export type PcResult =
  /** `path` and `preview` (a data URL) belong to screenshots. */
  | { ok: true; outcome: PcOutcome; path?: string | null; preview?: string | null }
  | { ok: false; failure: PcFailure };

export interface PcStep {
  action: PcAction | AiAction;
  state: 'waiting' | 'running' | 'skipped' | PcResult;
}

/** Runs the steps in order; the first refusal or failure skips the rest. */
export async function runPlan(
  steps: readonly PcAction[],
  run: (action: PcAction) => Promise<PcResult>,
  onChange: (steps: PcStep[]) => void,
): Promise<void> {
  const view: PcStep[] = steps.map((action) => ({ action, state: 'waiting' }));
  const set = (i: number, state: PcStep['state']) => {
    view[i] = { ...view[i]!, state };
    onChange([...view]);
  };
  for (let i = 0; i < steps.length; i++) {
    set(i, 'running');
    const result = await run(steps[i]!);
    set(i, result);
    if (!result.ok) {
      for (let j = i + 1; j < steps.length; j++) set(j, 'skipped');
      return;
    }
  }
}

export function stepLabel(action: PcStep['action']): {
  key: MessageKey;
  params: Record<string, string>;
} {
  switch (action.type) {
    case 'play':
    case 'pause':
      return { key: `desktop.pc.step.${action.type}`, params: {} };
    case 'open':
    case 'screenshot':
    case 'look':
      return { key: `desktop.pc.step.${action.type}`, params: { app: action.app } };
    case 'draw':
      return { key: 'desktop.pc.step.draw', params: { what: action.what } };
    case 'click':
      return { key: 'desktop.pc.step.click', params: { app: action.app, label: action.label } };
    case 'type': {
      const { app, text, field } = action;
      return field
        ? { key: 'desktop.pc.step.typeField', params: { app, text, field } }
        : { key: 'desktop.pc.step.type', params: { app, text } };
    }
  }
}

export function stateKey(state: PcStep['state']): MessageKey {
  if (typeof state === 'string') return `desktop.pc.state.${state}`;
  return state.ok ? `desktop.pc.outcome.${state.outcome}` : `desktop.pc.failure.${state.failure}`;
}
