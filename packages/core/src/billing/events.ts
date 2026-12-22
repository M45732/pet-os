import {
  RevenueCatEnvelopeSchema,
  RevenueCatEventSchema,
  StripeEventEnvelopeSchema,
  StripeSubscriptionEventSchema,
  type EntitlementStatus,
  type PaidPlanId,
} from '@pet-agent/protocol';

/**
 * Maps payment provider webhooks to entitlement changes (ADR 0023). Pure: the
 * caller has verified the signature and passes the parsed JSON. Events we do not
 * handle map to null (ignored, acknowledged), never to a grant; handled events are
 * validated with the Zod schemas in @pet-agent/protocol.
 */

export interface EntitlementChange {
  eventId: string;
  /** Our user id: Stripe subscription metadata `user_id` / RevenueCat `app_user_id`. */
  userId: string;
  /** Provider id of the subscription, unique per source. */
  externalId: string;
  plan: PaidPlanId;
  status: EntitlementStatus;
  currentPeriodEnd: string | null;
  /** When the provider produced the event; older events never overwrite newer state. */
  eventAt: string;
  /** Stripe customer id, to open the customer portal later. */
  customerId?: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const nonEmpty = (v: string | null | undefined): string | null => (v ? v : null);

/** A verified webhook whose payload does not match the provider schema (answer 400). */
export class WebhookPayloadError extends Error {
  constructor(
    provider: 'stripe' | 'revenuecat',
    readonly issues: string,
  ) {
    super(`${provider} webhook payload invalid: ${issues}`);
    this.name = 'WebhookPayloadError';
  }
}

function parse<T>(
  provider: 'stripe' | 'revenuecat',
  schema: {
    safeParse(
      v: unknown,
    ):
      { success: true; data: T } | { success: false; error: { issues: { path: PropertyKey[] }[] } };
  },
  value: unknown,
): T {
  const r = schema.safeParse(value);
  if (!r.success) {
    // Paths only: never log payload values (they can carry personal data).
    throw new WebhookPayloadError(provider, r.error.issues.map((i) => i.path.join('.')).join(', '));
  }
  return r.data;
}

// ------------------------------------------------------------------ Stripe

const STRIPE_SUBSCRIPTION_EVENTS = new Set([
  'customer.subscription.created',
  'customer.subscription.updated',
  'customer.subscription.deleted',
  'customer.subscription.paused',
  'customer.subscription.resumed',
]);

export function stripeStatus(status: string, deleted: boolean): EntitlementStatus {
  if (deleted) return 'expired';
  switch (status) {
    case 'active':
    case 'trialing':
      return 'active';
    case 'past_due':
      return 'grace';
    default:
      // canceled (Stripe sets it when the subscription has ended; a cancellation at
      // period end stays `active`), incomplete, incomplete_expired, unpaid, paused.
      return 'expired';
  }
}

/**
 * `prices` maps Stripe price ids to plans (STRIPE_PRICE_COMPANION, STRIPE_PRICE_AGENT_PRO).
 * Events we do not handle map to null; a handled event with an invalid shape throws
 * WebhookPayloadError.
 */
export function stripeEntitlementChange(
  event: unknown,
  prices: Readonly<Record<string, PaidPlanId>>,
): EntitlementChange | null {
  const envelope = parse('stripe', StripeEventEnvelopeSchema, event);
  if (!STRIPE_SUBSCRIPTION_EVENTS.has(envelope.type)) return null;
  const e = parse('stripe', StripeSubscriptionEventSchema, event);
  const sub = e.data.object;
  const userId = nonEmpty(sub.metadata?.user_id);
  if (!userId || !UUID.test(userId)) return null;
  let plan: PaidPlanId | null = null;
  let periodEnd: number | null = sub.current_period_end ?? null;
  for (const item of sub.items?.data ?? []) {
    const priceId = item.price?.id;
    if (priceId && prices[priceId]) {
      plan = prices[priceId];
      // Newer API versions carry the period on the item.
      periodEnd = item.current_period_end ?? periodEnd;
      break;
    }
  }
  if (!plan) return null;
  const customer = typeof sub.customer === 'string' ? sub.customer : (sub.customer?.id ?? null);
  return {
    eventId: e.id,
    userId,
    externalId: sub.id,
    plan,
    status: stripeStatus(sub.status, e.type === 'customer.subscription.deleted'),
    currentPeriodEnd: periodEnd !== null ? new Date(periodEnd * 1000).toISOString() : null,
    eventAt: new Date(e.created * 1000).toISOString(),
    ...(customer ? { customerId: customer } : {}),
  };
}

// ------------------------------------------------------------------ RevenueCat

const RC_ACTIVE = new Set([
  'INITIAL_PURCHASE',
  'RENEWAL',
  'UNCANCELLATION',
  'PRODUCT_CHANGE',
  'SUBSCRIPTION_EXTENDED',
  'TEMPORARY_ENTITLEMENT_GRANT',
  'REFUND_REVERSED',
]);
const RC_HANDLED = new Set([
  ...RC_ACTIVE,
  'CANCELLATION',
  'SUBSCRIPTION_PAUSED',
  'BILLING_ISSUE',
  'EXPIRATION',
]);

/** `entitlements` maps RevenueCat entitlement ids to plans. Same contract as Stripe. */
export function revenueCatEntitlementChange(
  body: unknown,
  entitlements: Readonly<Record<string, PaidPlanId>>,
): EntitlementChange | null {
  const type = parse('revenuecat', RevenueCatEnvelopeSchema, body).event.type;
  if (!RC_HANDLED.has(type)) return null;
  const e = parse('revenuecat', RevenueCatEventSchema, body).event;
  const userId = e.app_user_id;
  // Anonymous RevenueCat ids are not our accounts.
  if (!UUID.test(userId)) return null;
  let plan: PaidPlanId | null = null;
  for (const x of e.entitlement_ids ?? []) {
    const p = entitlements[x];
    if (p && (plan === null || p === 'agent_pro')) plan = p;
  }
  if (!plan) return null;
  let expiration = e.expiration_at_ms ?? null;
  // During a store billing grace period access lasts until the grace deadline, which
  // can be later than the (already elapsed) paid period.
  if (type === 'BILLING_ISSUE') {
    const grace = e.grace_period_expiration_at_ms ?? null;
    if (grace !== null && (expiration === null || grace > expiration)) expiration = grace;
  }
  // The cancellation RevenueCat sends after a failed renewal must not cut the grace
  // period short: BILLING_ISSUE already set it, EXPIRATION ends access.
  if (type === 'CANCELLATION' && e.cancel_reason === 'BILLING_ERROR') return null;
  let status: EntitlementStatus;
  if (RC_ACTIVE.has(type)) status = 'active';
  // A pause (Google Play) or cancellation keeps access until the paid period ends;
  // RevenueCat sends EXPIRATION when access really ends.
  else if (type === 'CANCELLATION' || type === 'SUBSCRIPTION_PAUSED') status = 'canceled';
  else if (type === 'BILLING_ISSUE') status = 'grace';
  else status = 'expired';
  // One row per store subscription: the original transaction survives renewals.
  const externalId =
    nonEmpty(e.original_transaction_id) ?? nonEmpty(e.transaction_id) ?? `${userId}:${plan}`;
  return {
    eventId: e.id,
    userId,
    externalId,
    plan,
    status,
    currentPeriodEnd: expiration !== null ? new Date(expiration).toISOString() : null,
    eventAt: new Date(e.event_timestamp_ms).toISOString(),
  };
}
