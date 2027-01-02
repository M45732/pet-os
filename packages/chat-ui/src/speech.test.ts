import type { ChatMessageView } from '@pet-agent/protocol';
import { describe, expect, it, vi } from 'vitest';
import { createSpeech, localVoice, newReply, type Voice } from './speech';

const NOW = Date.parse('2027-01-02T12:00:00.000Z');
const C1 = { id: 'c1', title: null } as never;
const C2 = { id: 'c2', title: null } as never;
const msg = (id: string, over: Partial<ChatMessageView> = {}): ChatMessageView => ({
  id,
  role: 'pet',
  kind: 'chat',
  content: `Das ist die Nachricht ${id}.`,
  aiGenerated: true,
  createdAt: '2027-01-02T11:59:00.000Z',
  ...over,
});
const chat = (messages: ChatMessageView[], conversation: never | null = C1, loaded = true) => ({
  loaded,
  conversation,
  messages,
});
const mine = msg('u', { role: 'user' });

describe('newReply', () => {
  it('finds the reply that just arrived', () => {
    expect(newReply(chat([mine]), chat([mine, msg('a')]), NOW)?.id).toBe('a');
    expect(newReply(chat([], null), chat([mine, msg('a')]), NOW)?.id).toBe('a');
    // The first message is shown before its conversation is known.
    expect(newReply(chat([mine], null), chat([mine, msg('a')]), NOW)?.id).toBe('a');
  });

  it('keeps quiet about history, other conversations, old replies and crisis help', () => {
    const after = chat([mine, msg('a')]);
    expect(newReply(null, after, NOW)).toBeNull();
    expect(newReply(chat([], null, false), after, NOW)).toBeNull();
    expect(newReply(after, after, NOW)).toBeNull();
    expect(newReply(chat([mine], C2), after, NOW)).toBeNull();
    expect(newReply(chat([msg('x', { role: 'user' })], null), after, NOW)).toBeNull();
    expect(newReply(chat([mine]), after, NOW + 3_600_000)).toBeNull();
    expect(newReply(chat([mine]), chat([mine, msg('a', { kind: 'crisis' })]), NOW)).toBeNull();
  });
});

describe('localVoice', () => {
  const voice = (lang: string, localService: boolean, isDefault = false) => ({
    lang,
    localService,
    default: isDefault,
  });
  it('takes the voice of the device, never one that sends the text away', () => {
    const own = voice('de_DE', true);
    expect(localVoice([voice('de-DE', false, true), voice('en-US', true), own], 'de')).toBe(own);
    expect(localVoice([voice('de-DE', false, true)], 'de')).toBeNull();
  });
});

/** A voice whose sentences end when the test says so. */
function fakeVoice() {
  const log: string[] = [];
  const ends: (() => void)[] = [];
  const voice: Voice = {
    prepare: async (text) => {
      log.push(`make ${text}`);
      return (signal) =>
        new Promise((resolve) => {
          log.push(`say ${text}`);
          signal.addEventListener('abort', () => resolve());
          ends.push(resolve);
        });
    },
  };
  return { voice, log, ends };
}
const settle = () => new Promise((r) => setTimeout(r));
const LONG = 'Das hier ist der erste ganze Satz. Und das hier ist dann der zweite.';

describe('createSpeech', () => {
  const setup = (auto = true) => {
    const fake = fakeVoice();
    const onReading = vi.fn();
    const speech = createSpeech({
      voice: () => fake.voice,
      auto: () => auto,
      onReading,
      now: () => NOW,
    });
    return { ...fake, onReading, speech };
  };

  it('makes the next sentence while one is heard, and says when it is done', async () => {
    const { speech, log, ends, onReading } = setup();
    speech.update(chat([mine]));
    speech.update(chat([mine, msg('a', { content: LONG })]));
    await settle();
    const [one, two] = ['Das hier ist der erste ganze Satz.', 'Und das hier ist dann der zweite.'];
    expect(log).toEqual([`make ${one}`, `make ${two}`, `say ${one}`]);
    ends[0]!();
    await settle();
    expect(log.at(-1)).toBe(`say ${two}`);
    expect(onReading.mock.calls).toEqual([['a']]);
    ends[1]!();
    await settle();
    expect(onReading).toHaveBeenLastCalledWith(null);
  });

  it('reads nothing by itself when that is off, but on a click', async () => {
    const { speech, log } = setup(false);
    speech.update(chat([mine]));
    speech.update(chat([mine, msg('a')]));
    await settle();
    expect(log).toEqual([]);
    speech.read('a');
    await settle();
    expect(log.at(-1)).toBe('say Das ist die Nachricht a.');
  });

  it('ends a reading of its own when it may no longer speak, but not one clicked for', async () => {
    const { voice } = fakeVoice();
    const onReading = vi.fn();
    let allowed = true;
    const speech = createSpeech({
      voice: () => voice,
      auto: () => allowed,
      onReading,
      now: () => NOW,
    });
    speech.update(chat([mine]));
    speech.update(chat([mine, msg('a')]));
    await settle();
    speech.recheck();
    expect(onReading).toHaveBeenLastCalledWith('a');
    allowed = false;
    speech.recheck();
    expect(onReading).toHaveBeenLastCalledWith(null);
    speech.read('a');
    await settle();
    speech.recheck();
    expect(onReading).toHaveBeenLastCalledWith('a');
  });

  it('stops for a new message of the user, a closed conversation and another reading', async () => {
    const { speech, log, onReading } = setup();
    const shown = chat([msg('a', { content: LONG }), msg('b')]);
    speech.update(shown);
    for (const end of [
      () => speech.update(chat([...shown.messages, msg('u2', { role: 'user' })])),
      () => speech.update(chat([], C2)),
      () => speech.stop(),
    ]) {
      speech.update(shown);
      speech.read('a');
      await settle();
      expect(onReading).toHaveBeenLastCalledWith('a');
      const before = log.length;
      end();
      await settle();
      expect(onReading).toHaveBeenLastCalledWith(null);
      expect(log).toHaveLength(before);
    }
    speech.update(shown);
    speech.read('a');
    await settle();
    speech.read('b');
    await settle();
    expect(onReading).toHaveBeenLastCalledWith('b');
  });

  it('survives a voice that fails or is missing', async () => {
    const onReading = vi.fn();
    const broken = createSpeech({
      voice: () => ({ prepare: () => Promise.reject(new Error('no')) }),
      auto: () => true,
      onReading,
    });
    await broken.say('x', LONG);
    expect(onReading.mock.calls).toEqual([['x'], [null]]);
    const none = createSpeech({ voice: () => null, auto: () => true, onReading });
    await none.say('x', LONG);
    expect(onReading).toHaveBeenCalledTimes(2);
  });
});
