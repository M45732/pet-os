import type { MessageKey } from '@pet-agent/i18n';
import { CHAT_MAX_CHARS } from '@pet-agent/protocol';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { HubRequest } from '../lib/bridge';
import type { ChatState } from '../lib/chat';
import { t } from '../lib/i18n';

/** Chat with the pet, the same conversation as on the web and on the phone. */
export function Chat({
  chat,
  petName,
  send,
}: {
  chat: ChatState;
  petName: string;
  send: (req: HubRequest) => void;
}) {
  const name = { name: petName };
  const [text, setText] = useState('');
  /** Kept until the server took the message, so a retry never sends it twice. */
  const draft = useRef<{ id: string; text: string } | null>(null);
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (chat.sent === null || chat.sent !== draft.current?.id) return;
    draft.current = null;
    setText('');
  }, [chat.sent]);

  const last = chat.messages.at(-1);
  useEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight });
  }, [last?.id, chat.pending]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const value = text.trim();
    if (!value || chat.busy) return;
    if (draft.current?.text !== value) draft.current = { id: crypto.randomUUID(), text: value };
    send({ type: 'chatSend', ...draft.current });
  };

  return (
    <section className="card">
      <h2>{t('chat.title', name)}</h2>
      <p className="muted small" role="note">
        {t('chat.aiDisclosure', name)}
      </p>
      {chat.crisis && (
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
        aria-label={t('chat.title', name)}
        tabIndex={0}
      >
        {!chat.loaded && !chat.error && <p className="muted small">{t('desktop.loading')}</p>}
        {chat.loaded && !last && <p className="muted small">{t('chat.empty')}</p>}
        {chat.messages.map((m) => (
          <div key={m.id} className={`chat-message chat-${m.role}`}>
            {m.role === 'pet' && (
              <span className="chat-marker">
                {t('chat.aiMarker')}
                {m.kind !== 'chat' && ` · ${t(`chat.kinds.${m.kind}` as MessageKey)}`}
              </span>
            )}
            {m.content}
          </div>
        ))}
        {chat.pending && (
          <p className="muted small">
            {t('chat.thinking', name)}{' '}
            {t(chat.viaDesktop ? 'chat.viaDesktop' : 'desktop.ai.chatHint')}
          </p>
        )}
        {!chat.pending && last?.role === 'user' && (
          <p className="muted small">{t('chat.noReply', name)}</p>
        )}
      </div>
      {chat.consented === false ? (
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
      ) : (
        <form onSubmit={submit} className="chat-form">
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            aria-label={t('chat.placeholder', name)}
            placeholder={t('chat.placeholder', name)}
            maxLength={CHAT_MAX_CHARS}
            readOnly={chat.busy}
          />
          <button className="btn" disabled={chat.busy || !text.trim()}>
            {t('chat.send')}
          </button>
        </form>
      )}
      {chat.error && (
        <p role="alert" className="small">
          {t(chat.error as MessageKey)}
        </p>
      )}
    </section>
  );
}
