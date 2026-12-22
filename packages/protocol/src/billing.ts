import { z } from 'zod';
import { IsoDateTimeSchema } from './common';

/**
 * Plans, entitlements and billing (phase 9, ADR 0023). Billing stays off until
 * the owner turns it on (`billing_config.enforce`); until then every account has
 * all features and only the user's own AI limits apply.
 */

export const PLAN_IDS = ['free', 'companion', 'agent_pro'] as const;
export const PlanIdSchema = z.enum(PLAN_IDS);
export type PlanId = z.infer<typeof PlanIdSchema>;
/** Paid plans: what an entitlement can grant. */
export const PaidPlanIdSchema = z.enum(['companion', 'agent_pro']);
export type PaidPlanId = z.infer<typeof PaidPlanIdSchema>;

export const PLAN_FEATURES = ['proactive', 'byok', 'schedules'] as const;
export const PlanFeatureSchema = z.enum(PLAN_FEATURES);
export type PlanFeature = z.infer<typeof PlanFeatureSchema>;

export const PlanLimitsSchema = z.object({
  /** Managed AI cap per day and month (micro-USD); the user's own lower limits still apply. */
  dailyAiMicroUsd: z.int().min(0),
  monthlyAiMicroUsd: z.int().min(0),
  features: z.array(PlanFeatureSchema),
});
export type PlanLimits = z.infer<typeof PlanLimitsSchema>;

export const ENTITLEMENT_SOURCES = ['stripe', 'revenuecat', 'grant'] as const;
export const EntitlementSourceSchema = z.enum(ENTITLEMENT_SOURCES);
export type EntitlementSource = z.infer<typeof EntitlementSourceSchema>;

export const ENTITLEMENT_STATUSES = ['active', 'grace', 'canceled', 'expired'] as const;
export const EntitlementStatusSchema = z.enum(ENTITLEMENT_STATUSES);
export type EntitlementStatus = z.infer<typeof EntitlementStatusSchema>;

export const EntitlementViewSchema = z.object({
  source: EntitlementSourceSchema,
  plan: PaidPlanIdSchema,
  status: EntitlementStatusSchema,
  /** End of the paid period; null = no end (grant). */
  currentPeriodEnd: IsoDateTimeSchema.nullable(),
  updatedAt: IsoDateTimeSchema,
});
export type EntitlementView = z.infer<typeof EntitlementViewSchema>;

export const BillingOverviewSchema = z.object({
  plan: PlanIdSchema,
  /** false while billing is off: every feature is available, plan caps are not applied. */
  enforced: z.boolean(),
  limits: PlanLimitsSchema,
  entitlements: z.array(EntitlementViewSchema),
  plans: z.array(z.object({ id: PlanIdSchema, limits: PlanLimitsSchema })),
  /** Web checkout and the customer portal (Stripe) are configured on this deployment. */
  webCheckout: z.boolean(),
  hasCustomer: z.boolean(),
  /** An active web (Stripe) subscription exists: plan changes go through the portal. */
  webSubscription: z.boolean(),
});
export type BillingOverview = z.infer<typeof BillingOverviewSchema>;

/** POST /api/v1/billing/checkout */
export const CheckoutCommandSchema = z.object({ plan: PaidPlanIdSchema }).strict();
export type CheckoutCommand = z.infer<typeof CheckoutCommandSchema>;
export const RedirectResponseSchema = z.object({ url: z.url() });
export type RedirectResponse = z.infer<typeof RedirectResponseSchema>;

export const BillingRefusalSchema = z.enum([
  'plan_required',
  'billing_not_configured',
  'no_customer',
  'already_subscribed',
]);
export type BillingRefusal = z.infer<typeof BillingRefusalSchema>;

/** GET /api/health */
export const HealthResponseSchema = z.object({
  status: z.enum(['ok', 'degraded']),
  checks: z.record(z.string(), z.enum(['ok', 'fail', 'skipped'])),
  version: z.string(),
  time: IsoDateTimeSchema,
});
export type HealthResponse = z.infer<typeof HealthResponseSchema>;

// ------------------------------------------------------------------ provider webhooks
// Only the fields the entitlement mapping reads are checked; the providers add
// fields over time, so objects stay open (`loose`).

/** Unix seconds / milliseconds up to the year 9999. */
const UnixSecondsSchema = z.int().min(0).max(253_402_300_799);
const UnixMillisSchema = z.int().min(0).max(253_402_300_799_999);

/** Every Stripe event: enough to decide whether it is one we handle. */
export const StripeEventEnvelopeSchema = z.looseObject({
  id: z.string().min(1),
  type: z.string().min(1),
  created: UnixSecondsSchema,
});

/** customer.subscription.* events (Stripe API, any recent version). */
export const StripeSubscriptionEventSchema = StripeEventEnvelopeSchema.extend({
  data: z.looseObject({
    object: z.looseObject({
      object: z.literal('subscription'),
      id: z.string().min(1),
      status: z.string(),
      customer: z.union([z.string(), z.looseObject({ id: z.string().min(1) })]).nullish(),
      metadata: z.record(z.string(), z.string()).nullish(),
      current_period_end: UnixSecondsSchema.nullish(),
      items: z
        .looseObject({
          data: z.array(
            z.looseObject({
              price: z.looseObject({ id: z.string().min(1) }).nullish(),
              current_period_end: UnixSecondsSchema.nullish(),
            }),
          ),
        })
        .nullish(),
    }),
  }),
});
export type StripeSubscriptionEvent = z.infer<typeof StripeSubscriptionEventSchema>;

/** RevenueCat webhook body: `{ api_version, event: {…} }`. */
export const RevenueCatEnvelopeSchema = z.looseObject({
  event: z.looseObject({ type: z.string().min(1) }),
});

export const RevenueCatEventSchema = z.looseObject({
  event: z.looseObject({
    id: z.string().min(1),
    type: z.string().min(1),
    event_timestamp_ms: UnixMillisSchema,
    app_user_id: z.string().min(1),
    entitlement_ids: z.array(z.string()).nullish(),
    expiration_at_ms: UnixMillisSchema.nullish(),
    grace_period_expiration_at_ms: UnixMillisSchema.nullish(),
    original_transaction_id: z.string().nullish(),
    transaction_id: z.string().nullish(),
    cancel_reason: z.string().nullish(),
  }),
});
export type RevenueCatEvent = z.infer<typeof RevenueCatEventSchema>;
