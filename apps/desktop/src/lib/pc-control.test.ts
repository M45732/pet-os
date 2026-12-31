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
const open: PcAction = { type: 'open', app: 'Spotify' };
const play: PcAction = { type: 'play' };

describe('planFromText', () => {
  it.each([
    'Öffne Spotify und starte die Musik',
    'öffne Spotify, dann spiel Musik ab.',
    'Mach Spotify auf und mach die Musik an!',
    'Bitte starte Spotify und dann spiele Musik',
    'Open Spotify and then play some music',
    'Öffne Spotify dann spiele Musik',
    'Open  Spotify then play music',
  ])('understands "%s"', (text) => expect(steps(text)).toEqual([open, play]));

  it.each([
    ['Pausiere die Musik', [{ type: 'pause' }]],
    ['mach die Musik aus', [{ type: 'pause' }]],
    ['Stop the music please', [{ type: 'pause' }]],
    ['Öffne den Taschenrechner', [{ type: 'open', app: 'Taschenrechner' }]],
    ['Klick im Editor auf Datei', [{ type: 'click', app: 'Editor', label: 'Datei' }]],
    [
      'click "Rock and Roll" in Spotify',
      [{ type: 'click', app: 'Spotify', label: 'Rock and Roll' }],
    ],
    [
      'Klicke auf Sieben im Rechner und klicke auf Plus im Rechner',
      [
        { type: 'click', app: 'Rechner', label: 'Sieben' },
        { type: 'click', app: 'Rechner', label: 'Plus' },
      ],
    ],
  ])('understands "%s"', (text, expected) => expect(steps(text)).toEqual(expected));

  it.each([
    ['Öffne Visual Studio Code', { type: 'open', app: 'Visual Studio Code' }],
    ['Schreibe Hallo Welt in den Editor', { type: 'type', app: 'Editor', text: 'Hallo Welt' }],
    [
      'Gib "Milch, Brot und Eier in Dosen" im Editor ein',
      { type: 'type', app: 'Editor', text: 'Milch, Brot und Eier in Dosen' },
    ],
    [
      'Schreibe "Jazz" in das Feld "Suche" in Spotify',
      { type: 'type', app: 'Spotify', text: 'Jazz', field: 'Suche' },
    ],
    [
      'Type hello into the field Subject of Outlook',
      { type: 'type', app: 'Outlook', text: 'hello', field: 'Subject' },
    ],
    ['Type  " a  b then c " into Notepad', { type: 'type', app: 'Notepad', text: ' a  b then c ' }],
    [
      'Type “He said "Hello"” into Notepad',
      { type: 'type', app: 'Notepad', text: 'He said "Hello"' },
    ],
    [
      'Schreibe "Er sagte „Hallo“" in den Editor',
      { type: 'type', app: 'Editor', text: 'Er sagte „Hallo“' },
    ],
    [
      'Schreibe „Jazz" in das Feld „Suche“ in Spotify',
      { type: 'type', app: 'Spotify', text: 'Jazz', field: 'Suche' },
    ],
    ['Click " Save " in Paint', { type: 'click', app: 'Paint', label: 'Save' }],
    ['Mach einen Screenshot von Discord', { type: 'screenshot', app: 'Discord' }],
    ['Screenshot vom Editor', { type: 'screenshot', app: 'Editor' }],
    ['Take a screenshot of the calculator', { type: 'screenshot', app: 'calculator' }],
    ['Click Save in Paint', { type: 'click', app: 'Paint', label: 'Save' }],
  ])('understands "%s"', (text, expected) => expect(steps(text)).toEqual([expected]));

  it('runs nothing when one part is not understood', () => {
    expect(steps('Öffne Spotify und lösche alle Dateien')).toBe('? lösche alle Dateien');
    expect(steps('Schreibe "a, b" irgendwohin')).toBe('? Schreibe a, b irgendwohin');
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
