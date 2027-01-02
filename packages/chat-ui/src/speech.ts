import { spokenParts } from '@pet-agent/core';
import type { ChatMessageView } from '@pet-agent/protocol';
import type { ChatState } from './sync';

/** Something that can say a sentence, e.g. the voice of the device (ADR 0040). */
export interface Voice {
  /** Gets a sentence ready; the returned function says it and resolves at its end. */
  prepare(text: string, signal: AbortSignal): Promise<(signal: AbortSignal) => Promise<void>>;
}

export interface SpeechDeps {
  /** Null = nothing here can speak. */
  voice: () => Voice | null;
  /** New replies are read without a click. */
  auto: () => boolean;
  /** The message that is being read, also while its first sentence is made. */
  onReading: (id: string | null) => void;
  now?: () => number;
}

/** Older replies were missed (PC asleep, offline): reading them out would only surprise. */
const FRESH_MS = 5 * 60_000;
/** Help in a crisis is not for everybody in the room; the user can still have it read. */
const ONLY_ON_CLICK: readonly ChatMessageView['kind'][] = ['crisis', 'disclosure'];

type Shown = Pick<ChatState, 'loaded' | 'conversation' | 'messages'>;

/** The reply that arrived between two states of the same conversation. */
export function newReply(before: Shown | null, after: Shown, now: number): ChatMessageView | null {
  if (!before?.loaded) return null;
  const from = before.conversation?.id ?? null;
  if (from !== (after.conversation?.id ?? null)) {
    // The first message opens the conversation it belongs to; anything else is a switch.
    const opened = before.messages.every((m) => after.messages.some((n) => n.id === m.id));
    if (from || !opened) return null;
  }
  const last = after.messages.at(-1);
  if (last?.role !== 'pet' || ONLY_ON_CLICK.includes(last.kind)) return null;
  if (before.messages.some((m) => m.id === last.id)) return null;
  return now - Date.parse(last.createdAt) < FRESH_MS ? last : null;
}

export type Speech = ReturnType<typeof createSpeech>;

/** Reads the pet's messages out, one at a time. */
export function createSpeech({ voice, auto, onReading, now = Date.now }: SpeechDeps) {
  let chat: Shown | null = null;
  let current: { id: string; abort: AbortController; byItself: boolean } | null = null;

  const stop = () => {
    current?.abort.abort();
    if (current) onReading(null);
    current = null;
  };

  const say = async (id: string, text: string, byItself = false): Promise<void> => {
    stop();
    const speaker = voice();
    const parts = spokenParts(text);
    if (!speaker || parts.length === 0) return;
    const mine = { id, abort: new AbortController(), byItself };
    const { signal } = mine.abort;
    current = mine;
    onReading(id);
    try {
      // The next sentence is made while this one is heard.
      const prepare = (part: string | undefined) => {
        const ready = part === undefined ? null : speaker.prepare(part, signal);
        ready?.catch(() => undefined);
        return ready;
      };
      let next = prepare(parts[0]);
      for (let i = 1; next && !signal.aborted; i += 1) {
        const play = await next;
        if (signal.aborted) return;
        next = prepare(parts[i]);
        await play(signal);
      }
    } catch {
      /* no sound: the text is there to read */
    } finally {
      mine.abort.abort();
      if (current === mine) {
        current = null;
        onReading(null);
      }
    }
  };

  return {
    say,
    stop,
    read(id: string) {
      const message = chat?.messages.find((m) => m.id === id);
      if (message) void say(id, message.content);
    },
    /** What `auto` depends on changed: a reading nobody clicked for ends with it. */
    recheck() {
      if (current?.byItself && !auto()) stop();
    },
    /** Every state of the chat goes through here; null = signed out. */
    update(next: Shown | null) {
      const before = chat;
      chat = next;
      const reply = next && newReply(before, next, now());
      if (reply && auto()) return void say(reply.id, reply.content, true);
      const last = next?.messages.at(-1);
      const answered = last?.role === 'user' && !before?.messages.some((m) => m.id === last.id);
      const gone =
        before?.messages.some((m) => m.id === current?.id) &&
        !next?.messages.some((m) => m.id === current?.id);
      // The user writes again, or the message is no longer shown.
      if (answered || gone) stop();
    },
  };
}

// ------------------------------------------------------------------ voice of the device

/**
 * A voice for the language that runs on the device. Others send the text to
 * their maker (e.g. "Google Deutsch" in Chrome), so they are never used.
 */
export function localVoice<
  V extends Pick<SpeechSynthesisVoice, 'lang' | 'localService' | 'default'>,
>(voices: readonly V[], locale: string): V | null {
  const fitting = voices.filter(
    (v) => v.localService && v.lang.toLowerCase().replace('_', '-').split('-')[0] === locale,
  );
  return fitting.find((v) => v.default) ?? fitting[0] ?? null;
}

const synthesis = () => (typeof speechSynthesis === 'undefined' ? null : speechSynthesis);

export function deviceVoice(locale: string): Voice | null {
  const engine = synthesis();
  const voice = engine && localVoice(engine.getVoices(), locale);
  if (!engine || !voice) return null;
  return {
    async prepare(text) {
      return (signal) =>
        new Promise((resolve, reject) => {
          if (signal.aborted) return resolve();
          const utterance = new SpeechSynthesisUtterance(text);
          utterance.voice = voice;
          utterance.lang = voice.lang;
          const cancel = () => {
            engine.cancel();
            resolve();
          };
          signal.addEventListener('abort', cancel, { once: true });
          utterance.onend = () => {
            signal.removeEventListener('abort', cancel);
            resolve();
          };
          utterance.onerror = () => {
            signal.removeEventListener('abort', cancel);
            reject(new Error('speech failed'));
          };
          engine.speak(utterance);
        });
    },
  };
}

/** Browsers load their voices late. */
export function onDeviceVoices(changed: () => void): () => void {
  const engine = synthesis();
  engine?.addEventListener?.('voiceschanged', changed);
  return () => engine?.removeEventListener?.('voiceschanged', changed);
}

/** Phones let a page speak by itself only after it spoke on a tap. */
export function unlockDeviceVoice(): void {
  const silent = synthesis() && new SpeechSynthesisUtterance(' ');
  if (!silent) return;
  silent.volume = 0;
  synthesis()?.speak(silent);
}
