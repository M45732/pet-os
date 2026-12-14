# Reference projects

Read-only analysis on 2026-12-14. No commits, branches, issues, PRs, forks or comments were made in these repositories. No credentials, data or project-specific business logic were copied.

## 5 Elements — `M45732/5-elements-test` @ `df281ad5dd31436e738f4e761a475eb2659e53a0`

| Topic               | Finding                                                                                                                                                            | Use for pet-agent                                                               |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------- |
| Repo structure      | Next.js app at repo root, `apps/mobile` (Expo), `packages/core`, `packages/api-client`, `supabase/`                                                                | adopt split into `core` and `api-client`; put web in `apps/web` instead of root |
| Monorepo tooling    | npm workspaces (`packages/*`); mobile has its own install and lockfile, linked with `file:`; tsconfig `paths` point shared imports at the app's own `node_modules` | not adopted: pnpm workspaces with mobile as member (ADR 0002)                   |
| Shared TS packages  | source-only packages (`main: ./src/index.ts`), sub-path exports, "no React/Next/DOM/Supabase in core" rule                                                         | adopted (pattern, no code)                                                      |
| Next.js             | App Router, Next 16, `proxy.ts`                                                                                                                                    | adopted                                                                         |
| Expo                | SDK 58, Expo Router, Secure Store, Apple Authentication, localization, splash; privacy manifest in `app.json`; blocked Android permissions                         | adopted pattern; own app ids                                                    |
| Supabase Auth       | supabase-js + `@supabase/ssr`                                                                                                                                      | adopted                                                                         |
| API client          | typed fetch client shared with mobile                                                                                                                              | adopted pattern                                                                 |
| Stripe / RevenueCat | present                                                                                                                                                            | not used before phase 9                                                         |
| Assistant UI        | `@assistant-ui/react(-native)`                                                                                                                                     | candidate for chat UI in phase 5 (licence to check)                             |
| EAS                 | manual `workflow_dispatch` build workflow; secrets documented in workflow header                                                                                   | adopt in phase 6                                                                |
| CI                  | lint, typecheck, coverage, build, `audit-ci`; separate mobile job with typecheck + `expo export` bundle check                                                      | adopted (bundle check idea)                                                     |
| Security checks     | `audit-ci` config                                                                                                                                                  | replaced by `pnpm audit` + gitleaks                                             |
| Tests               | Vitest; SQL tests on plain PostgreSQL 16 with `bootstrap_local_stubs.sql` (auth schema, roles)                                                                     | adopted pattern (ADR 0013), file rewritten for our schema                       |
| i18n                | inside `packages/core/i18n`                                                                                                                                        | separate `packages/i18n` (ADR 0011)                                             |
| Release             | `CHANGELOG.md`, `scripts/bump-version.ts`                                                                                                                          | Changelog adopted; bump script later                                            |

Adopted components (code): none copied verbatim. The SQL stub file `supabase/tests/00_bootstrap_stubs.sql` is our own file following the same idea (adapted: yes).

## Hofkost — `M45732/Hofkost` @ `79cb265451f26464eac76049a71f778d2d561ea9`

| Topic      | Finding                                              | Use for pet-agent                      |
| ---------- | ---------------------------------------------------- | -------------------------------------- |
| Structure  | single Next.js app (`src/`), separate `mobile/`      | –                                      |
| DB access  | Prisma 7 with `@prisma/adapter-pg`                   | not adopted (ADR 0003)                 |
| Quality    | Prettier + ESLint, `prepr:check`, `audit-ci`, Vitest | Prettier and pre-PR check adopted      |
| Monitoring | Sentry configs for client/server/edge                | adapter approach adopted, Sentry later |
| Docs       | `AGENTS.md`, `CONTRIBUTING.md`, `CHANGELOG.md`       | `AGENTS.md` adopted                    |

Not yet analysed in depth (follow-up issue): Google/Apple login implementation, RevenueCat entitlement sync, release management.
