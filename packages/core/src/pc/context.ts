import {
  PC_NEEDS_INPUT,
  type PcAction,
  type PcAiAction,
  type PcCommandView,
  type PcPast,
} from '@pet-agent/protocol';
import { escapeData } from '../ai/prompt';

/**
 * One conversation out of chat messages and PC tasks (ADR 0037). The pet's chat
 * replies and ChatGPT's work on the PC are separate requests; both get the same
 * account of what was said and done before.
 */

export interface TalkMessage {
  role: 'user' | 'pet';
  kind: string;
  content: string;
  createdAt: string;
}

/** `pc`: how the task in the line before ended. */
export interface TalkLine {
  role: 'user' | 'pet' | 'pc';
  content: string;
}

const PAST_TEXT_MAX = 600;
const PAST_STEPS = 12;
/** A task starts shortly after its message; by hand ("run on the PC") a little later. */
const STARTS_WITHIN_MS = 60 * 60_000;
/** The clocks of the PC and the server may differ. */
const CLOCK_SKEW_MS = 2 * 60_000;

/** Counts like `PcPastSchema` (UTF-16 units) and never cuts an emoji in half. */
const clip = (text: string, max: number) =>
  text.length <= max ? text : `${text.slice(0, max - 1).replace(/[\ud800-\udbff]$/, '')}…`;

function stepWords(action: PcAction | PcAiAction): string {
  switch (action.type) {
    case 'play':
    case 'pause':
      return `${action.type} music`;
    case 'open':
      return `open ${action.app}`;
    case 'look':
      return `look at ${action.app}`;
    case 'screenshot':
      return `screenshot of ${action.app}`;
    case 'click':
      return `click "${action.label}" in ${action.app}`;
    case 'type':
      // Never the text itself: it can be a password or a key.
      return `type text in ${action.app}`;
    case 'draw':
      return `draw ${action.what}`;
    case 'tool':
      return `tool ${action.tool} of ${action.server}`;
  }
}

export interface PcRunEnd {
  status: string;
  /** Without the steps that never started. */
  steps: readonly { action: PcAction | PcAiAction; failure: string | null }[];
  message: string | null;
  failure: string | null;
  conversationId?: string | null;
}

/** What a model is told about a finished task. Pictures and paths are not part of it. */
export function pcPast(text: string, at: string, end: PcRunEnd): PcPast {
  const steps = end.steps
    .slice(-PAST_STEPS)
    .map((s) => stepWords(s.action) + (s.failure ? ` (failed: ${s.failure})` : ''));
  const result = [
    end.failure === PC_NEEDS_INPUT
      ? 'not finished, waits for the answer of the user'
      : end.failure
        ? `${end.status} (${end.failure})`
        : end.status,
    ...(end.message ? [clip(end.message, 400)] : []),
    ...(steps.length > 0 ? [`Steps: ${steps.join('; ')}`] : []),
  ].join('. ');
  return {
    text,
    at,
    result: clip(result, PAST_TEXT_MAX),
    ...(end.conversationId ? { conversationId: end.conversationId } : {}),
  };
}

export const pastOfCommand = (c: PcCommandView): PcPast =>
  pcPast(c.text, c.createdAt, {
    ...c,
    steps: c.steps.map((s) => ({
      action: s.action,
      failure: s.state.kind === 'failed' ? s.state.failure : null,
    })),
  });

/**
 * Chat messages and PC tasks in order. A task that came from a chat message
 * follows that message; one given directly stands at its own time and is left
 * out if that is after `until`.
 */
export function joinTalk(
  messages: readonly TalkMessage[],
  tasks: readonly PcPast[],
  until?: string,
): (TalkLine & { task?: PcPast })[] {
  const time = (iso: string) => Date.parse(iso);
  const rows = messages
    .filter((m) => m.kind === 'chat' || m.kind === 'proactive')
    .map((m) => ({ at: time(m.createdAt), message: m, tasks: [] as PcPast[] }));
  const alone: { at: number; task: PcPast }[] = [];
  // Newest first, so that of two equal sentences each task finds its own.
  for (const task of [...tasks].sort((a, b) => time(b.at) - time(a.at))) {
    const at = time(task.at);
    const same = rows.filter(
      (r) =>
        r.message.role === 'user' &&
        r.tasks.length === 0 &&
        r.message.content.trim() === task.text.trim() &&
        r.at <= at + CLOCK_SKEW_MS &&
        r.at >= at - STARTS_WITHIN_MS,
    );
    // A message after the task is its own only if there is none before it: the
    // same sentence may have been said again meanwhile.
    const row = same.findLast((r) => r.at <= at) ?? same[0];
    if (row) row.tasks.push(task);
    else if (until === undefined || at <= time(until)) alone.push({ at, task });
  }
  const result = (task: PcPast) => ({ role: 'pc' as const, content: task.result, task });
  return [
    ...rows.map((r) => ({
      at: r.at,
      lines: [{ role: r.message.role, content: r.message.content }, ...r.tasks.map(result)],
    })),
    ...alone.map(({ at, task }) => ({
      at,
      lines: [{ role: 'user' as const, content: task.text }, result(task)],
    })),
  ]
    .sort((a, b) => a.at - b.at)
    .flatMap((r): (TalkLine & { task?: PcPast })[] => r.lines);
}

/** Where a task belongs; `startedAt` counts only for tasks that do not say where they were given. */
export interface TalkPlace {
  id: string;
  startedAt: string;
}

/** Only the tasks of this conversation (ADR 0038); null = without a chat, all of them. */
export const tasksOf = <T extends Pick<PcPast, 'at' | 'conversationId'>>(
  tasks: readonly T[],
  place: TalkPlace | null,
): T[] =>
  place === null
    ? [...tasks]
    : tasks.filter((t) =>
        t.conversationId
          ? t.conversationId === place.id
          : Date.parse(t.at) >= Date.parse(place.startedAt),
      );

const CONTEXT_LINES = 16;
const CONTEXT_CHARS = 4000;
const NAMES = { user: 'User', pet: 'Pet', pc: 'Result on the PC' } as const;

/**
 * What was said and done before a wish, for ChatGPT's work on the PC; null if
 * nothing. The wish itself and what came after it are left out.
 */
export function pcContext(
  wish: { text: string; at: string },
  messages: readonly TalkMessage[],
  tasks: readonly PcPast[],
): string | null {
  const now: PcPast = { ...wish, result: '' };
  const lines = joinTalk(messages, [...tasks, now]);
  const before = lines.slice(0, lines.findIndex((l) => l.task === now) - 1);
  const out: string[] = [];
  let used = 0;
  for (const line of before.slice(-CONTEXT_LINES).reverse()) {
    const text = `${NAMES[line.role]}: ${escapeData(clip(line.content, PAST_TEXT_MAX))}`;
    if (used + text.length > CONTEXT_CHARS) break;
    used += text.length + 1;
    out.unshift(text);
  }
  return out.length > 0 ? out.join('\n') : null;
}
