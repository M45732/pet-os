import { TRAITS, type Trait, type TraitValues } from '@pet-agent/protocol';
import { fnv1a, mulberry32 } from '../life/prng';

/**
 * Personality engine (plan 8, docs/PERSONALITY_ENGINE.md). Stable traits,
 * separate from mood. Changes are slow, bounded per week, recorded with cause.
 */

/** At most this many points per trait within any rolling 7 days. */
export const MAX_WEEKLY_CHANGE = 6;
export const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
/** Traits never leave this band around the baseline (no runaway drift). */
export const MAX_DRIFT_FROM_BASELINE = 25;

/** Seeded start values: 35–65 per trait, deterministic for a pet seed. */
export function initialTraits(seed: string): TraitValues {
  const rnd = mulberry32(fnv1a(`personality:${seed}`));
  const out = {} as TraitValues;
  for (const t of TRAITS) out[t] = 35 + Math.floor(rnd() * 31);
  return out;
}

export interface TraitChange {
  trait: Trait;
  delta: number;
  createdAt: Date;
}

export interface ProposedChange {
  trait: Trait;
  delta: number;
}

export interface AppliedChange {
  trait: Trait;
  delta: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/**
 * Applies proposed deltas within the weekly budget and the drift band around
 * the baseline. `ignoreWeeklyLimit` is for the user's own adjustments and
 * resets; the band always applies.
 */
export function applyTraitChanges(
  traits: TraitValues,
  baseline: TraitValues,
  history: readonly TraitChange[],
  proposed: readonly ProposedChange[],
  now: Date,
  options: { ignoreWeeklyLimit?: boolean } = {},
): { traits: TraitValues; applied: AppliedChange[] } {
  const next = { ...traits };
  const applied: AppliedChange[] = [];
  const since = now.getTime() - WEEK_MS;
  for (const { trait, delta } of proposed) {
    if (!Number.isInteger(delta) || delta === 0) continue;
    let allowed = delta;
    if (!options.ignoreWeeklyLimit) {
      const used =
        history
          .filter((h) => h.trait === trait && h.createdAt.getTime() > since)
          .reduce((sum, h) => sum + Math.abs(h.delta), 0) +
        applied.filter((a) => a.trait === trait).reduce((s, a) => s + Math.abs(a.delta), 0);
      const left = Math.max(0, MAX_WEEKLY_CHANGE - used);
      allowed = clamp(delta, -left, left);
    }
    const lo = Math.max(0, baseline[trait] - MAX_DRIFT_FROM_BASELINE);
    const hi = Math.min(100, baseline[trait] + MAX_DRIFT_FROM_BASELINE);
    const target = clamp(next[trait] + allowed, lo, hi);
    const real = target - next[trait];
    if (real === 0) continue;
    next[trait] = target;
    applied.push({ trait, delta: real });
  }
  return { traits: next, applied };
}

/** Changes that bring the given traits back to the baseline. */
export function resetChanges(
  traits: TraitValues,
  baseline: TraitValues,
  only?: readonly Trait[],
): ProposedChange[] {
  return (only ?? TRAITS)
    .map((trait) => ({ trait, delta: baseline[trait] - traits[trait] }))
    .filter((c) => c.delta !== 0);
}

const WORDS: Record<Trait, { de: [string, string]; en: [string, string] }> = {
  curiosity: { de: ['zurückhaltend', 'neugierig'], en: ['reserved', 'curious'] },
  playfulness: { de: ['ernst', 'verspielt'], en: ['serious', 'playful'] },
  calmness: { de: ['aufgeweckt', 'ruhig'], en: ['lively', 'calm'] },
  independence: { de: ['anhänglich', 'selbstständig'], en: ['attached', 'independent'] },
  courage: { de: ['vorsichtig', 'mutig'], en: ['cautious', 'brave'] },
  sociability: { de: ['schüchtern', 'gesellig'], en: ['shy', 'sociable'] },
  caringness: { de: ['sachlich', 'fürsorglich'], en: ['matter-of-fact', 'caring'] },
  humour: { de: ['trocken', 'humorvoll'], en: ['dry', 'funny'] },
  creativity: { de: ['bodenständig', 'kreativ'], en: ['down-to-earth', 'creative'] },
  conscientiousness: { de: ['locker', 'gewissenhaft'], en: ['easy-going', 'conscientious'] },
};

/** Compact prompt fragment: only clearly pronounced traits (plan 8: "kompakt"). */
export function personalitySummary(traits: TraitValues, locale: 'de' | 'en'): string {
  const parts: string[] = [];
  for (const t of TRAITS) {
    const v = traits[t];
    if (v >= 60) parts.push(WORDS[t][locale][1] + (v >= 80 ? '!' : ''));
    else if (v <= 40) parts.push(WORDS[t][locale][0] + (v <= 20 ? '!' : ''));
  }
  if (parts.length === 0) return locale === 'de' ? 'ausgeglichen' : 'balanced';
  return parts.join(', ');
}
