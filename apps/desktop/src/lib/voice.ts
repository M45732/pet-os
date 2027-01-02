import { spellOut } from '@pet-agent/core';
import { deviceVoice, type Voice } from '@pet-agent/chat-ui/speech';
import { Channel, invoke } from '@tauri-apps/api/core';
import { z } from 'zod';
import type { VoiceChoice } from './settings';

/** The local voice (ADR 0040): Rust loads the files and runs the engine (`voice.rs`). */
const StatusSchema = z.object({
  engine: z.boolean(),
  ready: z.boolean(),
  bytes: z.number().int().positive(),
});
export type VoiceStatus = z.infer<typeof StatusSchema>;

export const VOICE_FAILURES = [
  'missing',
  'offline',
  'damaged',
  'disk',
  'stopped',
  'busy',
  'failed',
] as const;
export type VoiceFailure = (typeof VOICE_FAILURES)[number];

export const voiceStatus = async (german: boolean): Promise<VoiceStatus> =>
  StatusSchema.parse(await invoke('voice_status', { german }));

/** Null = done; otherwise why not. Never throws. */
const outcome = async (work: Promise<unknown>): Promise<VoiceFailure | null> => {
  try {
    await work;
    return null;
  } catch (e) {
    const failure = z.enum(VOICE_FAILURES).safeParse(e);
    return failure.success ? failure.data : 'failed';
  }
};

export function downloadVoice(german: boolean, onBytes: (bytes: number) => void) {
  const progress = new Channel<unknown>();
  progress.onmessage = (bytes) => {
    if (typeof bytes === 'number') onBytes(bytes);
  };
  return outcome(invoke('voice_download', { german, progress }));
}
export const stopVoiceDownload = () => invoke<void>('voice_download_stop');
export const removeVoice = (german: boolean) => outcome(invoke('voice_remove', { german }));

// ------------------------------------------------------------------ speaking (pet window)

const SAMPLE_RATE = 24_000;

/** 16 bit samples, little endian, as the numbers Web Audio wants. */
export function toSamples(raw: ArrayBuffer): Float32Array<ArrayBuffer> {
  const view = new DataView(raw);
  const samples = new Float32Array(raw.byteLength >> 1);
  for (let i = 0; i < samples.length; i += 1) samples[i] = view.getInt16(i * 2, true) / 32_768;
  return samples;
}

let audio: AudioContext | null = null;

async function play(samples: Float32Array<ArrayBuffer>, signal: AbortSignal): Promise<void> {
  audio ??= new AudioContext();
  if (audio.state === 'suspended') await audio.resume();
  const buffer = audio.createBuffer(1, samples.length, SAMPLE_RATE);
  buffer.copyToChannel(samples, 0);
  const source = audio.createBufferSource();
  source.buffer = buffer;
  source.connect(audio.destination);
  await new Promise<void>((resolve) => {
    if (signal.aborted) return resolve();
    signal.addEventListener('abort', () => source.stop(), { once: true });
    source.onended = () => resolve();
    source.start();
  });
}

const localVoice = (voice: string, locale: 'de' | 'en'): Voice => ({
  async prepare(text, signal) {
    if (signal.aborted) throw new Error('stopped');
    const stop = () => void invoke('voice_stop');
    signal.addEventListener('abort', stop, { once: true });
    try {
      const raw = await invoke<ArrayBuffer>('voice_speak', {
        text: spellOut(text, locale),
        voice,
        german: locale === 'de',
      });
      const samples = toSamples(raw);
      return (playing) => play(samples, playing);
    } finally {
      signal.removeEventListener('abort', stop);
    }
  },
});

/** Speaks with the first voice; a sentence it cannot make is said by the second one. */
export function withFallback(first: Voice, second: Voice | null): Voice {
  return {
    async prepare(text, signal) {
      try {
        return await first.prepare(text, signal);
      } catch (e) {
        if (!second || signal.aborted) throw e;
        return second.prepare(text, signal);
      }
    },
  };
}

/** The voice from the settings; while it is not there (or fails), the one of Windows. */
export function chosenVoice(choice: VoiceChoice, locale: 'de' | 'en'): Voice | null {
  const device = deviceVoice(locale);
  return choice === 'device' ? device : withFallback(localVoice(choice, locale), device);
}
