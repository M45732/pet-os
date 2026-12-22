import { createHmac } from 'node:crypto';
import { fixedClock, type EntitlementChange, type EntitlementRow } from '@pet-agent/core';
import { BillingOverviewSchema, HealthResponseSchema } from '@pet-agent/protocol';
import { describe, expect, it, vi } from 'vitest';
import { createStripeApi, verifyStripeSignature } from '../billing/stripe';
import {
  cancelBillingForDeletion,
  createCheckout,
  createPortal,
  getBilling,
  health,
  revenueCatWebhook,
  stripeWebhook,
  type BillingHandlerDeps,
} from './billing-handlers';
import type { BillingAdminDb } from './billing-types';
import { deleteAccount, type AdminDb, type UserDb } from './handlers';

const USER = '0b0e7c3e-5d1f-4a43-9a6c-1f3a3f3b2a11';
const NOW = '2026-12-20T10:00:00.000Z';
const NOW_S = Date.parse(NOW) / 1000;
const SECRET = 'whsec_test_secret';

function makeDeps(opts: { enforce?: boolean; customer?: string | null; stripe?: boolean } = {}) {
  const entitlements: EntitlementRow[] = [];
  const applied: EntitlementChange[] = [];
  const seen = new Set<string>();
  const current = new Map<string, unknown>([
    ['sub_1', (JSON.parse(subscriptionEvent) as { data: { object: unknown } }).data.object],
  ]);
  let customer = opts.customer ?? null;
  const admin: BillingAdminDb = {
    state: vi.fn(async () => ({
      enforce: opts.enforce ?? false,
      entitlements,
      stripeCustomerId: customer,
    })),
    setCustomer: vi.fn(async (_user: string, id: string) => (customer ??= id)),
    clock: vi.fn(async () => NOW),
    apply: vi.fn(async (_source, change: EntitlementChange) => {
      if (seen.has(change.eventId)) return 'duplicate' as const;
      seen.add(change.eventId);
      applied.push(change);
      entitlements.push({
        source: 'stripe',
        plan: change.plan,
        status: change.status,
        current_period_end: change.currentPeriodEnd,
        updated_at: NOW,
      });
      return 'applied' as const;
    }),
  };
  const api = {
    createCheckoutSession: vi.fn(async () => 'https://checkout.stripe.test/s/1'),
    createPortalSession: vi.fn(async () => 'https://billing.stripe.test/p/1'),
    cancelAllSubscriptions: vi.fn(async () => 1),
    createCustomer: vi.fn(async () => 'cus_new'),
    cancelSubscription: vi.fn(async () => undefined),
    expireOpenCheckouts: vi.fn(async () => 0),
    // Stripe's current view: by default what the event says.
    getSubscription: vi.fn(async (id: string): Promise<unknown> => current.get(id)),
  };
  const deps: BillingHandlerDeps = {
    auth: async () => ({
      status: 'ok',
      user: { id: USER, email: null, createdAt: null },
      db: {} as UserDb,
    }),
    admin: () =>
      ({ recordAudit: vi.fn(), deleteUser: vi.fn(async () => true) }) as unknown as AdminDb,
    clock: fixedClock(NOW),
    allow: () => true,
    sha256: async (s) => s,
    billingAdmin: () => admin,
    billing: {
      appUrl: 'https://app.test',
      stripe:
        opts.stripe === false
          ? null
          : { api, webhookSecret: SECRET, prices: { price_c: 'companion', price_p: 'agent_pro' } },
      revenueCat: { webhookAuth: 'Bearer rc-secret', entitlements: { pro: 'agent_pro' } },
    },
  };
  return { deps, admin, api, applied, current };
}

const sign = (body: string, t = NOW_S, secret = SECRET) =>
  `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')}`;
const post = (body: string, headers: Record<string, string> = {}) =>
  new Request('https://app.test/api/v1/x', { method: 'POST', headers, body });

const subscriptionEvent = JSON.stringify({
  id: 'evt_1',
  type: 'customer.subscription.created',
  created: NOW_S,
  data: {
    object: {
      object: 'subscription',
      id: 'sub_1',
      customer: 'cus_1',
      status: 'active',
      metadata: { user_id: USER },
      items: { data: [{ price: { id: 'price_p' }, current_period_end: NOW_S + 30 * 86400 }] },
    },
  },
});

