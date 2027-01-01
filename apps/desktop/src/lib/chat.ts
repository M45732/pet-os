import { ApiClientError, type ApiClient } from '@pet-agent/api-client';
import { createPcWishes } from '@pet-agent/core';
import {
  ChatMessageViewSchema,
  CrisisResourceSchema,
  DESKTOP_REPLY_CONSENTS,
  UuidSchema,
  type ChatMessageView,
  type ProviderConsent,
} from '@pet-agent/protocol';
import { z } from 'zod';

/** The conversation as the panel shows it; the server's history is the truth. */
export const ChatStateSchema = z.object({
  loaded: z.boolean(),
  messages: z.array(ChatMessageViewSchema),
  /** The pet's reply is still being written. */
  pending: z.boolean(),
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
});
export type ChatState = z.infer<typeof ChatStateSchema>;

const INITIAL: ChatState = {
  loaded: false,
  messages: [],
  pending: false,
  consented: null,
  viaDesktop: false,
  sharedWithChatGpt: false,
  crisis: null,
  busy: false,
  error: null,
  sent: null,
};

export const REQUIRED_CONSENTS = [
  'ai_processing',
  'third_country_transfer',
] as const satisfies readonly ProviderConsent[];

/** Without a hint: often at first while a reply is due, then less and less. */
const PENDING_POLL_MS = 2_500;
const IDLE_POLL_MS = 60_000;

export function pollDelay(pending: boolean, unchangedPolls: number): number {
  if (!pending) return IDLE_POLL_MS;
  return Math.min(PENDING_POLL_MS * 1.5 ** unchangedPolls, IDLE_POLL_MS);
}

const errorKey = (e: unknown): string =>
  e instanceof ApiClientError && e.code === 'rate_limited'
    ? 'errors.rateLimited'
    : e instanceof ApiClientError && e.code === 'unauthorized'
      ? 'errors.unauthorized'
      : 'errors.generic';

export interface ChatSyncDeps {
  api: Pick<ApiClient, 'getChat' | 'sendChat' | 'getAiSettings' | 'updateAiSettings'>;
  petId: string;
  locale: 'de' | 'en';
  onChange: (state: ChatState) => void;
  /** The pet handed a message sent from here over to the PC (ADR 0036). */
  onPcTask: (text: string) => void;
}

export interface ChatSync {
  /** Fetches the history (start, realtime hint, reconnect). */
  load(): Promise<void>;
  /** `id` is the idempotency key: repeating it never sends the text twice. */
  send(id: string, text: string): Promise<void>;
  consent(): Promise<void>;
  /** Replies with ChatGPT on a PC, or not. Switching on carries the user's consent. */
  setViaDesktop(on: boolean): Promise<void>;
  /** Later answers are dropped (sign-out, another account). */
  stop(): void;
}

/** Keeps one pet's conversation in step with the server and the other clients. */
export function createChatSync({ api, petId, locale, onChange, onPcTask }: ChatSyncDeps): ChatSync {
  const wishes = createPcWishes(() => Date.now());
  let state = INITIAL;
  let stopped = false;
  let loading = false;
  let again = false;
  let unchangedPolls = 0;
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
      pollDelay(state.pending, unchangedPolls),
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
        api.getChat(locale),
        api.getAiSettings(), // consent can be given and withdrawn on every client
      ]);
      // A message sent meanwhile is missing in this answer: `again` fetches a newer one.
      if (!state.busy && !again) {
        const changed =
          chat.pending !== state.pending || chat.messages.at(-1)?.id !== state.messages.at(-1)?.id;
        if (changed) unchangedPolls = 0;
        patch({
          loaded: true,
          messages: chat.messages,
          pending: chat.pending,
          ...(chat.crisisResources ? { crisis: chat.crisisResources } : {}),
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
    send: (id, text) =>
      run(async () => {
        const res = await api.sendChat({ petId, text, locale }, id);
        if (res.taskId) wishes.sent(res.taskId, text);
        const known = new Set(state.messages.map((m) => m.id));
        const added = [res.message, res.reply].filter(
          (m): m is ChatMessageView => m !== null && !known.has(m.id),
        );
        return {
          sent: id,
          messages: [...state.messages, ...added],
          // An earlier reply may still be open: only the history ends pending.
          pending: state.pending || res.taskId !== null,
          ...(res.crisisResources ? { crisis: res.crisisResources } : {}),
        };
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
