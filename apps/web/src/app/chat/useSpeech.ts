import type { ChatState } from '@pet-agent/chat-ui';
import type { PetChatProps } from '@pet-agent/chat-ui/dom';
import {
  createSpeech,
  deviceVoice,
  onDeviceVoices,
  unlockDeviceVoice,
  type Speech,
} from '@pet-agent/chat-ui/speech';
import type { AppLocale } from '@pet-agent/i18n';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';

/** A setting of this browser: the phone may speak while the PC stays quiet. */
const KEY = 'pet-agent.read-aloud';

/** Where the browser keeps nothing (private mode), the choice counts until the page closes. */
let chosen: boolean | null = null;
const listeners = new Set<() => void>();
const setting = {
  subscribe(changed: () => void) {
    listeners.add(changed);
    return () => void listeners.delete(changed);
  },
  read(): boolean {
    if (chosen !== null) return chosen;
    try {
      return localStorage.getItem(KEY) === 'on';
    } catch {
      return false;
    }
  },
  write(on: boolean) {
    chosen = on;
    try {
      localStorage.setItem(KEY, on ? 'on' : 'off');
    } catch {
      /* see `chosen` */
    }
    for (const changed of listeners) changed();
  },
};
const no = () => false;

/** Replies in the voice of this device (ADR 0040); undefined where it has none. */
export function useSpeech(chat: ChatState, locale: AppLocale): PetChatProps['speech'] {
  const [reading, setReading] = useState<string | null>(null);
  const available = useSyncExternalStore(onDeviceVoices, () => deviceVoice(locale) !== null, no);
  const auto = useSyncExternalStore(setting.subscribe, setting.read, no);
  const latestAuto = useRef(auto);
  const speech = useRef<Speech | null>(null);

  useEffect(() => {
    const running = createSpeech({
      voice: () => deviceVoice(locale),
      // Of several open tabs only the one in sight speaks.
      auto: () => latestAuto.current && document.visibilityState === 'visible',
      onReading: setReading,
    });
    speech.current = running;
    return () => {
      running.stop();
      speech.current = null;
    };
  }, [locale]);

  useEffect(() => {
    latestAuto.current = auto;
    if (!auto) return;
    window.addEventListener('pointerdown', unlockDeviceVoice, { once: true });
    return () => window.removeEventListener('pointerdown', unlockDeviceVoice);
  }, [auto]);

  useEffect(() => speech.current?.update(chat), [chat, locale]);

  if (!available) return undefined;
  return {
    reading,
    read: (id) => speech.current?.read(id),
    stop: () => speech.current?.stop(),
    auto,
    setAuto(on) {
      setting.write(on);
      if (on) unlockDeviceVoice();
      else speech.current?.stop();
    },
  };
}
