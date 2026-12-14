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

Templates: `apps/web/.env.example`, `apps/mobile/.env.example`.

## Targets

| Target   | How (planned)                                                                                                    |
| -------- | ---------------------------------------------------------------------------------------------------------------- |
| Vercel   | project root `apps/web`, install `pnpm install --frozen-lockfile`, build `pnpm build`; functions region EU (O-9) |
| Supabase | `supabase link` + `supabase db push` from CI after approval; EU region                                           |
| Expo EAS | from phase 6                                                                                                     |

## Supabase Auth settings (hosted)

E-mail OTP enabled with 6 digits; e-mail template must include `{{ .Token }}`. Redirect URLs: site URL `/auth/callback` and `petagent://auth/callback`.
