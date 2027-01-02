import { PC_TEXT_MAX, type PcAction } from '@pet-agent/protocol';
import { detectCrisis } from '../ai/safety';
import { planFromText } from './plan';

/** Chat and PC tasks share one input (ADR 0036): these rules say where a text goes. */

/**
 * Simple sentences run without ChatGPT and cost no quota. Writing is the
 * exception: "write a poem" must not type the words "a poem".
 */
export function planWithoutAi(text: string): PcAction[] | null {
  const plan = planFromText(text);
  return plan.ok && plan.steps.every((s) => s.type !== 'type') ? plan.steps : null;
}

export interface SayOptions {
  /** The chat takes messages (signed in, consent given). */
  chat: boolean;
  /** A PC takes tasks from here. */
  pc: boolean;
  /** The pet's reply can hand a message over to the PC, so unclear ones may go to the chat. */
  petDecides: boolean;
  /** The last PC task ended with a question (ADR 0041). */
  answersPc?: boolean;
}

/** Fixed sentences go straight to the PC, everything else is a chat message; null = neither works. */
export function routeText(
  text: string,
  { chat, pc, petDecides, answersPc = false }: SayOptions,
): 'chat' | 'pc' | null {
  if (!pc) return chat ? 'chat' : null;
  if (!chat) return 'pc';
  if (text.trim().length > PC_TEXT_MAX) return 'chat';
  if (planWithoutAi(text)) return 'pc';
  // Nobody else can hand the answer over; a cry for help always reaches the chat.
  if (answersPc && !petDecides && detectCrisis(text) === 'none') return 'pc';
  // "Write a poem in rhymes" looks like typing into an app called "rhymes".
  return !petDecides && planFromText(text).ok ? 'pc' : 'chat';
}

/** A late answer must not start something on the PC that nobody expects any more. */
export const PC_WISH_TTL_MS = 5 * 60_000;

export interface PcWish {
  text: string;
  /** Where it was said: another conversation may be open by the time it starts (ADR 0038). */
  conversationId: string | undefined;
}

/**
 * Messages sent from here whose reply may say "this is for the PC". Only the
 * client that sent a message starts it, once, and with the user's own words.
 */
export function createPcWishes(now: () => number) {
  const open = new Map<string, { wish: PcWish; until: number }>();
  return {
    sent(taskId: string, text: string, conversationId?: string): void {
      open.set(taskId, { wish: { text, conversationId }, until: now() + PC_WISH_TTL_MS });
    },
    /** What to run now, given the tasks that the pet handed over. */
    take(pcTasks: readonly string[]): PcWish[] {
      const due: PcWish[] = [];
      for (const [id, { wish, until }] of open) {
        const late = until <= now();
        const handedOver = pcTasks.includes(id);
        if (handedOver && !late) due.push(wish);
        if (handedOver || late) open.delete(id);
      }
      return due;
    },
  };
}
