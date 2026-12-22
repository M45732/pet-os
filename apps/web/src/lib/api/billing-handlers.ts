import {
  PLANS,
  entitlementActive,
  planDecision,
  revenueCatEntitlementChange,
  stripeEntitlementChange,
  WebhookPayloadError,
  type EntitlementChange,
} from '@pet-agent/core';
import {
  CheckoutCommandSchema,
  PLAN_IDS,
  type BillingOverview,
  type HealthResponse,
} from '@pet-agent/protocol';
import { z } from 'zod';
import { sameSecret, verifyStripeSignature } from '../billing/stripe';
import type { BillingAdminDb, BillingConfig } from './billing-types';

type AdminState = Awaited<ReturnType<BillingAdminDb['state']>>;

/** Reads billing state; undefined when the read failed (logged). */
async function readState(admin: BillingAdminDb, userId: string): Promise<AdminState | undefined> {
  try {
    return await admin.state(userId);
  } catch (e) {
    console.error('billing state read failed', e instanceof Error ? e.message : e);
    return undefined;
  }
}

/** A Stripe subscription that still grants access (also cancelled-until-period-end). */
function hasWebSubscription(state: AdminState, now: Date): boolean {
  return (state?.entitlements ?? []).some(
    (e) => e.source === 'stripe' && entitlementActive(e, now),
  );
}
import { authenticate, type HandlerDeps } from './handlers';
import { apiError, json, readJson, validationError } from './http';

/** Phase 9: plans, checkout, customer portal, payment webhooks, health (ADR 0023). */
export interface BillingHandlerDeps extends HandlerDeps {
  billingAdmin(): BillingAdminDb | null;
  billing: BillingConfig;
}

const MAX_WEBHOOK_BYTES = 256 * 1024;

const CurrentSubscriptionSchema = z.looseObject({
  status: z.string(),
  metadata: z.record(z.string(), z.string()).nullish(),
});

/** GET /api/v1/billing — the user's plan, limits and what can be bought here. */
export async function getBilling(deps: BillingHandlerDeps, request: Request): Promise<Response> {
  const { auth, response } = await authenticate(deps, request);
  if (!auth) return response;
  const admin = deps.billingAdmin();
  const state = admin ? await readState(admin, auth.user.id) : null;
  if (state === undefined) return apiError('internal', 'billing state unavailable');
  const decision = planDecision(state, deps.clock.now());
  const body: BillingOverview = {
    plan: decision.plan,
    enforced: decision.enforced,
    limits: decision.limits,
    entitlements: (state?.entitlements ?? []).map((e) => ({
      source: e.source,
      plan: e.plan,
      status: e.status,
      currentPeriodEnd: e.current_period_end ? new Date(e.current_period_end).toISOString() : null,
      updatedAt: new Date(e.updated_at).toISOString(),
    })),
    plans: PLAN_IDS.map((id) => ({ id, limits: PLANS[id] })),
    webCheckout: deps.billing.stripe !== null && Boolean(deps.billing.appUrl),
    hasCustomer: Boolean(state?.stripeCustomerId),
    webSubscription: hasWebSubscription(state, deps.clock.now()),
  };
  return json(body);
}

/** POST /api/v1/billing/checkout — Stripe Checkout URL for a paid plan (web only). */
export async function createCheckout(
  deps: BillingHandlerDeps,
  request: Request,
): Promise<Response> {
  const { auth, response } = await authenticate(deps, request);
  if (!auth) return response;
  if (!deps.allow(`checkout:${auth.user.id}`)) return apiError('rate_limited', 'too many requests');
  const parsed = CheckoutCommandSchema.safeParse(await readJson(request));
  if (!parsed.success) return validationError(parsed.error);
  const stripe = deps.billing.stripe;
  const admin = deps.billingAdmin();
  if (!stripe || !deps.billing.appUrl || !admin) {
    return apiError('unavailable', 'billing_not_configured');
  }
  const priceId = Object.entries(stripe.prices).find(([, plan]) => plan === parsed.data.plan)?.[0];
  if (!priceId) return apiError('unavailable', 'billing_not_configured');
  const state = await readState(admin, auth.user.id);
  if (state === undefined) return apiError('internal', 'billing state unavailable');
  // A second Checkout would start a second, independently billed subscription:
  // existing subscribers change or cancel their plan in the customer portal.
  if (hasWebSubscription(state, deps.clock.now())) {
    return apiError('conflict', 'already_subscribed');
  }
  try {
    // The customer exists (and is linked) before Checkout opens, so account
    // deletion can expire a Checkout that is still open in another tab.
    let customerId = state?.stripeCustomerId ?? null;
    if (!customerId) {
      customerId = await admin.setCustomer(
        auth.user.id,
        await stripe.api.createCustomer(auth.user.id),
      );
    }
    const url = await stripe.api.createCheckoutSession({
      priceId,
      userId: auth.user.id,
      customerId,
      deployment: new URL(deps.billing.appUrl).origin,
      successUrl: `${deps.billing.appUrl}/billing?checkout=done`,
      cancelUrl: `${deps.billing.appUrl}/billing?checkout=cancelled`,
    });
    return json({ url });
  } catch (e) {
    console.error('checkout failed', e instanceof Error ? e.message : e);
    return apiError('internal', 'checkout failed');
  }
}

