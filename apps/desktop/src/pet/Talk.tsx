import type { MessageKey } from '@pet-agent/i18n';
import { CHAT_MAX_CHARS } from '@pet-agent/protocol';
import { useEffect, useRef, useState } from 'react';
import type { HubRequest, HubState } from '../lib/bridge';
import { t } from '../lib/i18n';
import { useSay } from '../lib/use-say';

/** The field closes by itself when nobody uses it. */
const IDLE_MS = 20_000;

/** Whether a text typed at the pet can go anywhere. */
export const canTalk = (hub: HubState, pcControl: boolean): boolean =>
  pcControl || (hub.chat !== null && hub.chat.consented !== false);

/** What the pet says while the field is open; null = its usual line. */
function answerOf(hub: HubState, name: string) {
  const { chat, pc, say, remote } = hub;
  const plain = (text: string) => ({ text, ai: false, waiting: false });
  if (remote.running) return plain(t('desktop.pc.remote.running', { text: remote.running }));
  if (say.error) return plain(t(say.error as MessageKey));
  if (pc?.busy) return { ...plain(pc.line), waiting: true };
  if (chat?.error) return plain(t(chat.error as MessageKey));
  if (chat?.pending || chat?.busy) {
    return {
      ...plain(
        `${t('chat.thinking', { name })} ${
          chat.pending && !chat.viaDesktop ? t('desktop.ai.chatHint') : ''
        }`,
      ),
      waiting: true,
    };
  }
  return null;
}

/**
 * The small text field at the pet (ADR 0036): the same input and conversation
 * as in the panel, with only the latest answer in the bubble.
 */
export function Talk({
  hub,
  pcNewer,
  name,
  line,
  send,
  close,
}: {
  hub: HubState;
  /** The last PC task began after the last chat message. */
  pcNewer: boolean;
  name: string;
  /** The pet's usual line, shown until there is an answer. */
  line: string;
  send: (req: HubRequest) => void;
  close: () => void;
}) {
  const { text, setText, submit, busy } = useSay(hub, send);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);

  const { chat, pc } = hub;
  const now = answerOf(hub, name);
  // The newer of the two: the last chat reply or the end of the last PC task.
  const reply = chat?.messages.at(-1);
  const said = pcNewer && pc ? null : reply?.role === 'pet' ? reply : null;
  const shown = now?.text ?? (pcNewer && pc ? pc.line : (said?.content ?? line));
  const crisis = !now && said?.kind === 'crisis' ? chat?.crisis : null;

  useEffect(() => {
    // Help stays until the user closes it.
    if (text || now?.waiting || crisis) return;
    const id = setTimeout(close, IDLE_MS);
    return () => clearTimeout(id);
  }, [text, now?.waiting, shown, crisis, close]);

  const placeholder =
    chat && chat.consented !== false ? t('chat.placeholder', { name }) : t('desktop.pc.inputLabel');

  return (
    <>
      <div className="bubble bubble-on bubble-talk" role="status" aria-live="polite">
        {!now && said && <span className="chat-marker">{t('chat.aiMarker')}</span>}
        {shown}
        {crisis && (
          <ul>
            {crisis.map((r) => (
              <li key={r.name}>
                <strong>{r.name}</strong>: {r.contact}
              </li>
            ))}
          </ul>
        )}
      </div>
      <form
        className="talk-form"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <input
          ref={input}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === 'Escape' && close()}
          aria-label={placeholder}
          placeholder={placeholder}
          maxLength={CHAT_MAX_CHARS}
          readOnly={busy}
        />
        <button className="btn" disabled={busy || !text.trim()} aria-label={t('chat.send')}>
          ➤
        </button>
      </form>
    </>
  );
}

/** True while no chat message arrived after the last PC task began, also while the field is closed. */
export function usePcNewer({ pc, chat }: HubState): boolean {
  const pcId = pc?.id ?? null;
  const messageId = chat?.messages.at(-1)?.id ?? null;
  const [seen, setSeen] = useState({ pcId, messageId, pcNewer: false });
  if (seen.pcId !== pcId) setSeen({ pcId, messageId, pcNewer: true });
  else if (seen.messageId !== messageId) setSeen({ pcId, messageId, pcNewer: false });
  return seen.pcNewer;
}
