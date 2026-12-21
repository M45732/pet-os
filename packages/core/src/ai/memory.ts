import type { MemoryKind, MemorySensitivity } from '@pet-agent/protocol';
import { normalizeText } from './safety';

/**
 * Memory engine rules (plan 9, docs/MEMORY_ENGINE.md). Every memory, whether
 * typed by the user or proposed by the model, passes `reviewMemory` before it
 * is stored. Retrieval is selective: only a few relevant memories reach a prompt.
 */

const DAY = 24 * 60 * 60 * 1000;

/** Retention per kind; null = until the user deletes it. Mirrors docs/PRIVACY.md. */
export const MEMORY_RETENTION_MS: Record<MemoryKind, number | null> = {
  short_term: 1 * DAY,
  working: 14 * DAY,
  episodic: 365 * DAY,
  semantic: null,
  procedural: null,
  relationship: null,
};

/** Model proposals may only create these kinds. */
export const MODEL_WRITABLE_KINDS: readonly MemoryKind[] = ['episodic', 'semantic', 'relationship'];

const SECRET_PATTERNS: { name: string; re: RegExp }[] = [
  { name: 'api_key', re: /\b(sk|pk|rk)-[A-Za-z0-9_-]{16,}/ },
  { name: 'api_key', re: /\bsk-(or|ant|proj)-[A-Za-z0-9_-]{10,}/ },
  {
    name: 'github_token',
    re: /\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}|\bgithub_pat_[A-Za-z0-9_]{20,}/,
  },
  { name: 'aws_key', re: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: 'google_key', re: /\bAIza[0-9A-Za-z_-]{30,}/ },
  { name: 'slack_token', re: /\bxox[abprs]-[A-Za-z0-9-]{10,}/ },
  { name: 'jwt', re: /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\./ },
  { name: 'private_key', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { name: 'iban', re: /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){3,7}(?: ?[A-Z0-9]{1,3})?\b/ },
];

const SECRET_PHRASES: RegExp[] = [
  /\b(passwort|kennwort|password|passcode|pw)\b.{0,20}\b(ist|lautet|is|:)?\s*\S{3,}/,
  /\b(pin|tan|puk|otp|2fa|zugangscode|sicherheitscode|security code|access code|verification code|bestaetigungscode)\b.{0,15}\d{3,}/,
  /\b(code|pin)\s*(ist|lautet|is)?\s*\d{4,8}\b/,
];

function luhnValid(digits: string): boolean {
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return sum % 10 === 0;
}

function containsCardNumber(text: string): boolean {
  const candidates = text.match(/\b(?:\d[ -]?){13,19}\b/g) ?? [];
  return candidates.some((c) => {
    const digits = c.replace(/[ -]/g, '');
    return digits.length >= 13 && digits.length <= 19 && luhnValid(digits);
  });
}

/** Special categories (GDPR Art. 9) and similar: stored only with explicit consent. */
const SENSITIVE_PATTERNS: RegExp[] = [
  // health
  /\b(krank|krankheit|diagnose|depression|depressiv|angststoerung|therapie|therapeut|medikament|tabletten|psychiat|klinik|krebs|diabetes|schwanger|behinderung)\w*/,
  /\b(illness|diagnos|depress|anxiety disorder|therapy|therapist|medication|psychiatr|cancer|diabetes|pregnan|disabilit|hiv)\w*/,
  // religion, politics, unions
  /\b(religion|religioes|kirche|moschee|synagoge|muslim|christlich|christentum|juedisch|judentum|jewish|atheist|partei|waehle|gewerkschaft|union member|democrat|republican|vote for)\w*/,
  // sexual orientation and life
  /\b(schwul|lesbisch|bisexuell|queer|transgender|transsexu|transident|gay|lesbian|bisexual|sexual|sexuell)\w*/,
  // ethnicity, biometrics
  /\b(ethnie|ethnisch|hautfarbe|ethnic|fingerabdruck|fingerprint|genetisch|genetic)\w*/,
];

export type MemoryReview =
  | { ok: true; sensitivity: MemorySensitivity }
  | {
      ok: false;
      reason: 'secret' | 'sensitive_without_consent' | 'kind_not_allowed' | 'too_long' | 'empty';
    };

