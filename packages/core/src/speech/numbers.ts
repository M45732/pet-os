/**
 * The local voice (ADR 0040) knows letters but no digits: "9:30 Uhr" comes out
 * as noise. So numbers, times, dates and a few signs become words first.
 */
type Locale = 'de' | 'en';

// ------------------------------------------------------------------ German

const DE_ONES =
  'null ein zwei drei vier fünf sechs sieben acht neun zehn elf zwölf dreizehn vierzehn fünfzehn sechzehn siebzehn achtzehn neunzehn'.split(
    ' ',
  );
const DE_TENS = '- - zwanzig dreißig vierzig fünfzig sechzig siebzig achtzig neunzig'.split(' ');
const DE_MONTHS =
  'Januar Februar März April Mai Juni Juli August September Oktober November Dezember'.split(' ');

/** "ein" at the end, as in "einundzwanzig" and "ein Termin". */
function deStem(n: number): string {
  if (n < 20) return DE_ONES[n]!;
  if (n < 100) {
    const tens = DE_TENS[Math.floor(n / 10)]!;
    return n % 10 ? `${DE_ONES[n % 10]}und${tens}` : tens;
  }
  if (n < 1000) return `${DE_ONES[Math.floor(n / 100)]}hundert${n % 100 ? deStem(n % 100) : ''}`;
  if (n < 1_000_000) {
    return `${deStem(Math.floor(n / 1000))}tausend${n % 1000 ? deStem(n % 1000) : ''}`;
  }
  const millions = Math.floor(n / 1_000_000);
  const rest = n % 1_000_000;
  const head = millions === 1 ? 'eine Million' : `${deStem(millions)} Millionen`;
  return rest ? `${head} ${deStem(rest)}` : head;
}
const deNumber = (n: number) => deStem(n).replace(/ein$/u, 'eins');
const deYear = (n: number) =>
  n >= 1500 && n < 2000
    ? `${deStem(Math.floor(n / 100))}hundert${n % 100 ? deNumber(n % 100) : ''}`
    : deNumber(n);
const deOrdinal = (n: number) =>
  ({ 1: 'erst', 3: 'dritt', 7: 'siebt', 8: 'acht' })[n] ?? `${deStem(n)}${n < 20 ? 't' : 'st'}`;

/** "am dritten", "der dritte", "dritter". */
function deDay(before: string, day: number): string {
  const ending = /\b(?:am|ab|bis|dem|den|des|seit|vom|zum)\s*$/iu.test(before)
    ? 'en'
    : /\bder\s*$/iu.test(before)
      ? 'e'
      : 'er';
  return deOrdinal(day) + ending;
}

function deTime(hour: string, minute: string): string {
  const h = Number(hour);
  return `${h === 1 ? 'ein' : deNumber(h)} Uhr${Number(minute) ? ` ${deNumber(Number(minute))}` : ''}`;
}

const MONTHS_DE = DE_MONTHS.join('|');

function german(text: string): string {
  return (
    text
      // 03.01.2027, 3.1.
      .replace(
        /(?<![\d.,])(0?[1-9]|[12]\d|3[01])\.(0?[1-9]|1[0-2])\.(\d{4})?(?!\d)/gu,
        (_all, day: string, month: string, year: string | undefined, at: number, all: string) =>
          `${deDay(all.slice(0, at), Number(day))} ${DE_MONTHS[Number(month) - 1]}${
            year ? ` ${deYear(Number(year))}` : ''
          }`,
      )
      // 3. Januar 2027
      .replace(
        new RegExp(`(?<![\\d.,])(\\d{1,2})\\. ?(${MONTHS_DE})(?: (\\d{4}))?\\b`, 'gu'),
        (_all, day: string, month: string, year: string | undefined, at: number, all: string) =>
          `${deDay(all.slice(0, at), Number(day))} ${month}${year ? ` ${deYear(Number(year))}` : ''}`,
      )
      .replace(/(?<![\d:])([01]?\d|2[0-4]):([0-5]\d)(?![\d:])(?: ?Uhr)?/gu, (_all, h, m) =>
        deTime(h as string, m as string),
      )
      .replace(/(?<![\d:,.])([01]?\d|2[0-4]) ?Uhr/gu, (_all, h) => deTime(h as string, '0'))
      .replace(/(\d+),(\d\d) ?€/gu, (_all, euro: string, cent: string) =>
        Number(cent) ? `${euro} Euro ${Number(cent)}` : `${euro} Euro`,
      )
      .replace(/(?<=\d) ?€/gu, ' Euro')
      .replace(/(?<=\d) ?%/gu, ' Prozent')
      .replace(/(?<=\d) ?°C?/gu, ' Grad')
      .replace(/(?<=\d) ?km\b/gu, ' Kilometer')
      .replace(/(?<=\d)\.(?=\d{3}(?!\d))/gu, '')
      .replace(/(?<=\d) ?[–-] ?(?=\d)/gu, ' bis ')
      .replace(/(\d+),(\d+)/gu, (_all, whole: string, part: string) =>
        [whole, 'Komma', ...part].join(' '),
      )
      .replace(/\bz\. ?B\./gu, 'zum Beispiel')
      .replace(/ & /gu, ' und ')
      .replace(/(?<![\p{L}\d])[1-9]\d{3}(?!\d)/gu, (n) => deYear(Number(n)))
      .replace(/\d+/gu, (digits, at: number, all: string) =>
        /^(?:0\d|\d{10})/u.test(digits)
          ? [...digits].map((d) => deNumber(Number(d))).join(' ')
          : digits === '1' && /^ \p{L}/u.test(all.slice(at + 1))
            ? 'ein'
            : deNumber(Number(digits)),
      )
  );
}

