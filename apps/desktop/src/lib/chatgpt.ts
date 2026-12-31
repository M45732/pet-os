import type { MessageKey } from '@pet-agent/i18n';
import { Channel, invoke } from '@tauri-apps/api/core';
import { z } from 'zod';
import {
  PC_FAILURES,
  PC_OUTCOMES,
  PcActionSchema,
  planFromText,
  type PcAction,
  type PcStep,
} from './pc-control';

/**
 * The user's ChatGPT plan for free sentences (ADR 0029). Sign-in, tokens,
 * requests and the step loop live in Rust (`chatgpt.rs`, `pet_task.rs`); the
 * panel only starts a wish and shows what happens.
 */
export const AI_FAILURES = [
  'offline',
  'signed_out',
  'sign_in_failed',
  'sign_in_stopped',
  'sign_in_denied',
  'other_account',
  'no_plan_access',
  'not_eligible',
  'limit',
  'unavailable',
  'refused',
  'confused',
  'too_many_steps',
  'stopped',
  'busy',
] as const;
export type AiFailure = (typeof AI_FAILURES)[number];
export type AiResult<T> = { ok: true; value: T } | { ok: false; failure: AiFailure };

const StatusSchema = z.object({
  signed_in: z.boolean(),
  plan: z.boolean(),
  email: z.string().nullable(),
});
export type AiStatus = z.infer<typeof StatusSchema>;

const ModelsSchema = z.array(z.object({ id: z.string(), name: z.string() }));
export type AiModel = z.infer<typeof ModelsSchema>[number];

const EventSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('step'),
    action: z.union([
      PcActionSchema,
      z.object({ type: z.literal('look'), app: z.string() }),
      z.object({ type: z.literal('draw'), what: z.string() }),
    ]),
  }),
  z.object({
    kind: z.literal('done'),
    outcome: z.enum(PC_OUTCOMES),
    path: z.string().nullable(),
    preview: z.string().startsWith('data:image/png;base64,').nullable(),
  }),
  z.object({ kind: z.literal('failed'), failure: z.enum(PC_FAILURES) }),
]);
export type AiEvent = z.infer<typeof EventSchema>;

async function call<T>(
  schema: z.ZodType<T>,
  command: string,
  args?: Record<string, unknown>,
): Promise<AiResult<T>> {
  try {
    return { ok: true, value: schema.parse(await invoke(command, args)) };
  } catch (e) {
    const failure = z.enum(AI_FAILURES).safeParse(e);
    return { ok: false, failure: failure.success ? failure.data : 'unavailable' };
  }
}

export const aiStatus = () => call(StatusSchema, 'ai_status');
export const aiSignIn = (other: boolean) => call(StatusSchema, 'ai_sign_in', { other });
/** `false`: signed out here, but OpenAI did not confirm it. */
export const aiSignOut = () => call(z.boolean(), 'ai_sign_out');
export const aiModels = () => call(ModelsSchema, 'ai_models');
export const aiStop = () => invoke<void>('ai_stop');
export const aiUsage = () => invoke<boolean>('ai_usage');

/** One chat reply as plain text (ADR 0033). */
export const aiChat = (model: string, messages: readonly { role: string; content: string }[]) =>
  call(z.string(), 'ai_chat', { model, messages });

/** Resolves to ChatGPT's last words; empty when the user stopped a step. */
export function aiRun(
  wish: string,
  model: string,
  german: boolean,
  onEvent: (event: AiEvent) => void,
): Promise<AiResult<string>> {
  const events = new Channel<unknown>();
  events.onmessage = (raw) => {
    const event = EventSchema.safeParse(raw);
    if (event.success) onEvent(event.data);
  };
  return call(z.string(), 'ai_run', { wish, model, german, events });
}

/** Adds one event to the visible steps. */
export function withEvent(steps: readonly PcStep[], event: AiEvent): PcStep[] {
  if (event.kind === 'step') return [...steps, { action: event.action, state: 'running' }];
  const last = steps.at(-1);
  if (!last) return [];
  const state: PcStep['state'] =
    event.kind === 'done'
      ? { ok: true, outcome: event.outcome, path: event.path, preview: event.preview }
      : { ok: false, failure: event.failure };
  return [...steps.slice(0, -1), { ...last, state }];
}

/**
 * Simple sentences run without ChatGPT and cost no quota. Writing is the
 * exception: "write a poem" must not type the words "a poem".
 */
export function planWithoutAi(text: string): PcAction[] | null {
  const plan = planFromText(text);
  return plan.ok && plan.steps.every((s) => s.type !== 'type') ? plan.steps : null;
}

/** The saved choice if the account still has it, else OpenAI's first model. */
export function chooseModel(models: readonly AiModel[], saved: string | null): string | null {
  return (models.find((m) => m.id === saved) ?? models[0])?.id ?? null;
}

export const aiFailureKey = (failure: AiFailure): MessageKey => `desktop.ai.failure.${failure}`;
