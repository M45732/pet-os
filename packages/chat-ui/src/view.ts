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
  return {
    editable,
    unanswered: !open && mine >= 0 && after.length === 0,
    regenerable: editable && !open && !fixed ? (messages[mine]?.id ?? null) : null,
    lastReply: after.findLast((m) => m.kind === 'chat' || m.kind === 'notice')?.id ?? null,
  };
}
