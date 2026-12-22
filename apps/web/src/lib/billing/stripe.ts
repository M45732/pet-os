import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';

/**
 * Minimal Stripe access without the SDK (ADR 0023): webhook signature check and
 * the three API calls the app needs. Docs checked 2026-12-20:
 * https://docs.stripe.com/webhooks#verify-manually
 */

/** Default tolerance of the official libraries: 5 minutes. */
export const STRIPE_TOLERANCE_SECONDS = 300;

/**
 * Verifies `Stripe-Signature` (`t=…,v1=…[,v1=…]`): HMAC-SHA256 over `${t}.${rawBody}`
 * with the endpoint secret, constant-time compare against every v1 entry, then the
 * timestamp tolerance. Other schemes (v0) and debug entries are ignored.
 */
export function verifyStripeSignature(
  rawBody: string,
  header: string | null,
  secret: string,
  nowSeconds: number,
  toleranceSeconds = STRIPE_TOLERANCE_SECONDS,
): boolean {
  if (!header || !secret) return false;
  let timestamp: number | null = null;
  const signatures: string[] = [];
  for (const part of header.split(',')) {
    const i = part.indexOf('=');
    if (i <= 0) continue;
    const key = part.slice(0, i).trim();
    const value = part.slice(i + 1).trim();
    if (key === 't' && /^\d{1,12}$/.test(value)) timestamp = Number(value);
    else if (key === 'v1' && /^[0-9a-f]{64}$/.test(value)) signatures.push(value);
  }
  if (timestamp === null || signatures.length === 0) return false;
  const expected = createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest();
  const match = signatures.some((s) => timingSafeEqual(Buffer.from(s, 'hex'), expected));
  if (!match) return false;
  return Math.abs(nowSeconds - timestamp) <= toleranceSeconds;
}

/** Constant-time comparison of a shared secret header (RevenueCat Authorization). */
export function sameSecret(given: string | null, expected: string): boolean {
  if (!given || !expected) return false;
  const a = createHmac('sha256', 'cmp').update(given).digest();
  const b = createHmac('sha256', 'cmp').update(expected).digest();
  return timingSafeEqual(a, b);
}

export interface StripeApi {
  createCheckoutSession(input: {
    priceId: string;
    userId: string;
    customerId: string | null;
    successUrl: string;
    cancelUrl: string;
    /** This deployment's origin, stored on the subscription (see cancelSubscription). */
    deployment: string;
  }): Promise<string>;
  createPortalSession(customerId: string, returnUrl: string): Promise<string>;
  /** Cancels every open subscription of a customer now (account deletion). */
  cancelAllSubscriptions(customerId: string): Promise<number>;
  /** Creates the customer for an account before its first Checkout. */
  createCustomer(userId: string): Promise<string>;
  /** Expires every open Checkout session of a customer (account deletion). */
  expireOpenCheckouts(customerId: string): Promise<number>;
  /** Cancels one subscription now. */
  cancelSubscription(subscriptionId: string): Promise<void>;
  /** The subscription as Stripe has it now (webhooks reconcile against this). */
  getSubscription(subscriptionId: string): Promise<unknown>;
}

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

// Stripe REST answers are external input too: a malformed listing must never read
// as "nothing to cancel".
const StripeListSchema = z.looseObject({
  data: z.array(z.looseObject({ id: z.string().min(1), status: z.string().optional() })),
  has_more: z.boolean(),
});
const StripeUrlSchema = z.looseObject({ url: z.url() });
const StripeCustomerSchema = z.looseObject({ id: z.string().regex(/^cus_[A-Za-z0-9]{1,100}$/) });
const StripeObjectSchema = z.looseObject({ id: z.string().min(1) });

function parsed<T>(schema: z.ZodType<T>, body: unknown, what: string): T {
  const r = schema.safeParse(body);
  if (!r.success) throw new Error(`stripe ${what}: unexpected response`);
  return r.data;
}

/** 100 subscriptions per page; more than 5,000 for one customer is not a real account. */
const MAX_SUBSCRIPTION_PAGES = 50;

