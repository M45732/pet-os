import { ApiClientError, type ApiClient } from '@pet-agent/api-client';
import { createPcWishes, type PcWish } from '@pet-agent/core';
import {
  ChatMessageViewSchema,
  ConversationViewSchema,
  CrisisResourceSchema,
  DESKTOP_REPLY_CONSENTS,
  UuidSchema,
  type ChatMessageView,
  type ProviderConsent,
  type SendChatCommand,
} from '@pet-agent/protocol';
import { z } from 'zod';

/** The conversation as the apps show it; the server's history is the truth. */
export const ChatStateSchema = z.object({
  loaded: z.boolean(),
  /** The active conversation, the same on every device; null before the first message (ADR 0038). */
  conversation: ConversationViewSchema.nullable(),
  conversations: z.array(ConversationViewSchema),
  messages: z.array(ChatMessageViewSchema),
  /** The pet's reply is still being written. */
  pending: z.boolean(),
  pendingTasks: z.array(UuidSchema),
  /** A reply is open in any conversation, also one that is not shown. */
  replyWaiting: z.boolean(),
  /** Consent to AI processing; null until the settings are known. */
  consented: z.boolean().nullable(),
  /** Replies are written on a PC with the user's ChatGPT plan (ADR 0034). */
  viaDesktop: z.boolean(),
  /** ChatGPT may see the chat: replies on a PC with every consent they need (ADR 0037). */
  sharedWithChatGpt: z.boolean(),
  crisis: z.array(CrisisResourceSchema).nullable(),
  busy: z.boolean(),
  /** i18n key of the last problem. */
  error: z.string().max(100).nullable(),
  /** Id of the last message request the server accepted: the panel clears its input. */
  sent: UuidSchema.nullable(),
  /** Id of the last message request that did not arrive: the panel gives the text back. */
  failed: UuidSchema.nullable(),
});
export type ChatState = z.infer<typeof ChatStateSchema>;

export const INITIAL_CHAT: ChatState = {
  loaded: false,
  conversation: null,
  conversations: [],
  messages: [],
  pending: false,
  pendingTasks: [],
  replyWaiting: false,
  consented: null,
  viaDesktop: false,
  sharedWithChatGpt: false,
  crisis: null,
  busy: false,
  error: null,
  sent: null,
  failed: null,
};

export const REQUIRED_CONSENTS = [
  'ai_processing',
  'third_country_transfer',
] as const satisfies readonly ProviderConsent[];

/** Without a hint: often at first while a reply is due, then less and less. */
const PENDING_POLL_MS = 2_500;
const IDLE_POLL_MS = 60_000;
/** Without realtime a poll is the only way to hear of a reply. */
const ALONE = { pending: 10_000, idle: 30_000 };

export function pollDelay(pending: boolean, unchangedPolls: number, realtime = true): number {
  const idle = realtime ? IDLE_POLL_MS : ALONE.idle;
  if (!pending) return idle;
  return Math.min(PENDING_POLL_MS * 1.5 ** unchangedPolls, realtime ? idle : ALONE.pending);
}

const errorKey = (e: unknown): string =>
  e instanceof ApiClientError && e.code === 'rate_limited'
    ? 'errors.rateLimited'
    : e instanceof ApiClientError && e.code === 'unauthorized'
      ? 'errors.unauthorized'
      : e instanceof ApiClientError && (e.code === 'not_found' || e.message === 'chat_changed')
        ? 'chat.changed'
        : e instanceof ApiClientError && e.message === 'agent_paused'
          ? 'chat.paused'
          : 'errors.generic';

export interface ChatSyncDeps {
  api: Pick<
    ApiClient,
    | 'getChat'
    | 'sendChat'
    | 'regenerateChat'
    | 'openConversation'
    | 'deleteConversation'
    | 'cancelAgentTask'
    | 'getAiSettings'
    | 'updateAiSettings'
  >;
  newId: () => string;
  petId: string;
  /** A function where the language can change while the chat is open. */
  locale: 'de' | 'en' | (() => 'de' | 'en');
  /** False on clients without the pet's realtime channel. */
  realtime?: boolean;
  onChange: (state: ChatState) => void;
  /** The pet handed a message sent from here over to the PC (ADR 0036). */
  onPcTask: (wish: PcWish) => void;
}

