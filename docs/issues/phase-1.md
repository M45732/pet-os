# Phase 1 – SaaS foundation

### P1-01 Monorepo and tooling
- **Goal:** pnpm workspace with shared TS config, ESLint, Prettier, Vitest, cycle check.
- **Requirements:** ADR 0002, 0012; Node LTS pinned; `packages/core` framework-free (lint rule).
- **Acceptance:** `pnpm install && pnpm lint && pnpm typecheck && pnpm test` green.
- **Dependencies:** –  **Security:** lockfile, `onlyBuiltDependencies`.  **Tests:** CI.  **Phase:** 1

### P1-02 Shared packages: protocol, core, i18n, database, api-client
- **Goal:** first versions with Zod command/event envelopes, Result/ID/Clock types, de/en catalogues, DB types, typed API client.
- **Acceptance:** unit tests for schemas, translator key parity, api-client error handling.  **Phase:** 1

### P1-03 Supabase schema phase 1 + RLS
- **Goal:** `profiles`, `privacy_preferences`, `audit_logs`, `command_requests`; trigger creating a profile on sign-up.
- **Requirements:** RLS default deny, select-own only; no client write policies.
- **Acceptance:** SQL tests with two users prove no cross-tenant read/write.
- **Security:** `security definer` with fixed `search_path`.  **Tests:** `scripts/db-test.sh` in CI.  **Phase:** 1

### P1-04 Web app: auth (e-mail OTP), landing, account
- **Goal:** Next.js app with landing, login (OTP code), account page (profile, export, delete), dark/light mode, de/en.
- **Acceptance:** build green; login flow documented for local Supabase.  **Security:** cookies via `@supabase/ssr`, CSP headers.  **Phase:** 1

### P1-05 Web API: profile command, export, deletion
- **Goal:** `GET /api/v1/me`, `PATCH /api/v1/me/profile` (idempotent command), `GET /api/v1/me/export`, `DELETE /api/v1/me`.
- **Acceptance:** route handler unit tests with mocked Supabase; Zod validation; audit entries.  **Phase:** 1

### P1-06 Mobile app: auth and profile
- **Goal:** Expo Router app: login (OTP), profile, export (share sheet), delete account, de/en, dark/light.
- **Acceptance:** typecheck and `expo-doctor` green; simulator start documented.  **Security:** tokens in Secure Store.  **Phase:** 1

### P1-07 Google and Apple sign-in (prepared)
- **Goal:** config and UI hooks prepared; enabled once OAuth clients exist.
- **Dependencies:** owner creates OAuth clients (blocker).  **Phase:** 1

### P1-08 CI/CD
- **Goal:** GitHub Actions: install, lint, typecheck, unit tests, DB tests (postgres service), web build, mobile typecheck + doctor, gitleaks, audit, cycle check; Dependabot.
- **Acceptance:** CI green on PR 2.  **Phase:** 1

### P1-09 Docs for phase 1
- **Goal:** `docs/API.md`, `docs/TESTING.md` (criterion → test mapping), `docs/DEPLOYMENT.md` (env vars).  **Phase:** 1

### P1-10 Protect `main`
- **Goal:** branch protection with required CI. **Dependencies:** owner rights (blocker if missing).  **Phase:** 1
