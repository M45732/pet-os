import type { Voice } from '@pet-agent/chat-ui/speech';
import { describe, expect, it, vi } from 'vitest';
import { toSamples, withFallback } from './voice';

describe('toSamples', () => {
  it('reads 16 bit samples and ignores half a one', () => {
    const raw = new Uint8Array([0, 0, 0, 128, 0, 64, 9]).buffer;
    expect([...toSamples(raw)]).toEqual([0, -1, 0.5]);
  });
});

describe('withFallback', () => {
  const works = (name: string, log: string[]): Voice => ({
    prepare: async () => async () => void log.push(name),
  });
  const broken: Voice = { prepare: () => Promise.reject(new Error('missing')) };
  const { signal } = new AbortController();

  it('takes the voice of Windows only when the chosen one cannot speak', async () => {
    const log: string[] = [];
    await (
      await withFallback(works('own', log), works('device', log)).prepare('Hi', signal)
    )(signal);
    await (
      await withFallback(broken, works('device', log)).prepare('Hi', signal)
    )(signal);
    expect(log).toEqual(['own', 'device']);
    await expect(withFallback(broken, null).prepare('Hi', signal)).rejects.toThrow('missing');
  });

  it('stays quiet after a stop', async () => {
    const device = { prepare: vi.fn() };
    await expect(withFallback(broken, device).prepare('Hi', AbortSignal.abort())).rejects.toThrow();
    expect(device.prepare).not.toHaveBeenCalled();
  });
});
