import type {
  BillingState,
  EntitlementChange,
  EntitlementRow,
  ExportBillingRows,
} from '@pet-agent/core';
import type { Database } from '@pet-agent/database';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { BillingAdminDb } from './billing-types';

type RpcClient = Pick<SupabaseClient<Database>, 'rpc'>;
type ReadClient = Pick<SupabaseClient<Database>, 'from'>;

/** Billing state and webhook application through the phase 9 SQL functions (service role). */
export function createBillingAdminDb(db: RpcClient): BillingAdminDb {
  return {
    async state(userId) {
      const { data, error } = await db.rpc('app_billing_state', { p_user_id: userId });
      if (error || !data) {
        // A failed read must never look like "no subscription" (account deletion relies on it).
        throw new Error(`app_billing_state failed: ${error?.code ?? 'no data'}`);
      }
      const r = data as unknown as {
        enforce: boolean;
        entitlements: EntitlementRow[];
        stripe_customer_id: string | null;
      };
      const state: BillingState & { stripeCustomerId: string | null } = {
        enforce: r.enforce === true,
        entitlements: r.entitlements ?? [],
        stripeCustomerId: r.stripe_customer_id ?? null,
      };
      return state;
    },
    async clock() {
      const { data, error } = await db.rpc('app_billing_clock', {});
      // PostgREST sends text; a direct driver may already parse it to a Date.
      const value: unknown = data;
      const at =
        typeof value === 'string' || value instanceof Date ? new Date(value) : new Date(NaN);
      if (error || Number.isNaN(at.getTime())) {
        throw new Error(`app_billing_clock failed: ${error?.code ?? 'no data'}`);
      }
      return at.toISOString();
    },
    async setCustomer(userId, customerId) {
      const { data, error } = await db.rpc('app_billing_set_customer', {
        p_user_id: userId,
        p_customer_id: customerId,
      });
      if (error || typeof data !== 'string') {
        throw new Error(`app_billing_set_customer failed: ${error?.code ?? 'no data'}`);
      }
      return data;
    },
    async apply(source, change: EntitlementChange) {
      const { data, error } = await db.rpc('app_billing_apply', {
        p_source: source,
        p_event_id: change.eventId,
        p_user_id: change.userId,
        p_external_id: change.externalId,
        p_plan: change.plan,
        p_status: change.status,
        p_period_end: change.currentPeriodEnd,
        p_event_at: change.eventAt,
        p_customer_id: change.customerId ?? null,
      });
      if (error) {
        if (error.code === 'P0403') return 'conflict';
        console.error('app_billing_apply failed', error.code);
        return 'error';
      }
      const outcome = data as unknown as string;
      return outcome === 'applied' ||
        outcome === 'duplicate' ||
        outcome === 'stale' ||
        outcome === 'unknown_user'
        ? outcome
        : 'error';
    },
  };
}

/** Export reads under RLS (own rows only). */
export function createBillingReadDb(client: ReadClient) {
  return {
    async exportAll(): Promise<ExportBillingRows> {
      const [ent, cust] = await Promise.all([
        client
          .from('entitlements')
          .select('source, external_id, plan, status, current_period_end, created_at, updated_at')
          .order('created_at'),
        client.from('billing_customers').select('stripe_customer_id, created_at'),
      ]);
      if (ent.error) throw new Error(`entitlements read failed: ${ent.error.code}`);
      if (cust.error) throw new Error(`billing customers read failed: ${cust.error.code}`);
      return {
        entitlements: (ent.data ?? []) as Record<string, unknown>[],
        customers: (cust.data ?? []) as Record<string, unknown>[],
      };
    },
  };
}
