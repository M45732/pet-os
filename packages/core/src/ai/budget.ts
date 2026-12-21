import type { AuthType } from '@pet-agent/protocol';

/**
 * Cost control (plan 26). Amounts are integer micro-USD (1 USD = 1_000_000),
 * so sums never drift. Managed runs count against the user's hard limits;
 * BYOK and local runs are paid by the user and are only recorded.
 */

export interface ModelPricing {
  /** USD per million input tokens. */
  inputPerMTok: number;
  outputPerMTok: number;
}

export function costMicroUsd(
  pricing: ModelPricing | null,
  inputTokens: number,
  outputTokens: number,
): number {
  if (!pricing) return 0;
  // USD per MTok equals micro-USD per token.
  return Math.ceil(inputTokens * pricing.inputPerMTok + outputTokens * pricing.outputPerMTok);
}

export interface BudgetState {
  spentTodayMicroUsd: number;
  spentMonthMicroUsd: number;
  dailyLimitMicroUsd: number;
  monthlyLimitMicroUsd: number;
}

export type BudgetDecision =
  { ok: true; maxCostMicroUsd: number } | { ok: false; reason: 'daily_limit' | 'monthly_limit' };

/**
 * May a run with this worst-case cost start? The run gets the remaining
 * budget as its own hard cap, so one run can never overshoot the limit.
 */
export function checkBudget(
  state: BudgetState,
  authType: AuthType,
  worstCaseMicroUsd: number,
): BudgetDecision {
  if (authType !== 'managed_api') return { ok: true, maxCostMicroUsd: Number.MAX_SAFE_INTEGER };
  const dayLeft = state.dailyLimitMicroUsd - state.spentTodayMicroUsd;
  const monthLeft = state.monthlyLimitMicroUsd - state.spentMonthMicroUsd;
  if (monthLeft < worstCaseMicroUsd) return { ok: false, reason: 'monthly_limit' };
  if (dayLeft < worstCaseMicroUsd) return { ok: false, reason: 'daily_limit' };
  return { ok: true, maxCostMicroUsd: Math.min(dayLeft, monthLeft) };
}

/** Upper bound for a run: prompt tokens are known, output is capped by maxTokens. */
export function worstCaseCost(
  pricing: ModelPricing | null,
  promptTokens: number,
  maxOutputTokens: number,
): number {
  return costMicroUsd(pricing, promptTokens, maxOutputTokens);
}

/**
 * Upper bound for the prompt tokens of a request, for budget admission. Byte-level
 * tokenizers never produce more tokens than UTF-8 bytes; each message adds format
 * overhead (role markers, separators), bounded generously here.
 */
export function maxPromptTokens(messages: readonly { content: string }[]): number {
  let total = 16;
  for (const m of messages) total += utf8Length(m.content) + 16;
  return total;
}

function utf8Length(text: string): number {
  let bytes = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0)!;
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
  }
  return bytes;
}

/** Cheap, provider-independent token estimate (about 4 characters per token). */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4) + 4;
}
