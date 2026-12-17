# Testing

## Commands

| Command                                           | What                                                                                                          |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `pnpm test:all`                                   | every mandatory local suite: format, lint, typecheck, coverage, cycles, DB tests (skipped without PostgreSQL) |
| `pnpm test`                                       | Vitest unit tests (packages, web handlers, mobile pure modules, `tests/`)                                     |
| `pnpm test:coverage`                              | same with coverage and the core thresholds (CI)                                                               |
| `pnpm typecheck`                                  | `tsc --noEmit` in every workspace                                                                             |
| `pnpm lint`                                       | ESLint (incl. framework-free rule for `packages/core` and `packages/protocol`)                                |
| `pnpm check:cycles`                               | madge circular dependency check                                                                               |
| `pnpm db:test`                                    | applies migrations to a throwaway PostgreSQL and runs `supabase/tests/*.sql` (ADR 0013)                       |
| `pnpm --filter @pet-agent/mobile bundle:check`    | Metro bundle for iOS and Android                                                                              |
| `pnpm --filter @pet-agent/mobile run expo:doctor` | expo-doctor (needs network access to Expo's API)                                                              |

`pnpm db:test` needs `psql` and a PostgreSQL server (`PGHOST`, `PGPORT`, `PGUSER`, `PGPASSWORD`; default `postgres@localhost:5432`). Example with Docker: `docker run --rm -e POSTGRES_PASSWORD=postgres -p 5432:5432 postgres:17`, then `PGPASSWORD=postgres pnpm db:test`.

## Test-first workflow (MASTER_PROMPT 0.8)

1. Write the acceptance criteria of the issue as tests (`describe`/`it`, given/when/then) and run them: they must fail.
2. Implement until they pass. Refactor with the tests green.
3. Bug fixes start with a test that reproduces the bug; its failing output goes into the PR description.
4. UI and spikes: tests right after, before the PR.
5. `pnpm test:all` before every push.

## Test levels

| Level       | Tool                                          | Status                                       |
| ----------- | --------------------------------------------- | -------------------------------------------- |
| Unit        | Vitest, fast-check                            | in use                                       |
| Lint rules  | Vitest + ESLint API (`tests/lint`)            | in use (determinism rule)                    |
| Integration | SQL suites on PostgreSQL (`pnpm db:test`)     | in use                                       |
| Components  | Testing Library (web, React Native)           | planned (P4-00 part 2)                       |
| Contract    | shared Zod schemas in `packages/protocol`     | implicit via schema tests; explicit from 5b  |
| End-to-end  | Playwright (web), Maestro (mobile)            | planned (P4-00 part 2, needs local Supabase) |
| AI evals    | separate suite, outside the mandatory CI path | planned (phase 5)                            |

## Coverage thresholds

Enforced in `vitest.config.ts` for core packages only (target 90 % lines and branches):

| Package             | Lines | Branches | Measured 2026-12-17 (lines / branches) |
| ------------------- | ----- | -------- | -------------------------------------- |
| `packages/core`     | 90    | 90       | 96.3 / 90.9                            |
| `packages/protocol` | 90    | 66       | 97.0 / 66.7 — raise to 90 in later PRs |

## Determinism rule

ESLint forbids `Date.now()`, `new Date()` without arguments, `Math.random()` and `randomUUID()` in `packages/core` and `packages/protocol` (tests and `shared/clock.ts` excepted). Inject a clock, random source or ID generator instead. Covered by `tests/lint/determinism.test.ts`.

## MVP acceptance criteria → tests

| #   | Criterion                               | Tests (status)                                                                                        |
| --- | --------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| 1   | Account creation                        | sign-up trigger in `supabase/tests/10_phase1_rls.sql`; E2E planned (P4-00 part 2)                     |
| 2   | Hatch from an egg                       | `packages/core/src/life/life.test.ts` (actions), `apps/web/src/lib/api/pet-handlers.test.ts`          |
| 3   | Persistent life state                   | `supabase/tests/20_phase2_pets.sql`, `pet-handlers.test.ts` (version, replay)                         |
| 4   | Shown on web, Windows, mobile           | builds only (web build, mobile bundles, Windows CI build); E2E planned (P4-00 part 2)                 |
| 5   | Same state on several clients           | realtime topic tests in `20_phase2_pets.sql`; multi-client E2E planned (phase 4)                      |
| 6   | Lives on with all clients closed (72 h) | `life.test.ts` → "absence (MVP criterion 6)"                                                          |
| 7   | Sleep, feed, play, needs                | `life.test.ts` (actions, properties), `pet-handlers.test.ts`                                          |
| 8   | Primary body switches between devices   | planned (phase 4, simulated clock)                                                                    |
| 9   | Talk to the pet                         | planned (phase 5)                                                                                     |
| 10  | Memories: store, view, correct, delete  | planned (phase 5)                                                                                     |
| 11  | Background task survives restart        | planned (phase 5)                                                                                     |
| 12  | Approve or reject agent actions         | planned (phase 5)                                                                                     |
| 13  | Manage and revoke devices, runtimes     | planned (phases 4, 5b)                                                                                |
| 14  | Tenant isolation                        | `10_phase1_rls.sql`, `20_phase2_pets.sql` (two users); API/worker/runner parts planned (phases 5, 5b) |
| 15  | AI costs limited and visible            | planned (phase 5)                                                                                     |
| 16  | Alive without AI calls                  | `life.test.ts` (deterministic simulation, no model)                                                   |
| 17  | Account deletion and export             | cascade tests in both SQL suites, `apps/web/src/lib/api/handlers.test.ts`, `core.test.ts` (export)    |
| 18  | BYOK                                    | planned (phase 5)                                                                                     |
| 19  | Personal runner pair, run, revoke       | planned (phase 5b)                                                                                    |
| 20  | Policy registry blocks providers        | planned (phase 5)                                                                                     |
| 21  | Kill switch                             | planned (phases 5, 5b)                                                                                |
| 22  | AI disclosure and crisis path           | planned (phase 5)                                                                                     |

## Manual protocol: sign-up and account (local Supabase)

1. `supabase start` (Docker), copy URL and anon/service keys into `apps/web/.env.local`.
2. `pnpm dev`, open http://localhost:3000/login, enter an e-mail.
3. Read the code in Inbucket/Mailpit (URL printed by `supabase start`), enter it.
4. On `/account`: change display name, birth year 1990 → "Saved"; birth year 2015 → age error.
5. Export → JSON contains profile and audit entries.
6. Delete → redirected to `/`; the user is gone from `auth.users`.
   Status: not yet executed (no Docker in the agent environment) — see PROGRESS blockers.
