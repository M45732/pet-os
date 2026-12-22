/**
 * Integration test (phase 9): signed payment webhooks through the API handlers
 * into the real SQL functions, the plan in GET /billing, and the worker's view
 * of the plan. Runs only when PG_INTEGRATION_URL is set (scripts/db-integration.sh).
 */
import { createHmac } from 'node:crypto';
import { createAgentDb, type AgentRpc } from '@pet-agent/agent';
import { planDecision } from '@pet-agent/core';
import { BillingOverviewSchema } from '@pet-agent/protocol';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createBillingAdminDb } from './billing-db';
import {
  getBilling,
  revenueCatWebhook,
  stripeWebhook,
  type BillingHandlerDeps,
} from './billing-handlers';
import type { RpcClient } from './device-db';
import type { UserDb } from './handlers';
import { rpcOver } from './pg-rpc.testutil';

const url = process.env.PG_INTEGRATION_URL;
const USER = 'e9999999-9999-4999-8999-999999999999';
const SECRET = 'whsec_it';

describe.skipIf(!url)('billing against PostgreSQL', () => {
  const client = new pg.Client({ connectionString: url });
  /** What the mocked Stripe API returns for the subscription right now. */
  let stripeNow: unknown = null;
  const deps: BillingHandlerDeps = {
    auth: async () => ({
      status: 'ok',
      user: { id: USER, email: null, createdAt: null },
      db: {} as UserDb,
    }),
    admin: () => null,
    clock: { now: () => new Date() },
    allow: () => true,
    sha256: async (s) => s,
    billingAdmin: () => createBillingAdminDb(rpcOver(client) as RpcClient),
    billing: {
      appUrl: 'http://localhost',
      stripe: {
        api: {
          createCheckoutSession: vi.fn(),
          createPortalSession: vi.fn(),
          cancelAllSubscriptions: vi.fn(),
          createCustomer: vi.fn(),
          cancelSubscription: vi.fn(),
          expireOpenCheckouts: vi.fn(),
          getSubscription: vi.fn(async () => stripeNow),
        },
        webhookSecret: SECRET,
        prices: { price_c: 'companion', price_p: 'agent_pro' },
      },
      revenueCat: { webhookAuth: 'Bearer it', entitlements: { pro: 'agent_pro' } },
    },
  };
  const nowS = () => Math.floor(Date.now() / 1000);
  const stripePost = (event: object) => {
    const body = JSON.stringify(event);
    const t = nowS();
    const sig = createHmac('sha256', SECRET).update(`${t}.${body}`).digest('hex');
    return new Request('http://localhost/x', {
      method: 'POST',
      headers: { 'stripe-signature': `t=${t},v1=${sig}` },
      body,
    });
  };
  const sub = (id: string, created: number, status: string, price: string) => ({
    id,
    type: 'customer.subscription.updated',
    created,
    data: {
      object: {
        object: 'subscription',
        id: 'sub_it',
        customer: 'cus_it',
        status,
        metadata: { user_id: USER },
        items: { data: [{ price: { id: price }, current_period_end: nowS() + 30 * 86400 }] },
      },
    },
  });
  const overview = async () =>
    BillingOverviewSchema.parse(
      await (await getBilling(deps, new Request('http://localhost/x'))).json(),
    );

  beforeAll(async () => {
    await client.connect();
    await client.query(`insert into auth.users (id, email) values ($1, 'b9@example.test')`, [USER]);
  });
  afterAll(async () => {
    await client.query('update public.billing_config set enforce = false');
    await client.query('delete from auth.users where id = $1', [USER]);
    await client.end();
  });

  it('applies web and store purchases, ignores replays and late events', async () => {
    expect((await overview()).plan).toBe('free');
    const created = nowS() - 60;
    stripeNow = sub('evt_it_1', created, 'active', 'price_c').data.object;
    const first = await stripeWebhook(
      deps,
      stripePost(sub('evt_it_1', created, 'active', 'price_c')),
    );
    expect(await first.json()).toMatchObject({ applied: true });
    expect(await overview()).toMatchObject({
      plan: 'companion',
      hasCustomer: true,
      enforced: false,
    });

    const replay = await stripeWebhook(
      deps,
      stripePost(sub('evt_it_1', created, 'active', 'price_c')),
    );
    expect(await replay.json()).toMatchObject({ outcome: 'duplicate' });
    // An older event delivered late: Stripe's current state (active) is applied,
    // not the event's outdated snapshot.
    const late = await stripeWebhook(
      deps,
      stripePost(sub('evt_it_0', created - 600, 'canceled', 'price_c')),
    );
    expect(await late.json()).toMatchObject({ applied: true });
    expect((await overview()).plan).toBe('companion');

    const rc = await revenueCatWebhook(
      deps,
      new Request('http://localhost/x', {
        method: 'POST',
        headers: { authorization: 'Bearer it' },
        body: JSON.stringify({
          api_version: '1.0',
          event: {
            id: 'rc_it_1',
            type: 'INITIAL_PURCHASE',
            event_timestamp_ms: Date.now(),
            app_user_id: USER,
            entitlement_ids: ['pro'],
            expiration_at_ms: Date.now() + 86_400_000,
            original_transaction_id: 'otx_it',
          },
        }),
      }),
    );
    expect(await rc.json()).toMatchObject({ applied: true });
    expect((await overview()).plan).toBe('agent_pro');

    // The worker reads the same state; enforcement is the owner's switch.
    const agentDb = createAgentDb(rpcOver(client) as AgentRpc);
    await client.query('update public.billing_config set enforce = true');
    const state = await agentDb.billingState!(USER);
    expect(planDecision(state, new Date())).toMatchObject({ plan: 'agent_pro', enforced: true });

    stripeNow = sub('evt_it_2', nowS(), 'canceled', 'price_c').data.object;
    const ended = await stripeWebhook(
      deps,
      stripePost({
        ...sub('evt_it_2', nowS(), 'canceled', 'price_c'),
        type: 'customer.subscription.deleted',
      }),
    );
    expect(await ended.json()).toMatchObject({ applied: true });
    const rows = await client.query(
      `select source, status from public.entitlements where user_id = $1 order by source`,
      [USER],
    );
    expect(rows.rows).toEqual([
      { source: 'revenuecat', status: 'active' },
      { source: 'stripe', status: 'expired' },
    ]);
  });
});
