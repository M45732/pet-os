import { createTranslator } from '@pet-agent/i18n';
import { describe, expect, it } from 'vitest';
import {
  PC_FAILURES,
  PC_OUTCOMES,
  planFromText,
  runPlan,
  stateKey,
  type PcAction,
  type PcStep,
} from './pc-control';

const steps = (text: string) => {
  const plan = planFromText(text);
  return plan.ok ? plan.steps : `? ${plan.clause}`;
};
const open: PcAction = { type: 'open', app: 'spotify' };
const play: PcAction = { type: 'play' };

describe('planFromText', () => {
  it.each([
    'Öffne Spotify und starte die Musik',
    'öffne spotify, dann spiel Musik ab.',
    'Mach Spotify auf und mach die Musik an!',
    'Bitte starte Spotify und dann spiele Musik',
    'Open Spotify and then play some music',
  ])('understands "%s"', (text) => expect(steps(text)).toEqual([open, play]));

  it.each([
    ['Pausiere die Musik', [{ type: 'pause' }]],
    ['mach die Musik aus', [{ type: 'pause' }]],
    ['Stop the music please', [{ type: 'pause' }]],
    ['Öffne den Taschenrechner', [{ type: 'open', app: 'calculator' }]],
    ['Klick im Editor auf Datei', [{ type: 'click', app: 'notepad', label: 'Datei' }]],
    [
      'click "Rock and Roll" in Spotify',
      [{ type: 'click', app: 'spotify', label: 'Rock and Roll' }],
    ],
    [
      'Klicke auf Sieben im Rechner und klicke auf Plus im Rechner',
      [
        { type: 'click', app: 'calculator', label: 'Sieben' },
        { type: 'click', app: 'calculator', label: 'Plus' },
      ],
    ],
  ])('understands "%s"', (text, expected) => expect(steps(text)).toEqual(expected));

  it('runs nothing when one part is not understood', () => {
    expect(steps('Öffne Spotify und lösche alle Dateien')).toBe('? lösche alle Dateien');
    expect(steps('Öffne cmd.exe')).toBe('? Öffne cmd.exe');
    expect(steps('')).toBe('? ');
  });
});

describe('runPlan', () => {
  it('stops at the first refusal', async () => {
    const asked: PcAction[] = [];
    let last: PcStep[] = [];
    await runPlan(
      [open, play, { type: 'pause' }],
      async (a) => {
        asked.push(a);
        return a.type === 'open'
          ? { ok: true, outcome: 'opened' }
          : { ok: false, failure: 'denied' };
      },
      (s) => (last = s),
    );
    expect(asked).toEqual([open, play]);
    expect(last.map((s) => stateKey(s.state))).toEqual([
      'desktop.pc.outcome.opened',
      'desktop.pc.failure.denied',
      'desktop.pc.state.skipped',
    ]);
  });
});

it('has a text for every result', () => {
  for (const locale of ['de', 'en'] as const) {
    const t = createTranslator(locale);
    for (const outcome of PC_OUTCOMES) {
      const key = stateKey({ ok: true, outcome });
      expect(t(key)).not.toBe(key);
    }
    for (const failure of PC_FAILURES) {
      const key = stateKey({ ok: false, failure });
      expect(t(key)).not.toBe(key);
    }
  }
});
