import { useEffect, useRef, useState } from 'react';
import type { HubRequest, HubState } from './bridge';

/** The shared input for chat and PC tasks (ADR 0036), at the pet (the panel has its own, ADR 0038). */
export function useSay(hub: HubState, send: (req: HubRequest) => void) {
  const [text, setText] = useState('');
  /** Kept until it arrived, so a retry never sends it twice. */
  const draft = useRef<{ id: string; text: string } | null>(null);
  const inChat = hub.chat?.sent ?? null;
  const onPc = hub.say.sent;

  useEffect(() => {
    const id = draft.current?.id;
    if (!id || (id !== inChat && id !== onPc)) return;
    draft.current = null;
    setText('');
  }, [inChat, onPc]);

  const busy = hub.chat?.busy ?? false;
  const submit = () => {
    const value = text.trim();
    if (!value || busy) return;
    if (draft.current?.text !== value) draft.current = { id: crypto.randomUUID(), text: value };
    send({ type: 'say', ...draft.current });
  };
  return { text, setText, submit, busy };
}
