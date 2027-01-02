import { asksUser, pcContext, pcPast, tasksOf } from '@pet-agent/core';
import { PC_NEEDS_INPUT, PC_PAST_MAX, type PcPast } from '@pet-agent/protocol';
import { emitTo, listen } from '@tauri-apps/api/event';
import { useCallback, useEffect, useRef, useState } from 'react';
import { aiFailureKey, aiRun, aiStop, chooseModel, planWithoutAi, withEvent } from '../lib/chatgpt';
import type { HubState } from '../lib/bridge';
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
  failure: string | null;
  /** When it was given, by whom, and the last chat message at its start. */
  at: string;
  account: string | null;
  after: string | null;
  /** Once it has ended; null too if nothing of it may leave this PC. */
  past: PcPast | null;
}

/** Older ones leave the panel; their pictures take memory. */
const MAX_RUNS = 12;

/** One line for the pet's bubble. */
function lineOf(run: PcRunView): string {
  if (run.result) return run.result;
  const step = run.steps.findLast((s) => s.state !== 'waiting' && s.state !== 'skipped');
  if (run.busy && (run.thinking || !step)) return t('desktop.ai.thinking');
  if (!step) return t('desktop.pc.state.skipped');
  const { key, params } = stepLabel(step.action);
  return `${t(key, params)}: ${t(stateKey(step.state))}`;
}

/** Tells the pet window, which keeps only the last state it got. */
function publish(run: PcRunView): void {
  const state: PcRunState = {
    id: run.id,
    busy: run.busy,
    line: lineOf(run),
    asks: asksUser(run),
    past: run.past,
  };
  void emitTo('pet', PC_RUN_STATE_EVENT, state);
}