// ------------------------------------------------------------------ English

const EN_ONES =
  'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(
    ' ',
  );
const EN_TENS = '- - twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
const EN_MONTHS =
  'January February March April May June July August September October November December'.split(
    ' ',
  );
const EN_IRREGULAR: Record<string, string> = {
  one: 'first',
  two: 'second',
  three: 'third',
  five: 'fifth',
  eight: 'eighth',
  nine: 'ninth',
  twelve: 'twelfth',
};

function enNumber(n: number): string {
  if (n < 20) return EN_ONES[n]!;
  if (n < 100) {
    return EN_TENS[Math.floor(n / 10)]! + (n % 10 ? `-${EN_ONES[n % 10]}` : '');
  }
  for (const [size, name] of [
    [1_000_000, 'million'],
    [1000, 'thousand'],
    [100, 'hundred'],
  ] as const) {
    if (n >= size) {
      const rest = n % size;
      return `${enNumber(Math.floor(n / size))} ${name}${rest ? ` ${enNumber(rest)}` : ''}`;
    }
  }
  return '';
}
const enOrdinal = (n: number) =>
  enNumber(n).replace(/[a-z]+$/u, (w) => EN_IRREGULAR[w] ?? `${w.replace(/y$/u, 'ie')}th`);
const enPair = (n: number) => (n < 10 ? `oh ${enNumber(n)}` : enNumber(n));
const enYear = (n: number) =>
  (n >= 1500 && n < 2000) || (n >= 2010 && n < 2100)
    ? `${enNumber(Math.floor(n / 100))} ${n % 100 ? enPair(n % 100) : 'hundred'}`
    : enNumber(n);

function english(text: string): string {
  return text
    .replace(
      new RegExp(`\\b(${EN_MONTHS.join('|')}) (\\d{1,2})(?:st|nd|rd|th)?\\b(?!:)`, 'gu'),
      (_all, month: string, day: string) => `${month} ${enOrdinal(Number(day))}`,
    )
    .replace(/(?<!\d)(\d{1,3})(?:st|nd|rd|th)\b/gu, (_all, n: string) => enOrdinal(Number(n)))
    .replace(/(?<![\d:])([01]?\d|2[0-4]):([0-5]\d)(?![\d:])/gu, (_all, h: string, m: string) =>
      Number(m) ? `${enNumber(Number(h))} ${enPair(Number(m))}` : enNumber(Number(h)),
    )
    .replace(/([$€£])(\d+(?:,\d{3})*(?:\.\d+)?)/gu, (_all, sign: string, n: string) =>
      [n, { $: 'dollars', '€': 'euros', '£': 'pounds' }[sign]].join(' '),
    )
    .replace(/(?<=\d) ?€/gu, ' euros')
    .replace(/(?<=\d) ?%/gu, ' percent')
    .replace(/(?<=\d) ?°[CF]?/gu, ' degrees')
    .replace(/(?<=\d),(?=\d{3}(?!\d))/gu, '')
    .replace(/(?<=\d) ?[–-] ?(?=\d)/gu, ' to ')
    .replace(/(\d+)\.(\d+)/gu, (_all, whole: string, part: string) =>
      [whole, 'point', ...part].join(' '),
    )
    .replace(/ & /gu, ' and ')
    .replace(/(?<![\p{L}\d])[1-9]\d{3}(?!\d)/gu, (n) => enYear(Number(n)))
    .replace(/\d+/gu, (digits) =>
      /^(?:0\d|\d{10})/u.test(digits)
        ? [...digits].map((d) => enNumber(Number(d))).join(' ')
        : enNumber(Number(digits)),
    );
}

/** Numbers, times, dates and amounts as words. The result has no digits. */
export function spellOut(text: string, locale: Locale): string {
  return locale === 'de' ? german(text) : english(text);
}
