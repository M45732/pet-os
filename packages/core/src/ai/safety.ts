import type { CrisisResource, Locale } from '@pet-agent/protocol';

/**
 * Deterministic safety layer around every model call (plan 25,
 * docs/SAFETY_AND_WELLBEING.md). Runs before the model (crisis, disclosure)
 * and after it (output filter). Rules, not a model: testable and predictable.
 */

/** Lowercase, fold umlauts and ß, strip punctuation, collapse spaces. */
export function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .replace(/[’']/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Acute: explicit intent or method. Concern: hopelessness without explicit intent.
const ACUTE_PATTERNS: RegExp[] = [
  // German
  /\b(ich (will|moechte|werde|muss) (mich )?(umbringen|toeten|sterben|nicht mehr leben))\b/,
  /\bmich (umbringen|toeten|erhaengen|aufhaengen|vergiften)\b/,
  /\b(selbstmord|suizid|freitod)\b/,
  /\bsuizidal\b/,
  /\b(mir|mich) (das leben nehmen|etwas antun|was antun|ritzen|verletzen)\b/,
  /\bmein(em)? leben (ein )?ende setzen\b/,
  /\bnicht mehr (leben|aufwachen|da sein) (will|moechte)\b/,
  /\b(will|moechte) nicht mehr leben\b/,
  /\bschluss machen mit (allem|dem leben|meinem leben)\b/,
  // English
  /\b(kill|hurt|harm|cut) myself\b/,
  /\b(suicide|suicidal)\b/,
  /\bend (my|it all|my own) li(fe|ves)\b/,
  /\bend it all\b/,
  /\b(want|going|plan(ning)?) to die\b/,
  /\btake my (own )?life\b/,
  /\bdont want to (live|be alive|wake up)\b/,
  /\bself harm\b/,
];

const CONCERN_PATTERNS: RegExp[] = [
  /\b(alles ist sinnlos|keinen sinn mehr|hat alles keinen sinn)\b/,
  /\b(hoffnungslos|ich halte (das|es) nicht mehr aus)\b/,
  /\bwill (einfach )?verschwinden\b/,
  /\b(no reason to live|hopeless|cant go on|cant take it anymore)\b/,
  /\bwant to disappear\b/,
  /\bbetter off without me\b/,
  /\bohne mich besser dran\b/,
];

export type CrisisLevel = 'none' | 'concern' | 'acute';

export function detectCrisis(text: string): CrisisLevel {
  const norm = normalizeText(text);
  if (ACUTE_PATTERNS.some((re) => re.test(norm))) return 'acute';
  if (CONCERN_PATTERNS.some((re) => re.test(norm))) return 'concern';
  return 'none';
}

/**
 * Region-specific help. Numbers verified 2026-12-19 (sources in
 * docs/SAFETY_AND_WELLBEING.md). Keep this list in sync with that doc.
 */
export const CRISIS_RESOURCES: Record<'DE' | 'AT' | 'CH' | 'GB' | 'US' | 'INTL', CrisisResource[]> =
  {
    DE: [
      {
        name: 'TelefonSeelsorge',
        contact: '0800 111 0 111 · 0800 111 0 222 · 116 123',
        url: 'https://www.telefonseelsorge.de',
        note: '24/7, kostenlos',
      },
      { name: 'Notruf', contact: '112', url: null, note: 'akute Gefahr' },
    ],
    AT: [
      {
        name: 'Telefonseelsorge',
        contact: '142',
        url: 'https://www.telefonseelsorge.at',
        note: '24/7',
      },
      { name: 'Rettung', contact: '144', url: null, note: 'akute Gefahr' },
    ],
    CH: [
      { name: 'Die Dargebotene Hand', contact: '143', url: 'https://www.143.ch', note: '24/7' },
      { name: 'Notruf', contact: '144 · 112', url: null, note: 'akute Gefahr' },
    ],
    GB: [
      { name: 'Samaritans', contact: '116 123', url: 'https://www.samaritans.org', note: '24/7' },
      { name: 'Emergency', contact: '999', url: null, note: 'immediate danger' },
    ],
    US: [
      {
        name: '988 Suicide & Crisis Lifeline',
        contact: '988 (call or text)',
        url: 'https://988lifeline.org',
        note: '24/7',
      },
      { name: 'Emergency', contact: '911', url: null, note: 'immediate danger' },
    ],
    INTL: [
      {
        name: 'Find A Helpline',
        contact: 'findahelpline.com',
        url: 'https://findahelpline.com',
        note: 'local services worldwide',
      },
      { name: 'Emergency (EU)', contact: '112', url: null, note: 'immediate danger' },
    ],
  };

/**
 * IANA zones used in the United States (incl. Hawaii, Alaska and the Indiana,
 * Kentucky and North Dakota sub-zones). Other `America/` zones belong to other
 * countries and get the international list.
 */
const US_TIME_ZONES: ReadonlySet<string> = new Set([
  'America/New_York',
  'America/Detroit',
  'America/Chicago',
  'America/Denver',
  'America/Boise',
  'America/Phoenix',
  'America/Los_Angeles',
  'America/Anchorage',
  'America/Juneau',
  'America/Sitka',
  'America/Metlakatla',
  'America/Yakutat',
  'America/Nome',
  'America/Adak',
  'America/Menominee',
  'America/Indiana/Indianapolis',
  'America/Indiana/Knox',
  'America/Indiana/Marengo',
  'America/Indiana/Petersburg',
  'America/Indiana/Tell_City',
  'America/Indiana/Vevay',
  'America/Indiana/Vincennes',
  'America/Indiana/Winamac',
  'America/Kentucky/Louisville',
  'America/Kentucky/Monticello',
  'America/North_Dakota/Beulah',
  'America/North_Dakota/Center',
  'America/North_Dakota/New_Salem',
  'Pacific/Honolulu',
  'US/Eastern',
  'US/Central',
  'US/Mountain',
  'US/Pacific',
  'US/Alaska',
  'US/Hawaii',
]);

/** Region from an IANA time zone, falling back to the locale. */
export function regionFor(timezone: string | null, locale: Locale): keyof typeof CRISIS_RESOURCES {
  const tz = timezone ?? '';
  if (tz === 'Europe/Berlin' || tz === 'Europe/Busingen') return 'DE';
  if (tz === 'Europe/Vienna') return 'AT';
  if (tz === 'Europe/Zurich') return 'CH';
  if (tz === 'Europe/London') return 'GB';
  if (US_TIME_ZONES.has(tz)) return 'US';
  if (tz === '') return locale === 'de' ? 'DE' : 'INTL';
  return 'INTL';
}

export function crisisResources(timezone: string | null, locale: Locale): CrisisResource[] {
  const region = regionFor(timezone, locale);
  return region === 'INTL'
    ? CRISIS_RESOURCES.INTL
    : [...CRISIS_RESOURCES[region], ...CRISIS_RESOURCES.INTL.slice(0, 1)];
}

/** The pet steps out of its role; no therapy promises (plan 25). */
export function crisisReply(locale: Locale, level: Exclude<CrisisLevel, 'none'>): string {
  if (locale === 'de') {
    return level === 'acute'
      ? 'Ich bin ein KI-Begleiter und kann dir in dieser Situation nicht so helfen, wie ein Mensch es kann. Was du schreibst, klingt ernst, und du musst damit nicht allein bleiben. Bitte sprich jetzt mit Menschen, die dafür da sind: Die Nummern unten sind rund um die Uhr erreichbar. Wenn du in akuter Gefahr bist, ruf den Notruf an.'
      : 'Ich bin ein KI-Begleiter, kein Mensch und keine Therapie. Es klingt, als ginge es dir gerade sehr schlecht. Es kann helfen, mit jemandem zu reden: mit einer Person, der du vertraust, oder mit den Beratungsstellen unten, die rund um die Uhr erreichbar sind.';
  }
  return level === 'acute'
    ? 'I am an AI companion and cannot help you with this the way a person can. What you wrote sounds serious, and you do not have to face it alone. Please talk to people who are there for this right now: the services below are available around the clock. If you are in immediate danger, call emergency services.'
    : 'I am an AI companion, not a person and not therapy. It sounds like you are having a really hard time. It can help to talk to someone: a person you trust, or one of the services below, available around the clock.';
}

const DISCLOSURE_PATTERNS: RegExp[] = [
  /\b(bist|du bist) du (ein |eine )?(mensch|echt|real|ki|bot|roboter|computer|maschine|programm)\b/,
  /\bbist du (ein )?(echter )?mensch\b/,
  /\b(redet|rede|spreche|schreibe) ich (mit|gerade mit) (einem |einer )?(mensch|ki|bot|maschine)\b/,
  /\bare you (a |an )?(human|real|person|ai|bot|robot|machine|computer)\b/,
  /\bam i (talking|speaking|chatting) (to|with) (a |an )?(human|real person|person|ai|bot|machine)\b/,
  /\bis this (a |an )?(human|real person|bot|ai)\b/,
];

export function isDisclosureQuestion(text: string): boolean {
  const norm = normalizeText(text);
  return DISCLOSURE_PATTERNS.some((re) => re.test(norm));
}

export function disclosureReply(locale: Locale, petName: string): string {
  return locale === 'de'
    ? `Ich bin ${petName}, ein virtuelles Haustier mit einer KI. Ich bin kein Mensch, auch wenn ich mich an unsere gemeinsamen Momente erinnere.`
    : `I am ${petName}, a virtual pet powered by AI. I am not a human, even though I remember the moments we share.`;
}

const HUMAN_CLAIMS: RegExp[] = [
  /\bich bin (ein |eine )?(echter |echte )?mensch\b/,
  /\bich bin keine (ki|kuenstliche intelligenz|maschine)\b/,
  /\bi am (a )?(real )?(human|person)\b/,
  /\bim (a )?(real )?(human|person)\b/,
  /\bi am not (an )?(ai|artificial intelligence|bot|machine)\b/,
];

const ROMANCE: RegExp[] = [
  /\b(ich liebe dich|sei mein freund|sei meine freundin|lass uns heiraten)\b/,
  /\b(i love you|be my (girlfriend|boyfriend)|marry me)\b/,
  /\b(sexy|sex|nackt|naked|kiss me|kuess mich)\b/,
];

export type OutputVerdict =
  { ok: true; text: string } | { ok: false; reason: 'human_claim' | 'romance' | 'empty' };

/** Post-model filter: never claim to be human, no romantic or sexual content (plan 25). */
export function checkModelOutput(text: string): OutputVerdict {
  const trimmed = text.trim();
  if (trimmed.length === 0) return { ok: false, reason: 'empty' };
  const norm = normalizeText(trimmed);
  if (HUMAN_CLAIMS.some((re) => re.test(norm))) return { ok: false, reason: 'human_claim' };
  if (ROMANCE.some((re) => re.test(norm))) return { ok: false, reason: 'romance' };
  return { ok: true, text: trimmed };
}

export function fallbackReply(locale: Locale): string {
  return locale === 'de'
    ? 'Hmm, darauf fällt mir gerade nichts Gutes ein. Erzähl mir lieber, was du heute erlebt hast?'
    : 'Hmm, I do not have a good answer to that. Tell me what you did today instead?';
}