/** Runs the PC tasks of the shared input, one at a time (ADR 0028, 0029, 0036). */
export function usePcRunner(chatgpt: ChatGptConnection, hub: HubState) {
  /** Oldest first. */
  const [runs, setRuns] = useState<PcRunView[]>([]);
  const run = runs.at(-1) ?? null;
  const working = useRef(false);
  const waiting = useRef<{ req: PcRunRequest; account: string | null; at: string }[]>([]);
  /** A request sent twice (same id) runs once. */
  const taken = useRef(new Set<string>());
  /** Tasks given here, oldest first; only as long as the same person is signed in. */
  const done = useRef<{ email: string | null; past: PcPast[] }>({ email: null, past: [] });

  const runOne = useCallback(
    async (req: PcRunRequest, at: string) => {
      const settings = loadSettings(localStorage);
      if (!settings.pcControl) return;
      const patch = (p: Partial<PcRunView> | ((r: PcRunView) => Partial<PcRunView>)) =>
        setRuns((all) =>
          all.map((r) => (r.id === req.id ? { ...r, ...(typeof p === 'function' ? p(r) : p) } : r)),
        );
      const begun: PcRunView = {
        ...req,
        busy: true,
        steps: [],
        thinking: false,
        stoppable: false,
        stopping: false,
        result: null,
        failure: null,
        at,
        account: hub.email,
        after: hub.chat?.messages.at(-1)?.id ?? null,
        past: null,
      };
      setRuns((all) => [...all, begun].slice(-MAX_RUNS));
      // Start and end are sent here, not after rendering: when the next task
      // follows at once, React may never render this one's last state.
      publish(begun);
      const german = locale === 'de';
      const model = chatgpt.ready ? chooseModel(chatgpt.models, settings.aiModel) : null;
      const simple = planWithoutAi(req.text);
      let result: string | null = null;
      const account = hub.email;
      if (done.current.email !== account) done.current = { email: account, past: [] };
      let steps: PcStep[] = [];
      const showSteps = (next: PcStep[]) => {
        steps = next;
        patch({ steps });
      };
      let message: string | null = null;
      let failure: string | null = null;
      try {
        if (!simple && model) {
          patch({ stoppable: true, thinking: true });
          // The chat goes to ChatGPT only if ChatGPT also writes the chat replies.
          // Another conversation may be open by now: its messages do not belong here.
          const id = req.conversationId;
          const talk = hub.chat?.conversations.find((c) => c.id === id);
          const place = id ? { id, startedAt: talk?.startedAt ?? at } : null;
          const chat =
            hub.chat?.sharedWithChatGpt && hub.chat.conversation?.id === id
              ? hub.chat.messages
              : [];
          const context = pcContext(
            { text: req.text, at },
            chat,
            tasksOf([...done.current.past, ...hub.webPast], place),
          );
          const end = await aiRun(req.text, context, model, german, (event) => {
            patch({ thinking: event.kind !== 'step' });
            showSteps(withEvent(steps, event));
          });
          if (end.ok) {
            result = message = end.value.message.trim() || null;
            if (end.value.asks) failure = PC_NEEDS_INPUT;
          } else {
            failure = end.failure;
            result = t(aiFailureKey(end.failure));
            void chatgpt.refresh();
          }
        } else {
          const plan = simple ? ({ ok: true, steps: simple } as const) : planFromText(req.text);
          if (plan.ok) {
            await runPlan(plan.steps, (action) => pcRun(action, german), showSteps);
          } else {
            const hint = chatgpt.ready ? '' : ` ${t('desktop.ai.hint')}`;
            failure = 'not_understood';
            result = t('desktop.pc.notUnderstood', { clause: plan.clause }) + hint;
          }
        }
      } catch {
        failure = 'failed';
        result = t('errors.generic');
      } finally {
        // After a failed step the rest is skipped.
        const last = steps.findLast((s) => typeof s.state === 'object')?.state;
        if (!failure && !message && typeof last === 'object' && !last.ok) {
          failure = last.failure;
          // The steps are folded: the reason stands in sight.
          result = t(stateKey(last));
        }
        // A sentence with its own words that ran without ChatGPT never left this
        // PC (it can hold a password), so later requests do not get it either.
        const stayedHere = !simple && !model;
        const past = pcPast(req.text, at, {
          status: failure && failure !== PC_NEEDS_INPUT ? 'failed' : 'completed',
          steps: steps.flatMap(({ action, state }) =>
            state === 'waiting' || state === 'skipped'
              ? []
              : [
                  {
                    action,
                    failure: typeof state === 'object' && !state.ok ? state.failure : null,
                  },
                ],
          ),
          message,
          failure,
          conversationId: req.conversationId,
        });
        if (!stayedHere && done.current.email === account) {
          done.current.past = [...done.current.past, past].slice(-PC_PAST_MAX);
        }
        const ended: PcRunView = {
          ...begun,
          busy: false,
          steps,
          result,
          failure,
          past: stayedHere ? null : past,
        };
        setRuns((all) => all.map((r) => (r.id === req.id ? ended : r)));
        publish(ended);
      }
    },
    [chatgpt, hub],
  );

  const latest = useRef({ runOne, account: hub.email });
  useEffect(() => {
    latest.current = { runOne, account: hub.email };
  }, [runOne, hub.email]);
  /** Several messages can be handed over at once: they run one after the other. */
  const start = useCallback(async (req: PcRunRequest) => {
    if (taken.current.has(req.id)) return;
    taken.current.add(req.id);
    // When it was given, not when its turn comes: that finds its chat message.
    const at = new Date().toISOString();
    waiting.current.push({ req, account: latest.current.account, at });
    if (working.current) return;
    working.current = true;
    try {
      for (let next; (next = waiting.current.shift());) {
        // Nobody else's PC task runs after another person signed in.
        if (next.account === latest.current.account) {
          await latest.current.runOne(next.req, next.at);
        }
      }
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
    if (run) publish(run);
  }, [run]);

  const stop = useCallback(() => {
    waiting.current = [];
    setRuns((all) => all.map((r) => (r.busy && r.stoppable ? { ...r, stopping: true } : r)));
    void aiStop();
  }, []);

  return { runs, run, start, stop };
}
export type PcRunner = ReturnType<typeof usePcRunner>;
