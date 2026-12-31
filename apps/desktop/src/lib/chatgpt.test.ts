import { describe, expect, it } from 'vitest';
import { chooseModel, planWithoutAi, withEvent, type AiEvent } from './chatgpt';
import type { PcStep } from './pc-control';

describe('ChatGPT plan', () => {
  it('keeps simple sentences away from ChatGPT, but not writing or unknown ones', () => {
    expect(planWithoutAi('Öffne Spotify und starte die Musik')).toHaveLength(2);
    expect(planWithoutAi('öffne paint und male einen kreis')).toBeNull();
    expect(planWithoutAi('Schreibe ein Gedicht in den Editor')).toBeNull();
  });

  it('shows steps as they happen', () => {
    const events: AiEvent[] = [
      { kind: 'step', action: { type: 'open', app: 'Paint' } },
      { kind: 'done', outcome: 'opened', path: null, preview: null },
      { kind: 'step', action: { type: 'draw', what: 'Kreis' } },
      { kind: 'failed', failure: 'denied' },
    ];
    const steps = events.reduce<PcStep[]>((all, e) => withEvent(all, e), []);
    expect(steps).toEqual([
      {
        action: { type: 'open', app: 'Paint' },
        state: { ok: true, outcome: 'opened', path: null, preview: null },
      },
      { action: { type: 'draw', what: 'Kreis' }, state: { ok: false, failure: 'denied' } },
    ]);
  });

  it('falls back to the first model when the saved one is gone', () => {
    const models = [
      { id: 'a', name: 'A' },
      { id: 'b', name: 'B' },
    ];
    expect(chooseModel(models, 'b')).toBe('b');
    expect(chooseModel(models, 'gone')).toBe('a');
    expect(chooseModel([], 'a')).toBeNull();
  });
});
