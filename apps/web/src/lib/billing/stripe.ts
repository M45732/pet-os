import { createHmac, timingSafeEqual } from 'node:crypto';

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
  }): Promise<string>;
  createPortalSession(customerId: string, returnUrl: string): Promise<string>;
  /** Cancels every open subscription of a customer now (account deletion). */
  cancelAllSubscriptions(customerId: string): Promise<number>;
}

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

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
  const urlOf = (b: Record<string, unknown>) => {
    if (typeof b.url !== 'string') throw new Error('stripe answered without url');
    return b.url;
  };
  return {
    async createCheckoutSession({ priceId, userId, customerId, successUrl, cancelUrl }) {
      const form = new URLSearchParams({
        mode: 'subscription',
        'line_items[0][price]': priceId,
        'line_items[0][quantity]': '1',
        success_url: successUrl,
        cancel_url: cancelUrl,
        client_reference_id: userId,
        // The webhook maps the subscription back to the account through this.
        'subscription_data[metadata][user_id]': userId,
      });
      if (customerId) form.set('customer', customerId);
      return urlOf(await call('POST', '/v1/checkout/sessions', form));
    },
    async createPortalSession(customerId, returnUrl) {
      const form = new URLSearchParams({ customer: customerId, return_url: returnUrl });
      return urlOf(await call('POST', '/v1/billing_portal/sessions', form));
    },
    async cancelAllSubscriptions(customerId) {
      const list = await call(
        'GET',
        `/v1/subscriptions?customer=${encodeURIComponent(customerId)}&status=all&limit=100`,
      );
      const subs = Array.isArray(list.data) ? (list.data as Record<string, unknown>[]) : [];
      let n = 0;
      for (const s of subs) {
        if (typeof s.id !== 'string') continue;
        if (s.status === 'canceled' || s.status === 'incomplete_expired') continue;
        await call('DELETE', `/v1/subscriptions/${encodeURIComponent(s.id)}`);
        n++;
      }
      return n;
    },
  };
}
