# Deployment

Nothing is deployed yet. Production deployments only after explicit owner approval (MASTER_PROMPT 29).

## Environments

Development (local), Staging, Production — separate Supabase projects, Vercel environments and app ids.

## Environment variables

| Variable                                           | App          | Public | Purpose                                                                                            |
| -------------------------------------------------- | ------------ | ------ | -------------------------------------------------------------------------------------------------- |
| `NEXT_PUBLIC_SUPABASE_URL`                         | web          | yes    | Supabase project URL                                                                               |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY`                    | web          | yes    | anon key (RLS applies)                                                                             |
| `NEXT_PUBLIC_SITE_URL`                             | web          | yes    | absolute site URL for auth redirects                                                               |
| `SUPABASE_SERVICE_ROLE_KEY`                        | web (server) | **no** | command functions and account deletion                                                             |
| `EXPO_PUBLIC_SUPABASE_URL`                         | mobile       | yes    |                                                                                                    |
| `EXPO_PUBLIC_SUPABASE_ANON_KEY`                    | mobile       | yes    |                                                                                                    |
| `EXPO_PUBLIC_API_URL`                              | mobile       | yes    | web app origin for `/api/v1`                                                                       |
| `API_CORS_ORIGINS`                                 | web (server) | no     | extra CORS origins, e.g. desktop dev                                                               |
| `VITE_API_BASE_URL`                                | desktop      | yes    | web app origin for `/api/v1` (build)                                                               |
| `VITE_SUPABASE_URL`                                | desktop      | yes    | (build time)                                                                                       |
| `VITE_SUPABASE_ANON_KEY`                           | desktop      | yes    | (build time)                                                                                       |
| `DEPLOYMENT_ENV`                                   | web, worker  | no     | `development`, `test`, `staging` or `production`; selects the provider config                      |
| `CREDENTIALS_KEK`                                  | web, worker  | **no** | base64 32-byte key-encryption key for BYOK (ADR 0008)                                              |
| `CREDENTIALS_KEK_ID`                               | web, worker  | no     | id of that KEK, stored with each wrapped key                                                       |
| `CREDENTIALS_KEK_PREVIOUS`(`_ID`)                  | worker       | **no** | previous KEK during rotation (decrypt only)                                                        |
| `SUPABASE_URL`                                     | worker       | no     | project URL                                                                                        |
| `SUPABASE_SERVICE_ROLE_KEY`                        | worker       | **no** | the worker only calls service-role functions                                                       |
| `AI_MANAGED_PROVIDER`                              | worker       | no     | `openrouter` (staging, production) or `stub` (development, test only)                              |
| `AI_MANAGED_MODEL`                                 | worker       | no     | default `openai/gpt-4o-mini`                                                                       |
| `AI_MANAGED_PRICE_IN_PER_MTOK` / `_OUT_PER_MTOK`   | worker       | no     | USD per million tokens; required for managed use (`docs/COST_MODEL.md`)                            |
| `OPENROUTER_API_KEY`                               | worker       | **no** | platform key for managed AI                                                                        |
| `WORKER_ID`, `WORKER_CONCURRENCY`                  | worker       | no     | lease owner name; parallel tasks (default 4)                                                       |
| `APP_URL`                                          | web, worker  | no     | public base URL for OAuth redirect URIs (web falls back to `NEXT_PUBLIC_SITE_URL`)                 |
| `GOOGLE_OAUTH_CLIENT_ID`(`_SECRET`)                | web, worker  | **no** | Google Calendar integration (ADR 0020); unset = not offered                                        |
| `MICROSOFT_OAUTH_CLIENT_ID`(`_SECRET`)             | web, worker  | **no** | Outlook mail integration (ADR 0020); unset = not offered                                           |
| `MCP_SERVERS`                                      | worker       | no     | experimental, not wired for users (ADR 0019); JSON list of MCP servers                             |
| `RUNNER_SIGNING_KEY`                               | web (server) | **no** | Ed25519 key (PKCS#8, base64url) that signs runner tasks; `pnpm runner:keygen`; unset = runners off |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`       | web (server) | **no** | Stripe Checkout, portal and webhook (ADR 0023); unset = no web checkout                            |
| `STRIPE_PRICE_COMPANION`, `STRIPE_PRICE_AGENT_PRO` | web (server) | no     | Stripe price ids per plan                                                                          |
| `REVENUECAT_WEBHOOK_AUTH`                          | web (server) | **no** | Authorization header value of the RevenueCat webhook                                               |
| `REVENUECAT_ENTITLEMENT_COMPANION`, `…_AGENT_PRO`  | web (server) | no     | RevenueCat entitlement ids per plan                                                                |
| `NEXT_PUBLIC_APP_VERSION`                          | web          | yes    | version reported by `/api/health` (falls back to `VERCEL_GIT_COMMIT_SHA`)                          |
| `PET_RUNNER_*`                                     | runner       | no     | on the user's machine only, see `docs/SELF_HOSTING.md`                                             |

