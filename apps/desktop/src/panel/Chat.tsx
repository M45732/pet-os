import { PetChat, type PetChatProps } from '@pet-agent/chat-ui/dom';
import type { MessageKey } from '@pet-agent/i18n';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { HubRequest, HubState } from '../lib/bridge';
import { t } from '../lib/i18n';
import { PC_TEXT_MAX } from '../lib/pc-control';
import { PcRun } from './PcRun';
import type { PcRunner } from './usePcRunner';

/** The pet window did not answer: the input gives the text back, a retry is safe. */
const ANSWER_MS = 90_000;

/** Sends a text to the pet window and waits until it says whether the text arrived. */
function useDelivery(hub: HubState, send: (req: HubRequest) => void) {
  const waiting = useRef<{ id: string; done: (arrived: boolean) => void } | null>(null);
  const inChat = hub.chat?.sent ?? null;
  const onPc = hub.say.sent;
  const chatFailed = hub.chat?.failed ?? null;
  const sayFailed = hub.say.failed;
  const arrivedIds = useRef<(string | null)[]>([]);
  useEffect(() => {
    arrivedIds.current = [inChat, onPc];
    const { id, done } = waiting.current ?? {};
    if (!id || !done) return;
    if (id === inChat || id === onPc) done(true);
    else if (id === chatFailed || id === sayFailed) done(false);
  }, [inChat, onPc, chatFailed, sayFailed]);

  return useCallback(
    (id: string, text: string, replaces?: string) =>
      new Promise<boolean>((resolve) => {
        // It arrived after the first try was given up: nothing would change any more.
        if (arrivedIds.current.includes(id)) return resolve(true);
        const timer = setTimeout(() => done(false), ANSWER_MS);
        const done = (arrived: boolean) => {
          clearTimeout(timer);
          waiting.current = null;
          resolve(arrived);
        };
        waiting.current = { id, done };
        send({ type: 'say', id, text, ...(replaces ? { replaces } : {}) });
      }),
    [send],
  );
}

/**
 * The conversation with the pet, the same as on the web and on the phone, and
 * the one input for messages and PC tasks (ADR 0036). Signed out it is only for
 * the PC.
 */
export function Chat({
  hub,
  pcControl,
  runner,
  readAloud,
  setReadAloud,
  send,
}: {
  hub: HubState;
  pcControl: boolean;
  runner: PcRunner;
  readAloud: boolean;
  setReadAloud: (on: boolean) => void;
  send: (req: HubRequest) => void;
}) {
  const { chat, pet } = hub;
  const petName = pet?.name ?? 'pet-agent';
  const deliver = useDelivery(hub, send);
  const { run } = runner;

  const messages = chat?.messages ?? [];
  const last = messages.at(-1);
  const conversation = chat?.conversation?.id ?? null;
  // The PC task stands where it began: the pet's replies above it, the next message below.
  const [place, setPlace] = useState<{
    run: string;
    after: string | null;
    conversation: string | null;
  } | null>(null);
  if (run && place?.run !== run.id) {
    setPlace({ run: run.id, after: last?.id ?? null, conversation });
  }
  const began = messages.findIndex((m) => m.id === place?.after);
  const next = messages.findIndex((m, i) => i > began && m.role === 'user');
  // The message it followed can be gone (edited): then the task stands at the end.
  const lost = began < 0 && place?.after != null;
  const above = lost || next < 0 ? messages.length : next;
  // A finished task belongs to its conversation; a running one is always in sight.
  const here =
    run && (run.busy || !place?.conversation || place.conversation === conversation) ? run : null;

  // The pet took a message for talk, or cannot tell: the user can still say so.
  const mine = messages.findLast((m) => m.role === 'user');
  const canRun =
    pcControl &&
    !run?.busy &&
    mine !== undefined &&
    mine.content.length <= PC_TEXT_MAX &&
    run?.text !== mine.content &&
    last?.kind !== 'crisis' &&
    !(chat?.pending && chat.viaDesktop);

  const host: PetChatProps['host'] = {
    chat,
    send: deliver,
    regenerate: async (messageId) => send({ type: 'chatRegenerate', messageId }),
    open: async (id) => send({ type: 'chatOpen', ...(id ? { id } : {}) }),
    remove: async (id) => send({ type: 'chatDelete', id }),
    stopReply: async () => send({ type: 'chatStop' }),
    consent: async () => send({ type: 'chatConsent' }),
  };

  return (
    <section className="card">
      <h2>{t(chat ? 'chat.title' : 'desktop.pc.inputLabel', { name: petName })}</h2>
      <PetChat
        host={host}
        t={t}
        petName={petName}
        speech={{
          reading: hub.reading,
          read: (messageId) => send({ type: 'read', messageId }),
          stop: () => send({ type: 'readStop' }),
          auto: readAloud,
          setAuto: setReadAloud,
        }}
        pc={pcControl}
        pendingHint={t(chat?.viaDesktop ? 'chat.viaDesktop' : 'desktop.ai.chatHint')}
        error={hub.say.error ? t(hub.say.error as MessageKey) : null}
        inline={
          here
            ? { after: messages[above - 1]?.id ?? null, node: <PcRun runner={runner} /> }
            : undefined
        }
        footer={
          canRun && (
            <button
              type="button"
              className="chat-btn chat-btn-plain chat-run"
              onClick={() =>
                void runner.start({
                  id: crypto.randomUUID(),
                  text: mine.content,
                  fromChat: true,
                  conversationId: chat?.conversation?.id,
                })
              }
            >
              {t('desktop.pc.runMessage')}
            </button>
          )
        }
      />
    </section>
  );
}