describe('Stripe signature', () => {
  it('accepts a valid v1 signature within tolerance, also next to other entries', () => {
    const body = '{"a":1}';
    expect(verifyStripeSignature(body, sign(body), SECRET, NOW_S)).toBe(true);
    expect(
      verifyStripeSignature(body, `${sign(body)},v0=${'0'.repeat(64)},payload=abc`, SECRET, NOW_S),
    ).toBe(true);
    // Rolled secret: one of two v1 entries matches.
    const both = `t=${NOW_S},v1=${'a'.repeat(64)},${sign(body).split(',')[1]}`;
    expect(verifyStripeSignature(body, both, SECRET, NOW_S)).toBe(true);
  });

  it('rejects tampered bodies, wrong secrets, old timestamps and v0-only headers', () => {
    const body = '{"a":1}';
    expect(verifyStripeSignature('{"a":2}', sign(body), SECRET, NOW_S)).toBe(false);
    expect(verifyStripeSignature(body, sign(body, NOW_S, 'other'), SECRET, NOW_S)).toBe(false);
    expect(verifyStripeSignature(body, sign(body, NOW_S - 301), SECRET, NOW_S)).toBe(false);
    const v0 = `t=${NOW_S},v0=${createHmac('sha256', SECRET).update(`${NOW_S}.${body}`).digest('hex')}`;
    expect(verifyStripeSignature(body, v0, SECRET, NOW_S)).toBe(false);
    expect(verifyStripeSignature(body, null, SECRET, NOW_S)).toBe(false);
  });
});