Templates: `apps/web/.env.example`, `apps/mobile/.env.example`, `apps/desktop/.env.example`.

## Targets

| Target   | How (planned)                                                                                                                                        |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Vercel   | project root `apps/web`, install `pnpm install --frozen-lockfile`, build `pnpm build`; functions region EU (O-9)                                     |
| Supabase | `supabase link` + `supabase db push` from CI after approval; EU region                                                                               |
| Worker   | Railway (EU), `apps/worker/Dockerfile` (build from the repo root); one replica is enough for the MVP, more replicas are safe (`SKIP LOCKED`, leases) |
| Expo EAS | from phase 6                                                                                                                                         |
| Desktop  | CI builds an unsigned NSIS installer on Windows (artefact `desktop-windows`); signing and auto-update for production only                            |

## Supabase Auth settings (hosted)

E-mail OTP enabled with 6 digits; e-mail template must include `{{ .Token }}`. Redirect URLs: site URL `/auth/callback` and `petagent://auth/callback`.

## Data retention jobs

`command_requests` rows expire after 24 hours. Every command function removes the caller's expired rows and a bounded batch of other expired rows, so retention holds without a scheduler. For a strict sweep in quiet periods, enable `pg_cron` (free on Supabase) and schedule:

```sql
select cron.schedule('purge-command-requests', '17 * * * *',
  $$select public.app_purge_expired_command_requests()$$);
```

Events and activities follow the same pattern (`docs/PRIVACY.md`): pet commands delete a bounded batch of expired events and the pet's activities older than 12 months. Optional sweep:

```sql
select cron.schedule('purge-events', '23 3 * * *', $$select public.app_purge_old_events()$$);
```

Social retention (phase 10) runs in the agent worker every 15 minutes (`app_purge_social`: visits after 90 days, resolved reports after 12 months, friend-request attempts after 2 days), so the worker must be deployed when social features are used.

## Billing (phase 9, ADR 0023)

Billing is built but **off**. Nothing is charged and no plan limits apply until the owner sets `update public.billing_config set enforce = true;` after the launch decision (plan 27). Before that: Stripe account in test mode, products/prices for Companion and Agent Pro, webhook endpoint for `customer.subscription.created|updated|deleted`, customer portal enabled; RevenueCat project with entitlements and the webhook Authorization header; App Store / Play subscriptions. None of these accounts exist yet (owner task, paid or contract-bound). Optional sweep: `select cron.schedule('purge-billing-events', '41 4 * * *', $$select public.app_purge_billing_events()$$);`

## Monitoring

See `docs/MONITORING.md`: `GET /api/health` for uptime checks, `app_ops_overview()` for queue and cost alerts.

## Worker

`pnpm --filter @pet-agent/worker build` bundles `apps/worker/dist/main.js` (esbuild). Start: `node apps/worker/dist/main.js`. It refuses to start when staging or production would use the `stub` provider; managed calls without configured pricing are refused per task. Stop with `SIGTERM`: running tasks finish or their leases expire and another worker resumes them. System-wide kill switch without deploy: `select public.app_set_system_kill_switch('agent', true, 'reason');` with the service role.

## Realtime

Pet broadcasts use private channels (ADR 0004). In the hosted project, disable public channel access in the Realtime settings (check the current setting name in the dashboard), so only channels authorised by the `realtime.messages` policy can be joined.
