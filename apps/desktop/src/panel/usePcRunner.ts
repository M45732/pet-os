import { emitTo, listen } from '@tauri-apps/api/event';
import { useCallback, useEffect, useRef, useState } from 'react';
import { aiFailureKey, aiRun, aiStop, chooseModel, planWithoutAi, withEvent } from '../lib/chatgpt';
import { locale, t } from '../lib/i18n';
import { pcRun } from '../lib/native';
import { planFromText, runPlan, stateKey, stepLabel, type PcStep } from '../lib/pc-control';
import {
  PC_RUN_EVENT,
  PC_RUN_STATE_EVENT,
  PcRunRequestSchema,
  type PcRunRequest,
  type PcRunState,
} from '../lib/pc-run';
import { loadSettings } from '../lib/settings';
import type { ChatGptConnection } from './ChatGpt';

export interface PcRunView extends PcRunRequest {
  busy: boolean;
  steps: PcStep[];
  thinking: boolean;
  /** ChatGPT works on it, which can be stopped. */
  stoppable: boolean;
  stopping: boolean;
  /** Last words: ChatGPT's answer or why it did not work. */
  result: string | null;
}

/** One line for the pet's bubble. */
function lineOf(run: PcRunView): string {
  if (run.result) return run.result;
  const step = run.steps.findLast((s) => s.state !== 'waiting' && s.state !== 'skipped');
  if (run.busy && (run.thinking || !step)) return t('desktop.ai.thinking');
  if (!step) return t('desktop.pc.state.skipped');
  const { key, params } = stepLabel(step.action);
  return `${t(key, params)}: ${t(stateKey(step.state))}`;
}

/** Runs the PC tasks of the shared input, one at a time (ADR 0028, 0029, 0036). */
export function usePcRunner(chatgpt: ChatGptConnection) {
  const [run, setRun] = useState<PcRunView | null>(null);
  const working = useRef(false);
  const waiting = useRef<PcRunRequest[]>([]);
  /** A request sent twice (same id) runs once. */
  const taken = useRef(new Set<string>());

  const runOne = useCallback(
    async (req: PcRunRequest) => {
      const settings = loadSettings(localStorage);
      if (!settings.pcControl) return;
      const patch = (p: Partial<PcRunView> | ((r: PcRunView) => Partial<PcRunView>)) =>
        setRun((r) => (r?.id === req.id ? { ...r, ...(typeof p === 'function' ? p(r) : p) } : r));
      setRun({
        ...req,
        busy: true,
        steps: [],
        thinking: false,
        stoppable: false,
        stopping: false,
        result: null,
      });
      const german = locale === 'de';
      const model = chatgpt.ready ? chooseModel(chatgpt.models, settings.aiModel) : null;
      const simple = planWithoutAi(req.text);
      let result: string | null = null;
      try {
        if (!simple && model) {
          patch({ stoppable: true, thinking: true });
          const done = await aiRun(req.text, model, german, (event) =>
            patch((r) => ({ thinking: event.kind !== 'step', steps: withEvent(r.steps, event) })),
          );
          if (done.ok) result = done.value || null;
          else {
            result = t(aiFailureKey(done.failure));
            void chatgpt.refresh();
          }
        } else {
          const plan = simple ? ({ ok: true, steps: simple } as const) : planFromText(req.text);
          if (plan.ok) {
            await runPlan(
              plan.steps,
              (action) => pcRun(action, german),
              (steps) => patch({ steps }),
            );
          } else {
            const hint = chatgpt.ready ? '' : ` ${t('desktop.ai.hint')}`;
            result = t('desktop.pc.notUnderstood', { clause: plan.clause }) + hint;
          }
        }
      } catch {
        result = t('errors.generic');
      } finally {
        patch({ busy: false, stoppable: false, thinking: false, stopping: false, result });
      }
    },
    [chatgpt],
  );

  const latest = useRef(runOne);
  useEffect(() => {
    latest.current = runOne;
  }, [runOne]);
  /** Several messages can be handed over at once: they run one after the other. */
  const start = useCallback(async (req: PcRunRequest) => {
    if (taken.current.has(req.id)) return;
    taken.current.add(req.id);
    waiting.current.push(req);
    if (working.current) return;
    working.current = true;
    try {
      for (let next; (next = waiting.current.shift());) await latest.current(next);
    } finally {
      working.current = false;
    }
  }, []);
  useEffect(() => {
    const un = listen<unknown>(PC_RUN_EVENT, ({ payload }) => {
      const req = PcRunRequestSchema.safeParse(payload);
      if (req.success) void start(req.data);
    });
    return () => void un.then((f) => f());
  }, [start]);

  useEffect(() => {
    if (!run) return;
    const state: PcRunState = { id: run.id, busy: run.busy, line: lineOf(run) };
    void emitTo('pet', PC_RUN_STATE_EVENT, state);
  }, [run]);

  const stop = useCallback(() => {
    waiting.current = [];
    setRun((r) => (r?.stoppable ? { ...r, stopping: true } : r));
    void aiStop();
  }, []);

  return { run, start, stop };
}
export type PcRunner = ReturnType<typeof usePcRunner>;