describe('billing API', () => {
  it('reports the free plan with billing off and the plan catalogue', async () => {
    const { deps } = makeDeps();
    const body = BillingOverviewSchema.parse(
      await (await getBilling(deps, new Request('https://app.test/api/v1/billing'))).json(),
    );
    expect(body).toMatchObject({
      plan: 'free',
      enforced: false,
      webCheckout: true,
      hasCustomer: false,
      webSubscription: false,
    });
    expect(body.plans.map((p) => p.id)).toEqual(['free', 'companion', 'agent_pro']);
  });

  it('applies a signed Stripe subscription event once', async () => {
    const { deps, applied } = makeDeps();
    const res = await stripeWebhook(
      deps,
      post(subscriptionEvent, { 'stripe-signature': sign(subscriptionEvent) }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ applied: true });
    expect(applied[0]).toMatchObject({ userId: USER, plan: 'agent_pro', customerId: 'cus_1' });
    const again = await stripeWebhook(
      deps,
      post(subscriptionEvent, { 'stripe-signature': sign(subscriptionEvent) }),
    );
    expect(await again.json()).toMatchObject({ applied: false, outcome: 'duplicate' });
    const overview = BillingOverviewSchema.parse(
      await (await getBilling(deps, new Request('https://app.test/api/v1/billing'))).json(),
    );
    expect(overview.plan).toBe('agent_pro');
  });

  it('applies the subscription as Stripe has it now, not the event snapshot', async () => {
    const { deps, applied, current, api } = makeDeps();
    // The subscription was cancelled after this (older) event was created.
    current.set('sub_1', {
      ...(current.get('sub_1') as object),
      status: 'canceled',
    });
    const res = await stripeWebhook(
      deps,
      post(subscriptionEvent, { 'stripe-signature': sign(subscriptionEvent) }),
    );
    expect(await res.json()).toMatchObject({ applied: true });
    expect(api.getSubscription).toHaveBeenCalledWith('sub_1');
    expect(applied[0]).toMatchObject({ status: 'expired', eventAt: NOW });
    api.getSubscription.mockRejectedValueOnce(new Error('stripe down'));
    const failed = await stripeWebhook(
      deps,
      post(subscriptionEvent.replace('evt_1', 'evt_9'), {
        'stripe-signature': sign(subscriptionEvent.replace('evt_1', 'evt_9')),
      }),
    );
    expect(failed.status).toBe(500);
  });

  it('cancels a subscription of a deleted account created by this deployment', async () => {
    const { deps, admin, api, current } = makeDeps();
    const signed = (id: string) => {
      const body = subscriptionEvent.replace('evt_1', id);
      return post(body, { 'stripe-signature': sign(body) });
    };
    vi.mocked(admin.apply).mockResolvedValue('unknown_user');
    // Created elsewhere (other deployment on the same Stripe account): left alone.
    expect((await stripeWebhook(deps, signed('evt_a'))).status).toBe(200);
    expect(api.cancelSubscription).not.toHaveBeenCalled();
    const sub = current.get('sub_1') as { metadata: Record<string, string> };
    current.set('sub_1', { ...sub, metadata: { ...sub.metadata, deployment: 'https://app.test' } });
    expect((await stripeWebhook(deps, signed('evt_b'))).status).toBe(200);
    expect(api.cancelSubscription).toHaveBeenCalledWith('sub_1');
    // A failed cancel is retried by Stripe.
    api.cancelSubscription.mockRejectedValueOnce(new Error('stripe down'));
    expect((await stripeWebhook(deps, signed('evt_c'))).status).toBe(500);
  });

  it('rejects unsigned Stripe events and acknowledges unrelated ones', async () => {
    const { deps, admin } = makeDeps();
    expect((await stripeWebhook(deps, post(subscriptionEvent))).status).toBe(400);
    const other = JSON.stringify({
      id: 'evt_2',
      type: 'invoice.paid',
      created: NOW_S,
      data: { object: {} },
    });
    const res = await stripeWebhook(deps, post(other, { 'stripe-signature': sign(other) }));
    expect(res.status).toBe(200);
    expect(admin.apply).not.toHaveBeenCalled();
  });

  it('answers 400 for a signed subscription event with an invalid shape', async () => {
    const { deps, admin } = makeDeps();
    const bad = JSON.stringify({
      id: 'evt_3',
      type: 'customer.subscription.updated',
      created: NOW_S,
      data: {
        object: { object: 'subscription', id: 'sub_1', status: 'active', items: { data: {} } },
      },
    });
    const res = await stripeWebhook(deps, post(bad, { 'stripe-signature': sign(bad) }));
    expect(res.status).toBe(400);
    expect(admin.apply).not.toHaveBeenCalled();
  });

  it('refuses account deletion for a mapped customer while Stripe is not configured', async () => {
    const { deps } = makeDeps({ customer: 'cus_9', stripe: false });
    expect(await cancelBillingForDeletion(deps, USER)).toBe(false);
    const none = makeDeps({ stripe: false });
    expect(await cancelBillingForDeletion(none.deps, USER)).toBe(true);
  });

  it('checks the RevenueCat authorization header', async () => {
    const { deps, applied } = makeDeps();
    const body = JSON.stringify({
      api_version: '1.0',
      event: {
        id: 'rc_1',
        type: 'INITIAL_PURCHASE',
        event_timestamp_ms: Date.parse(NOW),
        app_user_id: USER,
        entitlement_ids: ['pro'],
        expiration_at_ms: Date.parse(NOW) + 86400_000,
        original_transaction_id: 'otx_1',
      },
    });
    expect(
      (await revenueCatWebhook(deps, post(body, { authorization: 'Bearer wrong' }))).status,
    ).toBe(401);
    expect((await revenueCatWebhook(deps, post(body))).status).toBe(401);
    const ok = await revenueCatWebhook(deps, post(body, { authorization: 'Bearer rc-secret' }));
    expect(ok.status).toBe(200);
    expect(applied[0]).toMatchObject({ plan: 'agent_pro', externalId: 'otx_1' });
  });

  it('creates checkout and portal sessions only when configured', async () => {
    const { deps, api } = makeDeps({ customer: 'cus_9' });
    const res = await createCheckout(deps, post(JSON.stringify({ plan: 'companion' })));
    expect(await res.json()).toEqual({ url: 'https://checkout.stripe.test/s/1' });
    expect(api.createCheckoutSession).toHaveBeenCalledWith(
      expect.objectContaining({ priceId: 'price_c', userId: USER, customerId: 'cus_9' }),
    );
    expect((await createCheckout(deps, post(JSON.stringify({ plan: 'free' })))).status).toBe(400);
    expect((await createPortal(deps, post('{}'))).status).toBe(200);

    const off = makeDeps({ stripe: false });
    const r = await createCheckout(off.deps, post(JSON.stringify({ plan: 'companion' })));
    expect(r.status).toBe(503);
    expect((await r.json()).error.message).toBe('billing_not_configured');
    expect((await createPortal(makeDeps().deps, post('{}'))).status).toBe(409);
  });

  it('sends existing web subscribers to the portal instead of a second checkout', async () => {
    const { deps, api } = makeDeps({ customer: 'cus_9' });
    await stripeWebhook(
      deps,
      post(subscriptionEvent, { 'stripe-signature': sign(subscriptionEvent) }),
    );
    const overview = BillingOverviewSchema.parse(
      await (await getBilling(deps, new Request('https://app.test/api/v1/billing'))).json(),
    );
    expect(overview.webSubscription).toBe(true);
    const res = await createCheckout(deps, post(JSON.stringify({ plan: 'agent_pro' })));
    expect(res.status).toBe(409);
    expect((await res.json()).error.message).toBe('already_subscribed');
    expect(api.createCheckoutSession).not.toHaveBeenCalled();
  });

  it('refuses account deletion and checkout when the billing state cannot be read', async () => {
    const { deps, api, admin } = makeDeps({ customer: 'cus_9' });
    vi.mocked(admin.state).mockRejectedValue(new Error('db down'));
    const withHook = {
      ...deps,
      beforeAccountDeletion: (u: string) => cancelBillingForDeletion(deps, u),
    };
    const del = post(JSON.stringify({ confirm: 'DELETE' }), { 'content-type': 'application/json' });
    expect((await deleteAccount(withHook, del)).status).toBe(503);
    expect(api.cancelAllSubscriptions).not.toHaveBeenCalled();
    expect((await createCheckout(deps, post(JSON.stringify({ plan: 'companion' })))).status).toBe(
      500,
    );
    expect((await getBilling(deps, new Request('https://app.test/api/v1/billing'))).status).toBe(
      500,
    );
  });

  it('cancels web subscriptions before deleting the account, and stops if that fails', async () => {
    const { deps, api } = makeDeps({ customer: 'cus_9' });
    const withHook = {
      ...deps,
      beforeAccountDeletion: (u: string) => cancelBillingForDeletion(deps, u),
    };
    const del = () =>
      post(JSON.stringify({ confirm: 'DELETE' }), { 'content-type': 'application/json' });
    const ok = await deleteAccount(withHook, del());
    expect(ok.status).toBe(200);
    expect(api.cancelAllSubscriptions).toHaveBeenCalledWith('cus_9');
    expect(api.expireOpenCheckouts).toHaveBeenCalledWith('cus_9');
    expect(api.expireOpenCheckouts.mock.invocationCallOrder[0]!).toBeLessThan(
      api.cancelAllSubscriptions.mock.invocationCallOrder[0]!,
    );
    api.cancelAllSubscriptions.mockRejectedValueOnce(new Error('stripe down'));
    const failed = await deleteAccount(withHook, del());
    expect(failed.status).toBe(503);
    api.expireOpenCheckouts.mockRejectedValueOnce(new Error('stripe down'));
    expect((await deleteAccount(withHook, del())).status).toBe(503);
  });

  it('links a Stripe customer before the first checkout, so deletion can expire it', async () => {
    const { deps, api, admin } = makeDeps();
    const res = await createCheckout(deps, post(JSON.stringify({ plan: 'companion' })));
    expect(res.status).toBe(200);
    expect(api.createCustomer).toHaveBeenCalledWith(USER);
    expect(admin.setCustomer).toHaveBeenCalledWith(USER, 'cus_new');
    expect(api.createCheckoutSession).toHaveBeenCalledWith(
      expect.objectContaining({ customerId: 'cus_new' }),
    );
    // Deleting the account now expires the open checkout of that customer.
    expect(await cancelBillingForDeletion(deps, USER)).toBe(true);
    expect(api.expireOpenCheckouts).toHaveBeenCalledWith('cus_new');
  });

  it('health reports a failing database as degraded', async () => {
    const clock = fixedClock(NOW);
    const ok = await health({ clock, version: 't', pingDb: async () => true });
    expect(HealthResponseSchema.parse(await ok.json()).status).toBe('ok');
    const bad = await health({ clock, version: 't', pingDb: async () => false });
    expect(bad.status).toBe(503);
    const none = await health({ clock, version: 't', pingDb: null });
    expect((await none.json()).checks.database).toBe('skipped');
  });
});