export function createStripeApi(secretKey: string, fetchImpl: Fetch = fetch): StripeApi {
  async function call(method: 'GET' | 'POST' | 'DELETE', path: string, form?: URLSearchParams) {
    const res = await fetchImpl(`https://api.stripe.com${path}`, {
      method,
      headers: {
        authorization: `Bearer ${secretKey}`,
        ...(form ? { 'content-type': 'application/x-www-form-urlencoded' } : {}),
      },
      ...(form ? { body: form.toString() } : {}),
    });
    const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (!res.ok || !body)
      throw new Error(`stripe ${method} ${path.split('?')[0]} failed: ${res.status}`);
    return body;
  }
  const urlOf = (b: unknown) => parsed(StripeUrlSchema, b, 'session').url;
  /** Every id of a paginated list (status filtered by `keep`). */
  async function listAll(path: string, keep: (status: string | undefined) => boolean) {
    const ids: string[] = [];
    let after: string | null = null;
    for (let page = 0; ; page++) {
      if (page >= MAX_SUBSCRIPTION_PAGES) throw new Error('stripe: list too long');
      const list: z.infer<typeof StripeListSchema> = parsed(
        StripeListSchema,
        await call('GET', after ? `${path}&starting_after=${encodeURIComponent(after)}` : path),
        'list',
      );
      for (const item of list.data) if (keep(item.status)) ids.push(item.id);
      if (!list.has_more) break;
      const last: { id: string } | undefined = list.data.at(-1);
      if (!last) throw new Error('stripe: pagination cursor missing');
      after = last.id;
    }
    return ids;
  }
  return {
    async createCheckoutSession({
      priceId,
      userId,
      customerId,
      successUrl,
      cancelUrl,
      deployment,
    }) {
      const form = new URLSearchParams({
        mode: 'subscription',
        'line_items[0][price]': priceId,
        'line_items[0][quantity]': '1',
        success_url: successUrl,
        cancel_url: cancelUrl,
        client_reference_id: userId,
        // The webhook maps the subscription back to the account through this.
        'subscription_data[metadata][user_id]': userId,
        // Lets this deployment cancel a subscription whose account no longer exists,
        // without touching subscriptions of another deployment on the same Stripe account.
        'subscription_data[metadata][deployment]': deployment,
      });
      if (customerId) form.set('customer', customerId);
      return urlOf(await call('POST', '/v1/checkout/sessions', form));
    },
    async createPortalSession(customerId, returnUrl) {
      const form = new URLSearchParams({ customer: customerId, return_url: returnUrl });
      return urlOf(await call('POST', '/v1/billing_portal/sessions', form));
    },
    async createCustomer(userId) {
      const form = new URLSearchParams({ 'metadata[user_id]': userId });
      return parsed(StripeCustomerSchema, await call('POST', '/v1/customers', form), 'customer').id;
    },
    async expireOpenCheckouts(customerId) {
      const open = await listAll(
        `/v1/checkout/sessions?customer=${encodeURIComponent(customerId)}&status=open&limit=100`,
        () => true,
      );
      for (const id of open) {
        await call('POST', `/v1/checkout/sessions/${encodeURIComponent(id)}/expire`);
      }
      return open.length;
    },
    async cancelSubscription(subscriptionId) {
      await call('DELETE', `/v1/subscriptions/${encodeURIComponent(subscriptionId)}`);
    },
    async getSubscription(subscriptionId) {
      // Checked in full by the webhook schema when it is mapped.
      return parsed(
        StripeObjectSchema,
        await call('GET', `/v1/subscriptions/${encodeURIComponent(subscriptionId)}`),
        'subscription',
      );
    },
    async cancelAllSubscriptions(customerId) {
      // Collect every page first (cancelling while paging would shift the cursor);
      // an incomplete or malformed listing throws, so the account is never deleted
      // on a partial view.
      const open = await listAll(
        `/v1/subscriptions?customer=${encodeURIComponent(customerId)}&status=all&limit=100`,
        (status) => status !== 'canceled' && status !== 'incomplete_expired',
      );
      for (const id of open) {
        await call('DELETE', `/v1/subscriptions/${encodeURIComponent(id)}`);
      }
      return open.length;
    },
  };
}
