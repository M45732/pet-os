import type {
  EntitlementSource,
  EntitlementStatus,
  PaidPlanId,
  PlanFeature,
  PlanId,
  PlanLimits,
} from '@pet-agent/protocol';

/**
 * Plans (plan 27, ADR 0023). Prices are not in code: they live in Stripe and the
 * stores. Caps are first guesses to check against docs/COST_MODEL.md before launch.
 */
export const PLANS: Readonly<Record<PlanId, PlanLimits>> = {
  free: { dailyAiMicroUsd: 20_000, monthlyAiMicroUsd: 300_000, features: [] },
  companion: {
    dailyAiMicroUsd: 100_000,
    monthlyAiMicroUsd: 2_000_000,
    features: ['proactive'],
  },
  agent_pro: {
    dailyAiMicroUsd: 300_000,
    monthlyAiMicroUsd: 6_000_000,
    features: ['proactive', 'byok', 'schedules'],
  },
};

const RANK: Readonly<Record<PlanId, number>> = { free: 0, companion: 1, agent_pro: 2 };

/** One stored entitlement (snake_case as in `entitlements`). */
export interface EntitlementRow {
  source: EntitlementSource;
  plan: PaidPlanId;
  status: EntitlementStatus;
  current_period_end: string | null;
  updated_at: string;
}

/** Whether an entitlement grants its plan now. Canceled keeps the plan until the period ends. */
export function entitlementActive(row: EntitlementRow, now: Date): boolean {
  if (row.status === 'expired') return false;
  if (row.current_period_end === null) return row.status !== 'canceled';
  return Date.parse(row.current_period_end) > now.getTime();
}

/** Highest plan any active entitlement grants; web and mobile purchases count the same. */
export function effectivePlan(rows: readonly EntitlementRow[], now: Date): PlanId {
  let best: PlanId = 'free';
  for (const r of rows) {
    if (entitlementActive(r, now) && RANK[r.plan] > RANK[best]) best = r.plan;
  }
  return best;
}

export interface BillingState {
  /** Owner switch: false while billing is not live (everything allowed, user limits only). */
  enforce: boolean;
  entitlements: EntitlementRow[];
}

export interface PlanDecision {
  plan: PlanId;
  enforced: boolean;
  limits: PlanLimits;
}

export function planDecision(state: BillingState | null, now: Date): PlanDecision {
  const plan = state ? effectivePlan(state.entitlements, now) : 'free';
  return { plan, enforced: state?.enforce ?? false, limits: PLANS[plan] };
}

/** May the user use a feature? Always while billing is not enforced. */
export function planAllows(decision: PlanDecision, feature: PlanFeature): boolean {
  return !decision.enforced || decision.limits.features.includes(feature);
}

/** The user's own AI limits, capped by the plan when billing is enforced. */
export function cappedAiLimits(
  user: { dailyLimitMicroUsd: number; monthlyLimitMicroUsd: number },
  decision: PlanDecision,
): { dailyLimitMicroUsd: number; monthlyLimitMicroUsd: number } {
  if (!decision.enforced) return { ...user };
  return {
    dailyLimitMicroUsd: Math.min(user.dailyLimitMicroUsd, decision.limits.dailyAiMicroUsd),
    monthlyLimitMicroUsd: Math.min(user.monthlyLimitMicroUsd, decision.limits.monthlyAiMicroUsd),
  };
}

/** The worker's view of AI settings that a plan can restrict. */
export interface PlanControlledSettings {
  provider_mode: 'managed' | 'byok' | 'runner' | 'desktop';
  daily_limit_micro_usd: number;
  monthly_limit_micro_usd: number;
}

/**
 * Applies the plan to a task's settings: caps the managed AI budget and, without
 * the `byok` feature, runs on the managed path instead of the user's own key.
 * Returns the features the task may use. Unchanged while billing is not enforced.
 */
export function applyPlanToSettings<S extends PlanControlledSettings>(
  settings: S,
  state: BillingState | null,
  now: Date,
): { settings: S; plan: PlanDecision; allows: Record<PlanFeature, boolean> } {
  const plan = planDecision(state, now);
  const caps = cappedAiLimits(
    {
      dailyLimitMicroUsd: settings.daily_limit_micro_usd,
      monthlyLimitMicroUsd: settings.monthly_limit_micro_usd,
    },
    plan,
  );
  const allows = {
    proactive: planAllows(plan, 'proactive'),
    byok: planAllows(plan, 'byok'),
    schedules: planAllows(plan, 'schedules'),
  };
  return {
    plan,
    allows,
    settings: {
      ...settings,
      provider_mode:
        settings.provider_mode === 'byok' && !allows.byok ? 'managed' : settings.provider_mode,
      daily_limit_micro_usd: caps.dailyLimitMicroUsd,
      monthly_limit_micro_usd: caps.monthlyLimitMicroUsd,
    },
  };
}