describe('Stripe API client', () => {
  it('sends form-encoded requests with the user id in the subscription metadata', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const api = createStripeApi('sk_test_x', async (url, init) => {
      calls.push({ url, init });
      if (url.includes('/v1/subscriptions?')) {
        return new Response(
          JSON.stringify({
            data: [
              { id: 'sub_1', status: 'active' },
              { id: 'sub_2', status: 'canceled' },
            ],
            has_more: false,
          }),
        );
      }
      return new Response(JSON.stringify({ url: 'https://checkout.stripe.test/s/1', id: 'x' }));
    });
    await api.createCheckoutSession({
      priceId: 'price_c',
      userId: USER,
      customerId: null,
      successUrl: 'https://app.test/ok',
      cancelUrl: 'https://app.test/no',
      deployment: 'https://app.test',
    });
    const form = new URLSearchParams(calls[0]!.init.body as string);
    expect(calls[0]!.url).toBe('https://api.stripe.com/v1/checkout/sessions');
    expect(form.get('subscription_data[metadata][user_id]')).toBe(USER);
    expect(form.get('subscription_data[metadata][deployment]')).toBe('https://app.test');
    expect(form.get('mode')).toBe('subscription');
    expect((calls[0]!.init.headers as Record<string, string>).authorization).toBe(
      'Bearer sk_test_x',
    );
    expect(await api.cancelAllSubscriptions('cus_1')).toBe(1);
    expect(calls.at(-1)!.url).toBe('https://api.stripe.com/v1/subscriptions/sub_1');
    expect(calls.at(-1)!.init.method).toBe('DELETE');
  });

  it('refuses malformed listings instead of treating them as empty', async () => {
    for (const body of [{}, { data: 'x', has_more: false }, { data: [] }]) {
      const api = createStripeApi('sk_test_x', async () => new Response(JSON.stringify(body)));
      await expect(api.cancelAllSubscriptions('cus_1')).rejects.toThrow();
      await expect(api.expireOpenCheckouts('cus_1')).rejects.toThrow();
    }
  });

  it('creates customers and expires open checkout sessions', async () => {
    const urls: string[] = [];
    const api = createStripeApi('sk_test_x', async (url, init) => {
      urls.push(`${init.method} ${url}`);
      if (url.includes('/v1/checkout/sessions?')) {
        return new Response(JSON.stringify({ data: [{ id: 'cs_1' }], has_more: false }));
      }
      return new Response(JSON.stringify({ id: 'cus_7' }));
    });
    expect(await api.createCustomer(USER)).toBe('cus_7');
    expect(await api.expireOpenCheckouts('cus_7')).toBe(1);
    expect(urls).toEqual([
      'POST https://api.stripe.com/v1/customers',
      'GET https://api.stripe.com/v1/checkout/sessions?customer=cus_7&status=open&limit=100',
      'POST https://api.stripe.com/v1/checkout/sessions/cs_1/expire',
    ]);
  });

  it('pages through every subscription before cancelling', async () => {
    const urls: string[] = [];
    const page1 = Array.from({ length: 100 }, (_, i) => ({
      id: `sub_old${i}`,
      status: 'canceled',
    }));
    const api = createStripeApi('sk_test_x', async (url, init) => {
      urls.push(`${init.method} ${url}`);
      if (url.includes('starting_after=sub_old99')) {
        return new Response(
          JSON.stringify({ data: [{ id: 'sub_live', status: 'active' }], has_more: false }),
        );
      }
      if (url.includes('/v1/subscriptions?')) {
        return new Response(JSON.stringify({ data: page1, has_more: true }));
      }
      return new Response(JSON.stringify({ id: 'x' }));
    });
    expect(await api.cancelAllSubscriptions('cus_1')).toBe(1);
    expect(urls.at(-1)).toBe('DELETE https://api.stripe.com/v1/subscriptions/sub_live');
    expect(urls.filter((u) => u.startsWith('GET'))).toHaveLength(2);
  });
});
