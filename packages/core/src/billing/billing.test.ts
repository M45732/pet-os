import { describe, expect, it } from 'vitest';
import {
  applyPlanToSettings,
  cappedAiLimits,
  effectivePlan,
  planAllows,
  planDecision,
  revenueCatEntitlementChange,
  stripeEntitlementChange,
  WebhookPayloadError,
  type EntitlementRow,
} from './index';

const NOW = new Date('2026-12-20T10:00:00Z');
const USER = '0b0e7c3e-5d1f-4a43-9a6c-1f3a3f3b2a11';
const row = (over: Partial<EntitlementRow>): EntitlementRow => ({
  source: 'stripe',
  plan: 'companion',
  status: 'active',
  current_period_end: '2027-01-20T10:00:00Z',
  updated_at: '2026-12-20T09:00:00Z',
  ...over,
});

describe('plans', () => {
  it('picks the highest active plan across web and mobile', () => {
    expect(effectivePlan([], NOW)).toBe('free');
    expect(effectivePlan([row({}), row({ source: 'revenuecat', plan: 'agent_pro' })], NOW)).toBe(
      'agent_pro',
    );
  });

  it('keeps a canceled plan until the period ends, drops expired ones', () => {
    expect(effectivePlan([row({ status: 'canceled' })], NOW)).toBe('companion');
    expect(
      effectivePlan([row({ status: 'canceled', current_period_end: '2026-12-01T00:00:00Z' })], NOW),
    ).toBe('free');
    expect(effectivePlan([row({ status: 'expired' })], NOW)).toBe('free');
    expect(effectivePlan([row({ status: 'grace' })], NOW)).toBe('companion');
    expect(effectivePlan([row({ source: 'grant', current_period_end: null })], NOW)).toBe(
      'companion',
    );
  });

  it('allows everything while billing is not enforced', () => {
    const off = planDecision({ enforce: false, entitlements: [] }, NOW);
    expect(planAllows(off, 'byok')).toBe(true);
    expect(
      cappedAiLimits({ dailyLimitMicroUsd: 50_000, monthlyLimitMicroUsd: 1_000_000 }, off),
    ).toEqual({ dailyLimitMicroUsd: 50_000, monthlyLimitMicroUsd: 1_000_000 });
  });

  it('caps AI budgets and features by plan when enforced', () => {
    const free = planDecision({ enforce: true, entitlements: [] }, NOW);
    expect(planAllows(free, 'proactive')).toBe(false);
    expect(
      cappedAiLimits({ dailyLimitMicroUsd: 50_000, monthlyLimitMicroUsd: 1_000_000 }, free),
    ).toEqual({ dailyLimitMicroUsd: 20_000, monthlyLimitMicroUsd: 300_000 });
    const pro = planDecision({ enforce: true, entitlements: [row({ plan: 'agent_pro' })] }, NOW);
    expect(planAllows(pro, 'byok')).toBe(true);
    // The user's own lower limit still wins.
    expect(
      cappedAiLimits({ dailyLimitMicroUsd: 10_000, monthlyLimitMicroUsd: 100_000 }, pro),
    ).toEqual({ dailyLimitMicroUsd: 10_000, monthlyLimitMicroUsd: 100_000 });
  });
});

const prices = { price_comp: 'companion', price_pro: 'agent_pro' } as const;
const stripeEvent = (type: string, sub: Record<string, unknown>) => ({
  id: 'evt_1',
  type,
  created: 1_798_000_000,
  data: {
    object: {
      object: 'subscription',
      id: 'sub_1',
      customer: 'cus_1',
      status: 'active',
      metadata: { user_id: USER },
      items: { data: [{ price: { id: 'price_pro' }, current_period_end: 1_800_000_000 }] },
      ...sub,
    },
  },
});

