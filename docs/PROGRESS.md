# Progress

Last update: 2026-12-14 (session 1).

## Phase status

| Phase                       | Status                                                          |
| --------------------------- | --------------------------------------------------------------- |
| 0 Research and architecture | documents and ADRs done, in review (PR #1); follow-ups P0-04…08 |
| 1 SaaS foundation           | implemented and tested locally (PR #2); hosted Supabase pending |
| 2–11                        | not started                                                     |

## Done in phase 1 (commands actually run, Node 26.15.0, pnpm 10.28.0)

| Area                                                                                                                                 | Result                                                                                                        | Command                                                          |
| ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| Monorepo (pnpm workspaces + catalog), ESLint, Prettier, Vitest, madge                                                                | green                                                                                                         | `pnpm check` (format, lint, typecheck, 52 unit tests, no cycles) |
| `packages/protocol`, `core`, `i18n`, `database`, `api-client`                                                                        | unit-tested                                                                                                   | `pnpm test`                                                      |
| Supabase migration: `profiles`, `privacy_preferences`, `audit_logs`, `command_requests`, sign-up trigger, command functions          | 38 SQL assertions green on PostgreSQL 16 with two users                                                       | `pnpm db:test`                                                   |
| Web (Next.js 16): landing, e-mail OTP login, account (profile, export, deletion), `/api/v1/me*`, dark/light, de/en, security headers | build green; smoke test without Supabase: `/` 200 (de via Accept-Language), `/api/v1/me` 503 "not configured" | `pnpm build`, `next start` + curl                                |
| Mobile (Expo SDK 58, Expo Router): landing, OTP login, account (profile, export via share sheet, deletion), Secure Store sessions    | typecheck green; iOS + Android bundles built                                                                  | `pnpm --filter @pet-agent/mobile typecheck`, `… bundle:check`    |
| CI workflow: quality, database (postgres:17 service), mobile, gitleaks; Dependabot                                                   | written, first run on PR #2                                                                                   | –                                                                |

## Not done / partially done

- expo-doctor: 18/20 checks pass locally; the 2 failing checks need network access to `exp.host` and React Native Directory, which the agent sandbox blocks. CI runs it with network.
- Manual sign-up protocol (`docs/TESTING.md`) not executed: no Docker for `supabase start` in the agent environment.
- DB types are hand-written (checked against migrations by `schema.test.ts`); generation with `supabase gen types` once the CLI stack runs in CI.
- Google/Apple sign-in only prepared (config disabled).
- Rate limiting is per instance (in-memory).
- Branch protection for `main` not set (needs owner).

## Blockers

| What is missing                                            | For                                   | Who provides it                                |
| ---------------------------------------------------------- | ------------------------------------- | ---------------------------------------------- |
| Owner decisions O-1, O-3 … O-9 (+ pnpm, product name)      | defaults in use, see PR #1            | project owner                                  |
| Supabase project (EU) with URL, anon key, service-role key | hosted auth, staging, manual protocol | project owner (no paid plan created by agents) |
| Google / Apple OAuth clients                               | social login                          | project owner                                  |
| Repo admin action: protect `main`, require CI              | P1-10                                 | project owner                                  |
| Vercel project (EU functions)                              | preview deployments                   | project owner                                  |

## Next steps

1. Owner reviews PR #1 (decisions) and PR #2.
2. Create Supabase project, run manual protocol, enable CI secrets if needed.
3. Phase 2: life engine (`simulate`, property tests), pet tables + outbox, hatch/feed/play/sleep commands, realtime broadcast, first species assets.
