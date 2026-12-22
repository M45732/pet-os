# Phase 9 – Commercial Launch (preparation)

Plan 27: billing becomes productive only after MVP and cost structure are validated. Everything here runs with `billing_config.enforce = false` until the owner switches it on. No paid accounts were created and nothing was deployed.

## P9-01 Plans and entitlements

- **Goal:** one source of truth for what a user may use, whatever the store (ADR 0023).
- **Description:** plans `free`, `companion`, `agent_pro` in `packages/core/src/billing`; `entitlements` table; effective plan = highest active entitlement; caps on daily and monthly AI cost and features (`proactive`, `byok`, `schedules`).
- **Acceptance:** no pay-to-win: plans only change AI budget and agent features, never pet growth, items or adventures; while not enforced everything stays allowed.
- **Tests:** `packages/core/src/billing/billing.test.ts`, `supabase/tests/95_phase9_billing.sql`.
- **Status:** done.

## P9-02 Stripe (web)

- **Goal:** subscribe and manage the subscription on the web.
- **Description:** Checkout and Billing Portal sessions via the Stripe API (no SDK), signed webhooks (v1 HMAC, 300 s), idempotent per event id, stale events ignored, subscription cannot move to another account.
- **Acceptance:** without keys the routes answer 503 `billing_not_configured`; forged or old signatures refused.
- **Tests:** `billing-handlers.test.ts`, `billing-handlers.pg.test.ts`.
- **Status:** done in code; not run against Stripe (no account).

## P9-03 RevenueCat (stores)

- **Goal:** store purchases on iOS and Android unlock the same plan.
- **Description:** RevenueCat webhook with shared secret, mapped to entitlements. Mobile shows the plan read-only.
- **Status:** server side done; in-app purchase UI in the mobile app not built (needs store and RevenueCat accounts).

## P9-04 Usage limits

- **Goal:** the plan caps AI spend and features in the worker.
- **Description:** `applyPlanToSettings` lowers the user's limits to the plan caps; scheduled runs and proactive check-ins are skipped when the plan lacks the feature.
- **Tests:** `packages/agent/src/agent.test.ts`.
- **Status:** done.

## P9-05 Privacy functions

- **Description:** export format 8 (`billing`), deletion cancels Stripe subscriptions first (503 if that fails), webhook idempotency keys (no user link, no payload) purged after 90 days; `docs/PRIVACY.md` updated.
- **Status:** done.

## P9-06 Security review

- **Description:** `docs/SECURITY_REVIEW.md`: threat walk-through, repository invariants checked by SQL tests (RLS on every table, no client write grants, `app_*` not executable by clients, `search_path` pinned), `pnpm audit`.
- **Status:** done as internal review; external penetration test open (owner).

## P9-07 Monitoring and scaling

- **Description:** `/api/health`, `app_ops_overview`, `docs/MONITORING.md`; load test `pnpm db:load`, `docs/SCALING.md`. The load test found a real bug (two running tasks per user under concurrent workers), fixed with a unique index and a new claim function.
- **Status:** done locally; no monitoring vendor chosen.

## P9-08 Store readiness and production

- **Description:** `docs/STORE_READINESS.md` (listings, privacy labels, age rating, review notes, subscription rules).
- **Status:** checklist done; submission and production deployment need owner approval and accounts.