export interface ChatSync {
  /** Fetches the history (start, realtime hint, reconnect). */
  load(): Promise<void>;
  /** `id` is the idempotency key: repeating it never sends the text twice. */
  send(id: string, text: string, replaces?: string): Promise<boolean>;
  /** Another reply to the user's last message. */
  regenerate(messageId: string): Promise<void>;
  /** Nobody waits for the open replies any more. */
  stopReply(): Promise<void>;
  /** Opens a conversation on every device; without an id a new one. */
  open(conversationId?: string): Promise<void>;
  remove(conversationId: string): Promise<void>;
  consent(): Promise<void>;
  /** Replies with ChatGPT on a PC, or not. Switching on carries the user's consent. */
  setViaDesktop(on: boolean): Promise<void>;
  /** Later answers are dropped (sign-out, another account). */
  stop(): void;
}

/** Keeps one pet's conversation in step with the server and the other clients. */
export function createChatSync({
  api,
  petId,
  locale,
  newId,
  realtime = true,
  onChange,
  onPcTask,
}: ChatSyncDeps): ChatSync {
  const language = () => (typeof locale === 'function' ? locale() : locale);
  const wishes = createPcWishes(() => Date.now());
  let state = INITIAL_CHAT;
  let stopped = false;
  let loading = false;
  let again = false;
  let unchangedPolls = 0;
  let attempt: { id: string; cmd: SendChatCommand } | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const patch = (p: Partial<ChatState>) => {
    if (stopped) return;
    state = { ...state, ...p };
    onChange(state);
  };

  const schedule = () => {
    clearTimeout(timer);
    if (stopped) return;
    timer = setTimeout(
      () => {
        unchangedPolls += 1;
        void load();
      },
      pollDelay(state.pending, unchangedPolls, realtime),
    );
  };

  async function load(): Promise<void> {
    if (stopped) return;
    // While a message is on its way its answer is newer; send() loads afterwards.
    if (loading || state.busy) {
      again = true;
      return;
    }
    loading = true;
    again = false;
    clearTimeout(timer);
    try {
      const [chat, settings] = await Promise.all([
        api.getChat(language()),
        api.getAiSettings(), // consent can be given and withdrawn on every client
      ]);
      // A message sent meanwhile is missing in this answer: `again` fetches a newer one.
      if (!state.busy && !again) {
        const changed =
          chat.pending !== state.pending ||
          chat.messages.at(-1)?.id !== state.messages.at(-1)?.id ||
          chat.conversation?.id !== state.conversation?.id;
        if (changed) unchangedPolls = 0;
        patch({
          loaded: true,
          conversation: chat.conversation,
          conversations: chat.conversations,
          messages: chat.messages,
          pending: chat.pending,
          pendingTasks: chat.pendingTasks,
          replyWaiting: chat.replyWaiting,
          // Help stays on screen until another conversation is opened.
          ...(chat.crisisResources || chat.conversation?.id !== state.conversation?.id
            ? { crisis: chat.crisisResources }
            : {}),
          consented: REQUIRED_CONSENTS.every((c) => settings.aiConsents.includes(c)),
          viaDesktop: settings.providerMode === 'desktop',
          sharedWithChatGpt:
            settings.providerMode === 'desktop' &&
            DESKTOP_REPLY_CONSENTS.every((c) => settings.aiConsents.includes(c)),
          ...(state.loaded ? {} : { error: null }),
        });
        if (!stopped) wishes.take(chat.pcTasks).forEach(onPcTask);
      }
    } catch (e) {
      // Keep what is shown; the next hint or poll tries again.
      if (!state.loaded) patch({ error: errorKey(e) });
    } finally {
      loading = false;
    }
    if (again && !state.busy) return load();
    schedule();
  }

  async function run(work: () => Promise<Partial<ChatState>>): Promise<void> {
    if (stopped || state.busy) return;
    patch({ busy: true, error: null });
    // An answer already under way does not know about this change.
    again = true;
    let result: Partial<ChatState>;
    try {
      result = await work();
    } catch (e) {
      result = { error: errorKey(e) };
    }
    patch({ ...result, busy: false });
    unchangedPolls = 0;
    await load();
  }

  return {
    load,
    async send(id, text, replaces) {
      if (stopped || state.busy) {
        patch({ failed: id });
        return false;
      }
      patch({ failed: null });
      // A repeated id must carry the same command, also if another conversation is open now.
      if (attempt?.id !== id) {
        const conversationId = state.conversation?.id;
        attempt = {
          id,
          cmd: {
            petId,
            text,
            locale: language(),
            ...(conversationId ? { conversationId } : {}),
            ...(replaces ? { replaces } : {}),
          },
        };
      }
      const { cmd } = attempt;
      await run(async () => {
        let res;
        try {
          res = await api.sendChat(cmd, id);
        } catch (e) {
          // Refused, not lost: the next try may look different.
          if (e instanceof ApiClientError && e.code !== 'network') attempt = null;
          return { error: errorKey(e), failed: id };
        }
        if (res.taskId) {
          wishes.sent(res.taskId, text, res.conversationId ?? cmd.conversationId);
        }
        const known = new Set(state.messages.map((m) => m.id));
        const edited = state.messages.findIndex((m) => m.id === replaces);
        const before = edited < 0 ? state.messages : state.messages.slice(0, edited);
        const added = [res.message, res.reply].filter(
          (m): m is ChatMessageView => m !== null && !known.has(m.id),
        );
        return {
          sent: id,
          messages: [...before, ...added],
          // An earlier reply may still be open: only the history ends pending.
          pending: state.pending || res.taskId !== null,
          ...(res.crisisResources ? { crisis: res.crisisResources } : {}),
        };
      });
      return state.sent === id;
    },
    regenerate: (messageId) =>
      run(async () => {
        const text = state.messages.find((m) => m.id === messageId)?.content;
        const conversationId = state.conversation?.id;
        const { taskId } = await api.regenerateChat({ messageId, locale: language() });
        if (text !== undefined) wishes.sent(taskId, text, conversationId);
        return { pending: true };
      }),
    stopReply: () =>
      run(async () => {
        await Promise.all(
          state.pendingTasks.map((id) =>
            api.cancelAgentTask(id).catch((e: unknown) => {
              // Finished in the meantime: its reply is shown.
              if (!(e instanceof ApiClientError && e.code === 'conflict')) throw e;
            }),
          ),
        );
        return {};
      }),
    open: (conversationId = newId()) =>
      run(async () => {
        await api.openConversation(petId, conversationId);
        return {};
      }),
    remove: (conversationId) =>
      run(async () => {
        await api.deleteConversation(conversationId);
        return {};
      }),
    consent: () =>
      run(async () => {
        const { aiConsents } = await api.getAiSettings();
        await api.updateAiSettings({
          aiConsents: [...new Set([...aiConsents, ...REQUIRED_CONSENTS])],
        });
        return { consented: true };
      }),
    setViaDesktop: (on) =>
      run(async () => {
        if (on) {
          const { aiConsents } = await api.getAiSettings();
          await api.updateAiSettings({
            providerMode: 'desktop',
            aiConsents: [...new Set([...aiConsents, ...DESKTOP_REPLY_CONSENTS])],
          });
          return { viaDesktop: true, consented: true };
        }
        // The server drops the consents: they were given for OpenAI only.
        const { aiConsents } = await api.updateAiSettings({ providerMode: 'managed' });
        return {
          viaDesktop: false,
          sharedWithChatGpt: false,
          consented: REQUIRED_CONSENTS.every((c) => aiConsents.includes(c)),
        };
      }),
    stop() {
      stopped = true;
      clearTimeout(timer);
    },
  };
}
