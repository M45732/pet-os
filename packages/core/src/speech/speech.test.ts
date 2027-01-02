import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { spellOut, spokenParts } from './index';

describe('spokenParts', () => {
  it('reads sentence by sentence and short ones together', () => {
    expect(
      spokenParts('Ja! Ich habe heute schon viele Blätter gezählt. Wollen wir zusammen spielen?'),
    ).toEqual(['Ja! Ich habe heute schon viele Blätter gezählt.', 'Wollen wir zusammen spielen?']);
  });

  it('does not stop at dates and abbreviations', () => {
    for (const text of [
      'Du hast am 3. Januar einen Termin.',
      'Wir können z. B. Memory spielen, wenn du magst.',
      'Ich warte bis ca. Mittag auf dich, in Ordnung?',
    ]) {
      expect(spokenParts(text)).toEqual([text]);
    }
  });

  it('leaves out markup, addresses and emoji', () => {
    expect(spokenParts('**Hallo** 👋🏽 Arne, schau mal: https://example.com/a?b=1 🎉')).toEqual([
      'Hallo Arne, schau mal: Link',
    ]);
    expect(spokenParts('- Erst kommt das Frühstück dran\n- Dann gehen wir nach draußen')).toEqual([
      'Erst kommt das Frühstück dran',
      'Dann gehen wir nach draußen',
    ]);
    expect(spokenParts('🎉 …\n\n')).toEqual([]);
  });

  it('cuts anything, without losing words', () => {
    fc.assert(
      fc.property(fc.array(fc.stringMatching(/^[a-zäöü]{1,12}[,.!]?$/u), { minLength: 1 }), (w) => {
        const text = w.join(' ');
        const parts = spokenParts(text);
        expect(parts.every((p) => p.length > 0 && p.length <= 300)).toBe(true);
        expect(parts.join(' ')).toBe(text);
      }),
    );
  });
});

describe('spellOut', () => {
  it.each([
    ['um 9:30 Uhr', 'um neun Uhr dreißig'],
    ['um 09:05', 'um neun Uhr fünf'],
    ['um 1 Uhr', 'um ein Uhr'],
    ['am 3. Januar 2027', 'am dritten Januar zweitausendsiebenundzwanzig'],
    ['der 1. Mai', 'der erste Mai'],
    ['am 24.12.', 'am vierundzwanzigsten Dezember'],
    ['am 07.08.1987', 'am siebten August neunzehnhundertsiebenundachtzig'],
    ['1 Termin, Platz 1', 'ein Termin, Platz eins'],
    ['21 Blätter', 'einundzwanzig Blätter'],
    ['101', 'einhunderteins'],
    ['1.250 Schritte', 'eintausendzweihundertfünfzig Schritte'],
    ['3,5 km', 'drei Komma fünf Kilometer'],
    ['12,50 €', 'zwölf Euro fünfzig'],
    ['-5 °C und 80 %', '-fünf Grad und achtzig Prozent'],
    ['2-3 Tage', 'zwei bis drei Tage'],
    ['0800 111', 'null acht null null einhundertelf'],
    ['2000000', 'zwei Millionen'],
  ])('German: %s', (text, words) => expect(spellOut(text, 'de')).toBe(words));

  it.each([
    ['at 9:30', 'at nine thirty'],
    ['at 9:05 and 10:00', 'at nine oh five and ten'],
    ['on January 3, 2027', 'on January third, twenty twenty-seven'],
    ['the 20th and 21st', 'the twentieth and twenty-first'],
    ['1,250 steps', 'one thousand two hundred fifty steps'],
    ['3.5 %', 'three point five percent'],
    ['$12', 'twelve dollars'],
    ['in 1987 and 2005', 'in nineteen eighty-seven and two thousand five'],
  ])('English: %s', (text, words) => expect(spellOut(text, 'en')).toBe(words));

  it('leaves no digit', () => {
    fc.assert(
      fc.property(
        fc.stringMatching(/^[\d.,:% €a-z-]{0,40}$/u),
        fc.constantFrom('de' as const, 'en' as const),
        (text, locale) => {
          expect(spellOut(text, locale)).not.toMatch(/\d|undefined/u);
        },
      ),
    );
  });
});
