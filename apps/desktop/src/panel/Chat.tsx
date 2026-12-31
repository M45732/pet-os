import type { MessageKey } from '@pet-agent/i18n';
import { CHAT_MAX_CHARS, type ChatMessageView } from '@pet-agent/protocol';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { HubRequest, HubState } from '../lib/bridge';
import { t } from '../lib/i18n';
import { PC_TEXT_MAX } from '../lib/pc-control';
import { useSay } from '../lib/use-say';
import { PcRun } from './PcRun';
import type { PcRunner } from './usePcRunner';

/**
 * The conversation with the pet, the same as on the web and on the phone, and
 * the one input for messages and PC tasks (ADR 0036). Signed out it is only for
 * the PC.
 */
export function Chat({
  hub,
  pcControl,
  runner,
  send,
}: {
  hub: HubState;
  pcControl: boolean;
  runner: PcRunner;
  send: (req: HubRequest) => void;
}) {
  const { chat, pet } = hub;
  const name = { name: pet?.name ?? 'pet-agent' };
  const { text, setText, submit, busy } = useSay(hub, send);
  const list = useRef<HTMLDivElement>(null);
  const { run } = runner;

  const messages = chat?.messages ?? [];
  const last = messages.at(-1);
  // The PC task stands where it began: the pet's replies above it, the next message below.
  const [place, setPlace] = useState<{ run: string; after: string | null } | null>(null);
  if (run && place?.run !== run.id) setPlace({ run: run.id, after: last?.id ?? null });
  const began = messages.findIndex((m) => m.id === place?.after);
  const next = messages.findIndex((m, i) => i > began && m.role === 'user');
  const above = next < 0 ? messages.length : next;
  useEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight });
  }, [last?.id, chat?.pending, run?.id, run?.steps.length, run?.busy]);

  const canChat = chat !== null && chat.consented !== false;
  const placeholder = !canChat
    ? t('desktop.pc.inputLabel')
    : t(pcControl ? 'chat.placeholderPc' : 'chat.placeholder', name);
  const error = hub.say.error ?? chat?.error;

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

  const bubble = (m: ChatMessageView) => (
    <div key={m.id} className={`chat-message chat-${m.role}`}>
      {m.role === 'pet' && (
        <span className="chat-marker">
          {t('chat.aiMarker')}
          {m.kind !== 'chat' && ` · ${t(`chat.kinds.${m.kind}` as MessageKey)}`}
        </span>
      )}
      {m.content}
    </div>
  );

  return (
    <section className="card">
      <h2>{t(chat ? 'chat.title' : 'desktop.pc.inputLabel', name)}</h2>
      {chat && (
        <p className="muted small" role="note">
          {t('chat.aiDisclosure', name)}
        </p>
      )}
      {chat?.crisis && (
        <div className="notice small">
          <strong>{t('chat.crisisTitle')}</strong>
          <ul>
            {chat.crisis.map((r) => (
              <li key={r.name}>
                <strong>{r.name}</strong>: {r.contact}
                {r.note && ` (${r.note})`}
                {r.url && (
                  <>
                    {' '}
                    <code>{r.url}</code>
                  </>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      <div
        ref={list}
        className="chat-list"
        role="log"
        aria-label={t(chat ? 'chat.title' : 'desktop.pc.inputLabel', name)}
        tabIndex={0}
      >
        {chat && !chat.loaded && !chat.error && (
          <p className="muted small">{t('desktop.loading')}</p>
        )}
        {chat?.loaded && !last && !run && <p className="muted small">{t('chat.empty')}</p>}
        {messages.slice(0, above).map(bubble)}
        <PcRun runner={runner} />
        {messages.slice(above).map(bubble)}
        {chat?.pending && (
          <p className="muted small">
            {t('chat.thinking', name)}{' '}
            {t(chat.viaDesktop ? 'chat.viaDesktop' : 'desktop.ai.chatHint')}
          </p>
        )}
        {chat && !chat.pending && last?.role === 'user' && (
          <p className="muted small">{t('chat.noReply', name)}</p>
        )}
        {canRun && (
          <button
            type="button"
            className="link small chat-run"
            onClick={() =>
              void runner.start({ id: crypto.randomUUID(), text: mine.content, fromChat: true })
            }
          >
            {t('desktop.pc.runMessage')}
          </button>
        )}
      </div>
      {chat?.consented === false && (
        <div className="notice">
          <strong>{t('chat.consentTitle')}</strong>
          <p className="small">{t('chat.consentText', name)}</p>
          <button
            className="btn"
            disabled={chat.busy}
            onClick={() => send({ type: 'chatConsent' })}
          >
            {t('chat.consentAccept')}
          </button>
        </div>
      )}
      {(canChat || pcControl) && (
        <form
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            submit();
          }}
          className="chat-form"
        >
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            aria-label={placeholder}
            placeholder={placeholder}
            maxLength={CHAT_MAX_CHARS}
            readOnly={busy}
          />
          <button className="btn" disabled={busy || !text.trim()}>
            {t('chat.send')}
          </button>
        </form>
      )}
      {error && (
        <p role="alert" className="small">
          {t(error as MessageKey)}
        </p>
      )}
    </section>
  );
}