describe('Stripe webhook mapping', () => {
  it('maps a subscription to an entitlement change', () => {
    expect(
      stripeEntitlementChange(stripeEvent('customer.subscription.created', {}), prices),
    ).toEqual({
      eventId: 'evt_1',
      userId: USER,
      externalId: 'sub_1',
      plan: 'agent_pro',
      status: 'active',
      currentPeriodEnd: new Date(1_800_000_000_000).toISOString(),
      eventAt: new Date(1_798_000_000_000).toISOString(),
      customerId: 'cus_1',
    });
  });

  it('maps past_due to grace and deleted or canceled to expired', () => {
    const due = stripeEntitlementChange(
      stripeEvent('customer.subscription.updated', { status: 'past_due' }),
      prices,
    );
    expect(due?.status).toBe('grace');
    for (const [type, status] of [
      ['customer.subscription.deleted', 'active'],
      ['customer.subscription.updated', 'canceled'],
      ['customer.subscription.updated', 'unpaid'],
    ]) {
      expect(stripeEntitlementChange(stripeEvent(type!, { status }), prices)?.status).toBe(
        'expired',
      );
    }
  });

  it('ignores other events, unknown prices and missing user ids', () => {
    expect(stripeEntitlementChange(stripeEvent('invoice.paid', {}), prices)).toBeNull();
    expect(
      stripeEntitlementChange(
        stripeEvent('customer.subscription.updated', {
          items: { data: [{ price: { id: 'price_other' } }] },
        }),
        prices,
      ),
    ).toBeNull();
    expect(
      stripeEntitlementChange(
        stripeEvent('customer.subscription.updated', { metadata: { user_id: 'x' } }),
        prices,
      ),
    ).toBeNull();
    expect(() => stripeEntitlementChange('nope', prices)).toThrow(WebhookPayloadError);
  });

  it('rejects handled events whose shape does not match the schema', () => {
    const rcMap = { companion: 'companion' } as const;
    expect(() =>
      stripeEntitlementChange(
        stripeEvent('customer.subscription.updated', { items: { data: {} } }),
        prices,
      ),
    ).toThrow(WebhookPayloadError);
    expect(() =>
      stripeEntitlementChange(
        stripeEvent('customer.subscription.updated', { current_period_end: -5 }),
        prices,
      ),
    ).toThrow(WebhookPayloadError);
    expect(() =>
      revenueCatEntitlementChange(rc('RENEWAL', { entitlement_ids: 'companion' }), rcMap),
    ).toThrow(WebhookPayloadError);
    // Events we do not handle are not validated beyond their type.
    expect(revenueCatEntitlementChange({ event: { type: 'TRANSFER' } }, rcMap)).toBeNull();
  });
});

const rc = (type: string, over: Record<string, unknown> = {}) => ({
  api_version: '1.0',
  event: {
    id: 'rc_1',
    type,
    event_timestamp_ms: 1_798_000_000_000,
    app_user_id: USER,
    entitlement_ids: ['companion'],
    expiration_at_ms: 1_800_000_000_000,
    original_transaction_id: 'otx_1',
    ...over,
  },
});

describe('RevenueCat webhook mapping', () => {
  const map = { companion: 'companion', pro: 'agent_pro' } as const;
  it('maps purchases, cancellations, billing issues and expirations', () => {
    expect(revenueCatEntitlementChange(rc('INITIAL_PURCHASE'), map)).toMatchObject({
      userId: USER,
      externalId: 'otx_1',
      plan: 'companion',
      status: 'active',
    });
    expect(revenueCatEntitlementChange(rc('CANCELLATION'), map)?.status).toBe('canceled');
    expect(revenueCatEntitlementChange(rc('BILLING_ISSUE'), map)?.status).toBe('grace');
    expect(revenueCatEntitlementChange(rc('EXPIRATION'), map)?.status).toBe('expired');
    const grace = revenueCatEntitlementChange(
      rc('BILLING_ISSUE', { grace_period_expiration_at_ms: 1_801_000_000_000 }),
      map,
    );
    expect(grace).toMatchObject({
      status: 'grace',
      currentPeriodEnd: new Date(1_801_000_000_000).toISOString(),
    });
    // The cancellation after a failed renewal must not end the grace period early.
    expect(
      revenueCatEntitlementChange(rc('CANCELLATION', { cancel_reason: 'BILLING_ERROR' }), map),
    ).toBeNull();
    // A scheduled pause keeps the paid period: access ends with the later EXPIRATION.
    expect(revenueCatEntitlementChange(rc('SUBSCRIPTION_PAUSED'), map)?.status).toBe('canceled');
    expect(
      revenueCatEntitlementChange(rc('RENEWAL', { entitlement_ids: ['companion', 'pro'] }), map)
        ?.plan,
    ).toBe('agent_pro');
  });

  it('ignores test events, unknown entitlements and foreign user ids', () => {
    expect(revenueCatEntitlementChange(rc('TEST'), map)).toBeNull();
    expect(revenueCatEntitlementChange(rc('RENEWAL', { entitlement_ids: null }), map)).toBeNull();
    expect(
      revenueCatEntitlementChange(rc('RENEWAL', { app_user_id: '$RCAnonymousID:abc' }), map),
    ).toBeNull();
  });
});

describe('plan applied to worker settings', () => {
  const settings = {
    provider_mode: 'byok' as const,
    daily_limit_micro_usd: 50_000,
    monthly_limit_micro_usd: 1_000_000,
    other: 'kept',
  };
  it('changes nothing while billing is off', () => {
    const r = applyPlanToSettings(settings, { enforce: false, entitlements: [] }, NOW);
    expect(r.settings).toEqual(settings);
    expect(r.allows).toEqual({ proactive: true, byok: true, schedules: true });
    expect(applyPlanToSettings(settings, null, NOW).settings).toEqual(settings);
  });
  it('caps budgets and moves BYOK to managed on the free plan', () => {
    const r = applyPlanToSettings(settings, { enforce: true, entitlements: [] }, NOW);
    expect(r.settings).toEqual({
      provider_mode: 'managed',
      daily_limit_micro_usd: 20_000,
      monthly_limit_micro_usd: 300_000,
      other: 'kept',
    });
    expect(r.allows).toEqual({ proactive: false, byok: false, schedules: false });
  });
});
