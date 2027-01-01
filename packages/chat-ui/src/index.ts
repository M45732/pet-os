import {
  MessageNotSentError,
  type AppendMessage,
  type ThreadMessageLike,
} from '@assistant-ui/core';
import { useExternalStoreRuntime } from '@assistant-ui/core/react';
import { ChatMessageViewSchema, type ChatMessageView } from '@pet-agent/protocol';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ChatState } from './sync';
import { chatView } from './view';

export * from './sync';
export * from './view';

/** Who does the work: the sync of this app, or the hub window behind the desktop panel. */
export interface PetChatHost {
  /** Null = no chat (signed out): the input is only for PC tasks. */
  chat: ChatState | null;
  /** False when the text did not arrive: the input gets it back. Repeating an id is safe. */
  send(id: string, text: string, replaces?: string): Promise<boolean>;
  regenerate(messageId: string): Promise<void>;
  /** Without an id: a new conversation. */
  open(conversationId?: string): Promise<void>;
  remove(conversationId: string): Promise<void>;
}

const NO_MESSAGES: ChatMessageView[] = [];

const convertMessage = (m: ChatMessageView): ThreadMessageLike => ({
  id: m.id,
  role: m.role === 'user' ? 'user' : 'assistant',
  content: [{ type: 'text', text: m.content }],
  createdAt: new Date(m.createdAt),
  metadata: { custom: { kind: m.kind } },
});

/** The kind a message was converted with (`metadata.custom`). */
export function kindOf(custom: Record<string, unknown> | undefined): ChatMessageView['kind'] {
  const kind = ChatMessageViewSchema.shape.kind.safeParse(custom?.kind);
  return kind.success ? kind.data : 'chat';
}

const textOf = (m: AppendMessage) =>
  m.content
    .map((p) => (p.type === 'text' ? p.text : ''))
    .join('')
    .trim();

/**
 * assistant-ui on top of our server (ADR 0038). The server's history is the
 * truth, so the runtime only shows it and hands actions over.
 *
 * `isRunning` stays false on purpose: a reply can wait for hours until a PC is
 * on, and meanwhile the input must take further messages and PC tasks. The apps
 * show the waiting reply and "stop" from `chat.pending` instead.
 */
export function usePetChat(host: PetChatHost, newId: () => string) {
  const { chat } = host;
  /** Shown until the message itself is in the history. */
  const [sending, setSending] = useState<string | null>(null);
  /** Kept until it arrived, so a retry never sends the same text twice. */
  const draft = useRef<{ id: string; text: string; replaces?: string } | null>(null);

  const deliver = async (message: AppendMessage, replaces?: string) => {
    const text = textOf(message);
    if (!text) return;
    if (draft.current?.text !== text || draft.current.replaces !== replaces) {
      draft.current = { id: newId(), text, replaces };
    }
    setSending(text);
    let arrived = false;
    try {
      arrived = await host.send(draft.current.id, text, replaces);
    } finally {
      setSending(null);
    }
    if (!arrived) throw new MessageNotSentError();
    draft.current = null;
  };

  const conversations = chat?.conversations;
  const threads = useMemo(
    () =>
      conversations?.map((c) => ({
        status: 'regular' as const,
        id: c.id,
        ...(c.title ? { title: c.title } : {}),
      })) ?? [],
    [conversations],
  );
  const regenerable = chatView(chat).regenerable;

  const runtime = useExternalStoreRuntime<ChatMessageView>({
    messages: chat?.messages ?? NO_MESSAGES,
    convertMessage,
    isRunning: false,
    isSendDisabled: (chat?.busy ?? false) || sending !== null,
    onNew: (message) => deliver(message),
    onEdit: (message) => deliver(message, message.sourceId ?? undefined),
    onReload: async () => {
      if (regenerable) await host.regenerate(regenerable);
    },
    unstable_capabilities: { copy: true },
    adapters: {
      threadList: {
        ...(chat?.conversation ? { threadId: chat.conversation.id } : {}),
        threads,
        onSwitchToNewThread: () => host.open(),
        onSwitchToThread: (id) => host.open(id),
        onDelete: (id) => host.remove(id),
      },
    },
  });

  // Another device may open another conversation while the user writes here:
  // assistant-ui starts that one with an empty input, the text must survive.
  useEffect(() => {
    let thread = runtime.threads.getState().mainThreadId;
    let text = runtime.thread.composer.getState().text;
    return runtime.thread.composer.subscribe(() => {
      const now = runtime.threads.getState().mainThreadId;
      const current = runtime.thread.composer.getState().text;
      const carry = now !== thread && current === '' && text !== '';
      thread = now;
      if (carry) runtime.thread.composer.setText(text);
      else text = current;
    });
  }, [runtime]);

  return { runtime, sending };
}
