import type { EntitlementStatus, PaidPlanId } from '@pet-agent/protocol';

/**
 * Maps payment provider webhooks to entitlement changes (ADR 0023). Pure: the
 * caller has verified the signature and passes the parsed JSON. Unknown shapes
 * map to null (ignored, acknowledged), never to a grant.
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
const obj = (v: unknown): Record<string, unknown> | null =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
const str = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 ? v : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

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

/** `prices` maps Stripe price ids to plans (STRIPE_PRICE_COMPANION, STRIPE_PRICE_AGENT_PRO). */
export function stripeEntitlementChange(
  event: unknown,
  prices: Readonly<Record<string, PaidPlanId>>,
): EntitlementChange | null {
  const e = obj(event);
  const type = str(e?.type);
  const id = str(e?.id);
  const created = num(e?.created);
  if (!e || !type || !id || created === null || !STRIPE_SUBSCRIPTION_EVENTS.has(type)) return null;
  const sub = obj(obj(e.data)?.object);
  if (!sub || sub.object !== 'subscription') return null;
  const userId = str(obj(sub.metadata)?.user_id);
  const subId = str(sub.id);
  if (!userId || !UUID.test(userId) || !subId) return null;
  const items = (obj(sub.items)?.data as unknown[] | undefined) ?? [];
  let plan: PaidPlanId | null = null;
  let periodEnd: number | null = num(sub.current_period_end);
  for (const raw of items) {
    const item = obj(raw);
    const priceId = str(obj(item?.price)?.id);
    if (priceId && prices[priceId]) {
      plan = prices[priceId];
      // Newer API versions carry the period on the item.
      periodEnd = num(item?.current_period_end) ?? periodEnd;
      break;
    }
  }
  if (!plan) return null;
  const customer = str(sub.customer) ?? str(obj(sub.customer)?.id);
  return {
    eventId: id,
    userId,
    externalId: subId,
    plan,
    status: stripeStatus(str(sub.status) ?? '', type === 'customer.subscription.deleted'),
    currentPeriodEnd: periodEnd !== null ? new Date(periodEnd * 1000).toISOString() : null,
    eventAt: new Date(created * 1000).toISOString(),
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

/** `entitlements` maps RevenueCat entitlement ids to plans. */
export function revenueCatEntitlementChange(
  body: unknown,
  entitlements: Readonly<Record<string, PaidPlanId>>,
): EntitlementChange | null {
  const e = obj(obj(body)?.event);
  const type = str(e?.type);
  const id = str(e?.id);
  const at = num(e?.event_timestamp_ms);
  const userId = str(e?.app_user_id);
  if (!e || !type || !id || at === null || !userId || !UUID.test(userId)) return null;
  const ids = Array.isArray(e.entitlement_ids) ? (e.entitlement_ids as unknown[]) : [];
  let plan: PaidPlanId | null = null;
  for (const x of ids) {
    const p = typeof x === 'string' ? entitlements[x] : undefined;
    if (p && (plan === null || p === 'agent_pro')) plan = p;
  }
  if (!plan) return null;
  let expiration = num(e.expiration_at_ms);
  // During a store billing grace period access lasts until the grace deadline, which
  // can be later than the (already elapsed) paid period.
  if (type === 'BILLING_ISSUE') {
    const grace = num(e.grace_period_expiration_at_ms);
    if (grace !== null && (expiration === null || grace > expiration)) expiration = grace;
  }
  // The cancellation RevenueCat sends after a failed renewal must not cut the grace
  // period short: BILLING_ISSUE already set it, EXPIRATION ends access.
  if (type === 'CANCELLATION' && str(e.cancel_reason) === 'BILLING_ERROR') return null;
  let status: EntitlementStatus;
  if (RC_ACTIVE.has(type)) status = 'active';
  // A pause (Google Play) or cancellation keeps access until the paid period ends;
  // RevenueCat sends EXPIRATION when access really ends.
  else if (type === 'CANCELLATION' || type === 'SUBSCRIPTION_PAUSED') status = 'canceled';
  else if (type === 'BILLING_ISSUE') status = 'grace';
  else if (type === 'EXPIRATION') status = 'expired';
  else return null;
  // One row per store subscription: the original transaction survives renewals.
  const externalId = str(e.original_transaction_id) ?? str(e.transaction_id) ?? `${userId}:${plan}`;
  return {
    eventId: id,
    userId,
    externalId,
    plan,
    status,
    currentPeriodEnd: expiration !== null ? new Date(expiration).toISOString() : null,
    eventAt: new Date(at).toISOString(),
  };
}
