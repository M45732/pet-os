import { stepLabel, planFromText, type PcPlan } from '@pet-agent/core';
import type { MessageKey } from '@pet-agent/i18n';
import {
  PC_FAILURES,
  PC_OUTCOMES,
  PC_TEXT_MAX,
  PcActionSchema,
  PcAiActionSchema,
  type PcAction,
  type PcAiAction,
  type PcFailure,
  type PcOutcome,
} from '@pet-agent/protocol';

/**
 * PC control in the panel (ADR 0028). The rules that turn a sentence into named
 * actions live in `packages/core` (`pc/plan.ts`), because the API uses them too.
 * Whether an action may run is decided in Rust (`pc_control.rs`).
 */
export {
  PC_FAILURES,
  PC_OUTCOMES,
  PC_TEXT_MAX,
  PcActionSchema,
  PcAiActionSchema,
  planFromText,
  stepLabel,
};
export type { PcAction, PcFailure, PcOutcome, PcPlan };

/** Steps that only ChatGPT can name (ADR 0029). */
export type AiAction = PcAiAction;

/** How often the pet asks, from strict to loose (Rust `trust.rs`, ADR 0032). */
export const PC_TRUST = ['always', 'critical', 'full'] as const;
export type PcTrustLevel = (typeof PC_TRUST)[number];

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

export function stateKey(state: PcStep['state']): MessageKey {
  if (typeof state === 'string') return `desktop.pc.state.${state}`;
  return state.ok ? `desktop.pc.outcome.${state.outcome}` : `desktop.pc.failure.${state.failure}`;
}
