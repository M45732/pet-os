# ADR 0023: Plans, entitlements and billing (prepared, off until launch)

Status: Accepted (phase 9); going live is an owner decision

Date: 2026-12-20

## Context

Plan 27 describes Free, Companion and Agent Pro, Stripe for the web, RevenueCat for mobile, and one entitlement system that recognises purchases on every device. It also says billing becomes productive only after the MVP and the cost structure are validated. AGENTS.md forbids creating paid accounts or plans. Plan 20 forbids pay-to-win and paid random rewards; plan 25 forbids pressure mechanics.

Checked on 2026-12-20: Stripe webhook signatures (`Stripe-Signature`: `t` and one or more `v1` HMAC-SHA256 over `t.body`, 5 minute default tolerance, ignore other schemes) – https://docs.stripe.com/webhooks#verify-manually. RevenueCat webhooks (`{api_version, event}`, `event.id` for deduplication, `app_user_id`, `entitlement_ids`, `expiration_at_ms`, `event_timestamp_ms`; Authorization header configured in the dashboard) – https://www.revenuecat.com/docs/integrations/webhooks/event-types-and-fields.

## Decision

1. **Entitlements are the single source of truth** (`entitlements` table): one row per provider subscription (`source` + `external_id`), with plan, status (`active`, `grace`, `canceled`, `expired`) and period end. The effective plan is the highest plan of any entitlement that is active now (`effectivePlan` in `packages/core/src/billing`). Web and store purchases count the same.
2. **Webhooks only, no client claims.** Stripe events are verified by signature, RevenueCat events by the shared Authorization header (constant-time compare). `app_billing_apply` deduplicates by event id, ignores events older than the stored state (`event_at`), never moves a subscription to another account, and audits every change. Unknown event types and prices are acknowledged and ignored. Stripe neither orders events nor timestamps them finer than a second, so a Stripe event only names the subscription: the handler reads the subscription from Stripe and applies that state, stamped with the database time at which the read started (`app_billing_clock`): every change in Stripe sends a webhook whose read starts after it, so the latest-starting read wins and an older read that finishes late is stale. Stripe REST answers are validated with Zod; a malformed listing refuses the account deletion. Payloads are validated with Zod schemas (`@pet-agent/protocol`); a handled event with an invalid shape answers 400. The Stripe customer is created and linked (`app_billing_set_customer`) before the first Checkout opens; account deletion expires the customer's open Checkout sessions and then cancels every subscription, and is refused if either step fails. As a backstop for races with an in-flight Checkout, a Stripe webhook for an account that no longer exists cancels the subscription when its metadata names this deployment (`deployment` = app origin); the unknown-user check runs before the event id is recorded, so a failed cancel is retried by Stripe.
3. **User mapping**: Stripe Checkout sets `subscription_data.metadata.user_id` and `client_reference_id`; RevenueCat must use our user id as `app_user_id`. Anonymous store ids are ignored.
4. **Plan effects are server-side**: the worker caps the managed AI budget by the plan (the user's own lower limit still wins), runs BYOK users on the managed path without the `byok` feature, and skips proactive check-ins and schedules without their features. Caring for the pet, evolution, adventures and items are free in every plan (no pay-to-win).
5. **Owner switch** `billing_config.enforce` (default `false`): while off, every account has every feature and only the user's own limits apply. The API shows the plan and whether it is enforced.
6. **No Stripe SDK**: three form-encoded API calls (Checkout, portal, cancel on account deletion) and the signature check are small and tested; this avoids a large server dependency.
7. **Account deletion** cancels web subscriptions first and stops if that fails, so nobody keeps paying for a deleted account. Store subscriptions can only be cancelled by the user in the store (the UI says so).
8. **Mobile purchases** (RevenueCat SDK, paywall) are not built yet: they need the owner's store and RevenueCat accounts and a decision on store rules per region. The app shows the plan read-only and does not link to web checkout.

## Alternatives

- Plan stored on the profile: loses the history per provider and cannot combine web and store purchases.
- Granting on the checkout redirect: forgeable and racy; only webhooks are trusted.
- Stripe Entitlements API: ties the model to Stripe; store purchases would still need a second path.

## Consequences

- Billing can be switched on without a deploy, and off again.
- Prices live only in Stripe and the stores; plan caps in `PLANS` must be checked against `docs/COST_MODEL.md` before launch.
- Export format 8 adds `billing` (entitlements and the Stripe customer id; no card data is ever stored here).
