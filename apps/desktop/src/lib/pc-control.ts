import type { MessageKey } from '@pet-agent/i18n';

/**
 * PC control prototype (ADR 0028). This file only turns a sentence into named
 * actions, with fixed rules and without AI. Whether an action may run is decided
 * by the user in a native dialog that Rust opens (`pc_control.rs`).
 */
export type PcApp = 'spotify' | 'notepad' | 'calculator';

export type PcAction =
  | { type: 'open'; app: PcApp }
  | { type: 'play' }
  | { type: 'pause' }
  | { type: 'click'; app: PcApp; label: string };

export type PcPlan = { ok: true; steps: PcAction[] } | { ok: false; clause: string };

export const PC_TEXT_MAX = 200;

const APPS: Record<string, PcApp> = {
  spotify: 'spotify',
  notepad: 'notepad',
  editor: 'notepad',
  calculator: 'calculator',
  rechner: 'calculator',
  taschenrechner: 'calculator',
};

const ARTICLE = String.raw`(?:(?:die|den|das|der|the|my|meine|meinen|some|etwas)\s+)?`;
const MUSIC = String.raw`(?:musik|music|wiedergabe|playback)`;
const APP = `(${Object.keys(APPS).join('|')})`;

const rule = (source: string) => new RegExp(`^${source}$`, 'iu');

const PLAY = [
  rule(String.raw`(?:starte?|spiele?|play|start)\s+${ARTICLE}${MUSIC}(?:\s+ab)?`),
  rule(String.raw`(?:mach|mache|schalte?|turn on)\s+${ARTICLE}${MUSIC}(?:\s+(?:an|ein))?`),
];
const PAUSE = [
  rule(String.raw`(?:pausiere?|stoppe?|pause|stop)\s+${ARTICLE}${MUSIC}`),
  rule(String.raw`(?:mach|mache|schalte?)\s+${ARTICLE}${MUSIC}\s+aus`),
];
const OPEN = [
  rule(String.raw`(?:öffne|starte?|open|start|launch)\s+${ARTICLE}${APP}`),
  rule(String.raw`(?:mach|mache)\s+${ARTICLE}${APP}\s+auf`),
];
const CLICK = [
  rule(
    String.raw`(?:klicke?|drücke?|click|press)\s+(?:(?:auf|on)\s+)?(.+?)\s+(?:in|im)\s+${ARTICLE}${APP}`,
  ),
  rule(String.raw`(?:klicke?|drücke?)\s+(?:in|im)\s+${ARTICLE}${APP}\s+(?:auf\s+)?(?<label>.+)`),
];

/** Splits at "und", "and", "dann", "then" and commas, but never inside quotes. */
function clauses(text: string): string[] {
  const quoted: string[] = [];
  const masked = text.replace(/["„“”]([^"„“”]*)["„“”]/gu, (_, inner: string) => {
    quoted.push(inner.trim());
    return `\uE000${quoted.length - 1}\uE000`;
  });
  return masked
    .split(
      /\s*,\s*(?:(?:und|and)\s+)?(?:(?:dann|then)\s+)?|\s+(?:und|and)\s+(?:(?:dann|then)\s+)?/iu,
    )
    .map((c) =>
      c
        .replace(/\uE000(\d+)\uE000/gu, (_, i: string) => quoted[Number(i)] ?? '')
        .replace(/[.!?]+$/u, '')
        .replace(/^(?:bitte|please)\s+|\s+(?:bitte|please)$/giu, '')
        .trim(),
    )
    .filter(Boolean);
}

function parseClause(clause: string): PcAction | null {
  if (PLAY.some((r) => r.test(clause)) && !PAUSE.some((r) => r.test(clause))) {
    return { type: 'play' };
  }
  if (PAUSE.some((r) => r.test(clause))) return { type: 'pause' };
  for (const r of OPEN) {
    const app = APPS[r.exec(clause)?.[1]?.toLowerCase() ?? ''];
    if (app) return { type: 'open', app };
  }
  for (const r of CLICK) {
    const m = r.exec(clause);
    if (!m) continue;
    const label = m.groups?.label ?? m[1];
    const app = APPS[(m.groups?.label ? m[1] : m[2])?.toLowerCase() ?? ''];
    if (app && label) return { type: 'click', app, label };
  }
  return null;
}

/** All or nothing: one clause the pet does not understand stops the whole plan. */
export function planFromText(text: string): PcPlan {
  const parts = clauses(text.replace(/\s+/gu, ' ').trim().slice(0, PC_TEXT_MAX));
  if (parts.length === 0) return { ok: false, clause: text.trim() };
  const steps: PcAction[] = [];
  for (const clause of parts) {
    const step = parseClause(clause);
    if (!step) return { ok: false, clause };
    steps.push(step);
  }
  return { ok: true, steps };
}

export const PC_OUTCOMES = ['opened', 'done', 'already', 'clicked'] as const;
export const PC_FAILURES = [
  'unsupported',
  'winapp_missing',
  'invalid',
  'busy',
  'denied',
  'expired',
  'app_not_installed',
  'app_not_open',
  'not_found',
  'ambiguous',
  'not_verified',
  'failed',
] as const;
export type PcOutcome = (typeof PC_OUTCOMES)[number];
export type PcFailure = (typeof PC_FAILURES)[number];
export type PcResult = { ok: true; outcome: PcOutcome } | { ok: false; failure: PcFailure };

export interface PcStep {
  action: PcAction;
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

export function stepLabel(action: PcAction): {
  key: MessageKey;
  app?: MessageKey;
  label?: string;
} {
  switch (action.type) {
    case 'open':
      return { key: 'desktop.pc.step.open', app: `desktop.pc.app.${action.app}` };
    case 'play':
      return { key: 'desktop.pc.step.play' };
    case 'pause':
      return { key: 'desktop.pc.step.pause' };
    case 'click':
      return {
        key: 'desktop.pc.step.click',
        app: `desktop.pc.app.${action.app}`,
        label: action.label,
      };
  }
}

export function stateKey(state: PcStep['state']): MessageKey {
  if (typeof state === 'string') return `desktop.pc.state.${state}`;
  return state.ok ? `desktop.pc.outcome.${state.outcome}` : `desktop.pc.failure.${state.failure}`;
}
