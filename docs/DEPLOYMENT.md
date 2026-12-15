# Deployment

Nothing is deployed yet. Production deployments only after explicit owner approval (MASTER_PROMPT 29).

## Environments

Development (local), Staging, Production — separate Supabase projects, Vercel environments and app ids.

## Environment variables

| Variable                        | App          | Public | Purpose                                |
| ------------------------------- | ------------ | ------ | -------------------------------------- |
| `NEXT_PUBLIC_SUPABASE_URL`      | web          | yes    | Supabase project URL                   |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | web          | yes    | anon key (RLS applies)                 |
| `NEXT_PUBLIC_SITE_URL`          | web          | yes    | absolute site URL for auth redirects   |
| `SUPABASE_SERVICE_ROLE_KEY`     | web (server) | **no** | command functions and account deletion |
| `EXPO_PUBLIC_SUPABASE_URL`      | mobile       | yes    |                                        |
| `EXPO_PUBLIC_SUPABASE_ANON_KEY` | mobile       | yes    |                                        |
| `EXPO_PUBLIC_API_URL`           | mobile       | yes    | web app origin for `/api/v1`           |
| `API_CORS_ORIGINS`              | web (server) | no     | extra CORS origins, e.g. desktop dev   |
| `VITE_API_BASE_URL`             | desktop      | yes    | web app origin for `/api/v1` (build)   |
| `VITE_SUPABASE_URL`             | desktop      | yes    | (build time)                           |
| `VITE_SUPABASE_ANON_KEY`        | desktop      | yes    | (build time)                           |

Templates: `apps/web/.env.example`, `apps/mobile/.env.example`, `apps/desktop/.env.example`.

## Targets

| Target   | How (planned)                                                                                                             |
| -------- | ------------------------------------------------------------------------------------------------------------------------- |
| Vercel   | project root `apps/web`, install `pnpm install --frozen-lockfile`, build `pnpm build`; functions region EU (O-9)          |
| Supabase | `supabase link` + `supabase db push` from CI after approval; EU region                                                    |
| Expo EAS | from phase 6                                                                                                              |
| Desktop  | CI builds an unsigned NSIS installer on Windows (artefact `desktop-windows`); signing and auto-update for production only |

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

## Realtime

Pet broadcasts use private channels (ADR 0004). In the hosted project, disable public channel access in the Realtime settings (check the current setting name in the dashboard), so only channels authorised by the `realtime.messages` policy can be joined.
