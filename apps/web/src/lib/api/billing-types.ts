import type { BillingState, EntitlementChange } from '@pet-agent/core';
import type { StripeApi } from '../billing/stripe';

/** Phase 9 (ADR 0023): service-role access to billing state and webhook application. */
export interface BillingAdminDb {
  /** Throws when the state cannot be read: callers must not treat that as "no customer". */
  state(userId: string): Promise<(BillingState & { stripeCustomerId: string | null }) | null>;
  /** The database clock (ISO), one clock for every server instance. */
  clock(): Promise<string>;
  /** Links a Stripe customer (keeps an existing link); returns the stored customer id. */
  setCustomer(userId: string, customerId: string): Promise<string>;
  apply(
    source: 'stripe' | 'revenuecat',
    change: EntitlementChange,
  ): Promise<'applied' | 'duplicate' | 'stale' | 'unknown_user' | 'conflict' | 'error'>;
}

export interface BillingConfig {
  appUrl: string | null;
  stripe: {
    api: StripeApi;
    webhookSecret: string;
    /** Price id → plan (STRIPE_PRICE_COMPANION, STRIPE_PRICE_AGENT_PRO). */
    prices: Readonly<Record<string, 'companion' | 'agent_pro'>>;
  } | null;
  revenueCat: {
    /** Value RevenueCat sends in the Authorization header (set in its dashboard). */
    webhookAuth: string;
    /** Entitlement id → plan (REVENUECAT_ENTITLEMENT_COMPANION, …_AGENT_PRO). */
    entitlements: Readonly<Record<string, 'companion' | 'agent_pro'>>;
  } | null;
}