export interface MemoryCandidate {
  kind: MemoryKind;
  content: string;
  source: 'user' | 'model' | 'system';
  allowSensitive: boolean;
}

export function containsSecret(text: string): boolean {
  if (SECRET_PATTERNS.some((p) => p.re.test(text))) return true;
  if (containsCardNumber(text)) return true;
  const norm = normalizeText(text);
  return SECRET_PHRASES.some((re) => re.test(norm));
}

export function isSensitive(text: string): boolean {
  const norm = normalizeText(text);
  return SENSITIVE_PATTERNS.some((re) => re.test(norm));
}

export function reviewMemory(candidate: MemoryCandidate, maxChars = 500): MemoryReview {
  const content = candidate.content.trim();
  if (content.length === 0) return { ok: false, reason: 'empty' };
  if (content.length > maxChars) return { ok: false, reason: 'too_long' };
  if (candidate.source === 'model' && !MODEL_WRITABLE_KINDS.includes(candidate.kind)) {
    return { ok: false, reason: 'kind_not_allowed' };
  }
  if (containsSecret(content)) return { ok: false, reason: 'secret' };
  if (isSensitive(content)) {
    // Model proposals never store sensitive data; users can with explicit consent.
    if (candidate.source !== 'user' || !candidate.allowSensitive) {
      return { ok: false, reason: 'sensitive_without_consent' };
    }
    return { ok: true, sensitivity: 'sensitive' };
  }
  return { ok: true, sensitivity: 'normal' };
}

export function expiryFor(kind: MemoryKind, now: Date): Date | null {
  const ms = MEMORY_RETENTION_MS[kind];
  return ms === null ? null : new Date(now.getTime() + ms);
}

export function defaultScores(source: 'user' | 'model' | 'system'): {
  relevance: number;
  trust: number;
} {
  if (source === 'user') return { relevance: 70, trust: 90 };
  if (source === 'system') return { relevance: 50, trust: 80 };
  return { relevance: 50, trust: 50 };
}

export interface RetrievableMemory {
  id: string;
  kind: MemoryKind;
  content: string;
  relevance: number;
  sensitivity: MemorySensitivity;
  expiresAt: Date | null;
  updatedAt: Date;
}

const STOP = new Set([
  'der',
  'die',
  'das',
  'und',
  'ist',
  'ich',
  'du',
  'ein',
  'eine',
  'mit',
  'zu',
  'in',
  'den',
  'dem',
  'nicht',
  'auf',
  'es',
  'the',
  'a',
  'an',
  'and',
  'is',
  'i',
  'you',
  'to',
  'of',
  'in',
  'it',
  'my',
  'me',
  'do',
  'what',
  'was',
  'wie',
  'was',
]);

function tokens(text: string): Set<string> {
  return new Set(
    normalizeText(text)
      .split(' ')
      .filter((w) => w.length > 2 && !STOP.has(w)),
  );
}

/**
 * Selective retrieval: keyword overlap, stored relevance and recency.
 * Sensitive memories need a direct keyword match to be included at all.
 */
export function selectMemories<T extends RetrievableMemory>(
  memories: readonly T[],
  query: string,
  now: Date,
  limit = 6,
): T[] {
  const q = tokens(query);
  const scored = memories
    .filter((m) => m.expiresAt === null || m.expiresAt.getTime() > now.getTime())
    .map((m) => {
      const words = tokens(m.content);
      let overlap = 0;
      for (const w of q) if (words.has(w)) overlap++;
      const ageDays = (now.getTime() - m.updatedAt.getTime()) / DAY;
      const recency = Math.max(0, 1 - ageDays / 90);
      const base = m.kind === 'relationship' ? 0.3 : 0;
      return { m, overlap, score: overlap * 2 + m.relevance / 100 + recency * 0.5 + base };
    })
    .filter((s) => s.m.sensitivity === 'normal' || s.overlap > 0)
    .sort((a, b) => b.score - a.score || a.m.id.localeCompare(b.m.id));
  return scored.slice(0, limit).map((s) => s.m);
}
