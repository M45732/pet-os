import { tasksOf } from '@pet-agent/core';
import type { ChatMessageView } from '@pet-agent/protocol';
import type { ChatState } from './sync';

/** What the controls around a message may do right now; the server checks again. */
export interface ChatView {
  /** The user's last message, if another reply to it can be asked for. */
  regenerable: string | null;
  /** The reply that "regenerate" stands next to. */
  lastReply: string | null;
  /** The user's message stayed without an answer. */
  unanswered: boolean;
  editable: boolean;
  /** What the user might say next (ADR 0042): only right after the reply it came with. */
  suggestion: string | null;
}

export function chatView(
  chat: Pick<ChatState, 'messages' | 'pending' | 'consented'> | null,
): ChatView {
  const messages: readonly ChatMessageView[] = chat?.messages ?? [];
  const mine = messages.findLastIndex((m) => m.role === 'user');
  const after = messages.slice(mine + 1);
  const editable = chat !== null && chat.consented !== false;
  const open = chat?.pending === true;
  // Rule-based safety answers stay as they are (plan 25).
  const fixed = after.some((m) => m.kind === 'crisis' || m.kind === 'disclosure');
  const last = messages.at(-1);
  return {
    editable,
    suggestion: editable && !open && last?.role === 'pet' ? (last.suggestion ?? null) : null,
    unanswered: !open && mine >= 0 && after.length === 0,
    regenerable: editable && !open && !fixed ? (messages[mine]?.id ?? null) : null,
    lastReply: after.findLast((m) => m.kind === 'chat' || m.kind === 'notice')?.id ?? null,
  };
}

/** What the chat needs to know of a PC task to show it in place (ADR 0041). */
export interface ChatTask {
  id: string;
  text: string;
  /** When it was given. */
  at: string;
  conversationId?: string | null | undefined;
  busy: boolean;
}

/** The tasks of the conversation on screen; a running one is always in sight. */
export function tasksHere<T extends ChatTask>(
  tasks: readonly T[],
  chat: Pick<ChatState, 'conversation'> | null,
): T[] {
  if (chat === null) return [...tasks];
  const mine = new Set(
    chat.conversation
      ? tasksOf(tasks, chat.conversation)
      : tasks.filter((task) => !task.conversationId),
  );
  return tasks.filter((task) => task.busy || mine.has(task));
}

/** As in `joinTalk`: a task starts at most this long after its message. */
const STARTS_WITHIN_MS = 60 * 60_000;

export interface PlacedTask<T> {
  task: T;
  /** The message above it; null = it stands before the first one. */
  after: string | null;
  /** The chat message it came from; null if it was given to the PC directly. */
  message: string | null;
}

/** Puts tasks between the messages by time, oldest first. For times of one clock. */
export function placeTasks<T extends ChatTask>(
  messages: readonly ChatMessageView[],
  tasks: readonly T[],
): PlacedTask<T>[] {
  const taken = new Set<string>();
  return [...tasks]
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
    .map((task) => {
      const at = Date.parse(task.at);
      const before = messages.filter((m) => Date.parse(m.createdAt) <= at);
      const own = before.findLast(
        (m) =>
          m.role === 'user' &&
          !taken.has(m.id) &&
          m.content.trim() === task.text.trim() &&
          Date.parse(m.createdAt) >= at - STARTS_WITHIN_MS,
      );
      if (own) taken.add(own.id);
      return { task, after: before.at(-1)?.id ?? null, message: own?.id ?? null };
    });
}