/** POST /api/v1/billing/portal — Stripe customer portal (cancel, change card, invoices). */
export async function createPortal(deps: BillingHandlerDeps, request: Request): Promise<Response> {
  const { auth, response } = await authenticate(deps, request);
  if (!auth) return response;
  const stripe = deps.billing.stripe;
  const admin = deps.billingAdmin();
  if (!stripe || !deps.billing.appUrl || !admin) {
    return apiError('unavailable', 'billing_not_configured');
  }
  const state = await readState(admin, auth.user.id);
  if (state === undefined) return apiError('internal', 'billing state unavailable');
  if (!state?.stripeCustomerId) return apiError('conflict', 'no_customer');
  try {
    const url = await stripe.api.createPortalSession(
      state.stripeCustomerId,
      `${deps.billing.appUrl}/billing`,
    );
    return json({ url });
  } catch (e) {
    console.error('portal failed', e instanceof Error ? e.message : e);
    return apiError('internal', 'portal failed');
  }
}

async function applyChange(
  deps: BillingHandlerDeps,
  source: 'stripe' | 'revenuecat',
  map: () => EntitlementChange | null,
  onUnknownUser?: () => Promise<void>,
): Promise<Response> {
  let change: EntitlementChange | null;
  try {
    change = map();
  } catch (e) {
    if (!(e instanceof WebhookPayloadError)) throw e;
    console.error(e.message);
    return apiError('bad_request', 'invalid payload');
  }
  // Events we do not handle are acknowledged, so the provider stops retrying.
  if (!change) return json({ received: true, applied: false });
  const admin = deps.billingAdmin();
  if (!admin) return apiError('unavailable', 'backend not configured');
  const outcome = await admin.apply(source, change);
  if (outcome === 'error') return apiError('internal', 'could not apply');
  if (outcome === 'conflict') {
    // Never retried successfully: log and acknowledge.
    console.error(`${source} webhook: subscription bound to another account`);
  }
  if (outcome === 'unknown_user' && onUnknownUser) {
    try {
      await onUnknownUser();
    } catch (e) {
      // Stripe retries the webhook, and with it the cancellation.
      console.error(`${source} webhook: cancel failed`, e instanceof Error ? e.message : e);
      return apiError('internal', 'cancel failed');
    }
  }
  return json({ received: true, applied: outcome === 'applied', outcome });
}

/** POST /api/v1/billing/stripe/webhook — signed by Stripe; no session. */
export async function stripeWebhook(deps: BillingHandlerDeps, request: Request): Promise<Response> {
  const stripe = deps.billing.stripe;
  if (!stripe) return apiError('unavailable', 'billing_not_configured');
  const raw = await request.text();
  if (raw.length > MAX_WEBHOOK_BYTES) return apiError('bad_request', 'payload too large');
  const now = Math.floor(deps.clock.now().getTime() / 1000);
  if (
    !verifyStripeSignature(raw, request.headers.get('stripe-signature'), stripe.webhookSecret, now)
  ) {
    return apiError('bad_request', 'invalid signature');
  }
  let event: unknown;
  try {
    event = JSON.parse(raw);
  } catch {
    return apiError('bad_request', 'invalid JSON body');
  }
  // Stripe neither orders events nor timestamps them finer than a second, so the
  // event only says *which* subscription changed: its state is read from Stripe
  // now, and stamped with the time of that read (newer reads win in SQL).
  let notice: EntitlementChange | null;
  try {
    notice = stripeEntitlementChange(event, stripe.prices);
  } catch (e) {
    if (!(e instanceof WebhookPayloadError)) throw e;
    console.error(e.message);
    return apiError('bad_request', 'invalid payload');
  }
  if (!notice) return json({ received: true, applied: false });
  const admin = deps.billingAdmin();
  if (!admin) return apiError('unavailable', 'backend not configured');
  // Order by when the read *started*, on the database clock (one clock for every
  // instance): every change in Stripe sends a webhook whose read starts after the
  // change, so the latest-starting read always sees the final state, and an
  // earlier read that finishes late is rejected as stale.
  let readAt: string;
  let current: unknown;
  try {
    readAt = await admin.clock();
    current = await stripe.api.getSubscription(notice.externalId);
  } catch (e) {
    // Stripe retries the webhook.
    console.error('stripe subscription read failed', e instanceof Error ? e.message : e);
    return apiError('internal', 'subscription read failed');
  }
  const fresh = { ...(event as Record<string, unknown>), data: { object: current } };
  const deployment = deps.billing.appUrl ? new URL(deps.billing.appUrl).origin : null;
  const meta = CurrentSubscriptionSchema.safeParse(current);
  return applyChange(
    deps,
    'stripe',
    () => {
      const change = stripeEntitlementChange(fresh, stripe.prices);
      return change ? { ...change, eventAt: readAt } : null;
    },
    // A subscription whose account is gone (e.g. a Checkout completed while the
    // account was being deleted) is cancelled, if this deployment created it.
    async () => {
      if (!meta.success || !deployment || meta.data.metadata?.deployment !== deployment) return;
      if (meta.data.status === 'canceled' || meta.data.status === 'incomplete_expired') return;
      console.error('stripe webhook: subscription of a deleted account, cancelling');
      await stripe.api.cancelSubscription(notice.externalId);
    },
  );
}

/** POST /api/v1/billing/revenuecat/webhook — Authorization header set in RevenueCat. */
export async function revenueCatWebhook(
  deps: BillingHandlerDeps,
  request: Request,
): Promise<Response> {
  const rc = deps.billing.revenueCat;
  if (!rc) return apiError('unavailable', 'billing_not_configured');
  if (!sameSecret(request.headers.get('authorization'), rc.webhookAuth)) {
    return apiError('unauthorized', 'invalid authorization');
  }
  const body = await readJson(request, MAX_WEBHOOK_BYTES);
  if (body === undefined) return apiError('bad_request', 'invalid JSON body');
  return applyChange(deps, 'revenuecat', () => revenueCatEntitlementChange(body, rc.entitlements));
}

/**
 * Cancels web subscriptions before an account is deleted, so nobody keeps paying
 * for a deleted account. Store subscriptions are cancelled by the user in the store.
 */
export async function cancelBillingForDeletion(
  deps: BillingHandlerDeps,
  userId: string,
): Promise<boolean> {
  const stripe = deps.billing.stripe;
  const admin = deps.billingAdmin();
  // Without the service role the deletion itself cannot run either.
  if (!admin) return true;
  // Read the mapping whatever the provider configuration says: a customer that
  // existed while Stripe was configured may still be billed.
  const state = await readState(admin, userId);
  // Unknown state: refuse the deletion rather than risk a subscription that keeps billing.
  if (state === undefined) return false;
  if (!state?.stripeCustomerId) return true;
  if (!stripe) {
    console.error('account deletion refused: Stripe customer exists but Stripe is not configured');
    return false;
  }
  try {
    // Expire open Checkouts first, then cancel: a Checkout completed in between
    // has created its subscription by the time the cancellation lists them.
    await stripe.api.expireOpenCheckouts(state.stripeCustomerId);
    await stripe.api.cancelAllSubscriptions(state.stripeCustomerId);
    return true;
  } catch (e) {
    console.error('cancel subscriptions failed', e instanceof Error ? e.message : e);
    return false;
  }
}

export interface HealthDeps {
  clock: { now(): Date };
  version: string;
  /** Cheap database round trip; null when the backend is not configured. */
  pingDb: (() => Promise<boolean>) | null;
}

/** GET /api/health — liveness and a database round trip; no personal data. */
export async function health(deps: HealthDeps): Promise<Response> {
  let db: 'ok' | 'fail' | 'skipped' = 'skipped';
  if (deps.pingDb) db = (await deps.pingDb().catch(() => false)) ? 'ok' : 'fail';
  const body: HealthResponse = {
    status: db === 'fail' ? 'degraded' : 'ok',
    checks: { api: 'ok', database: db },
    version: deps.version,
    time: deps.clock.now().toISOString(),
  };
  return json(body, db === 'fail' ? 503 : 200);
}
