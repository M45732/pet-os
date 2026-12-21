# Testing

## Commands

| Command                                           | What                                                                                                                                                                                     |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm test`                                       | Vitest unit tests (packages, web handlers, mobile pure modules)                                                                                                                          |
| `pnpm test:coverage`                              | same with coverage (CI)                                                                                                                                                                  |
| `pnpm typecheck`                                  | `tsc --noEmit` in every workspace                                                                                                                                                        |
| `pnpm lint`                                       | ESLint (incl. framework-free rule for `packages/core` and `packages/protocol`)                                                                                                           |
| `pnpm check:cycles`                               | madge circular dependency check                                                                                                                                                          |
| `pnpm db:integration`                             | applies migrations to a throwaway PostgreSQL and runs `apps/web/src/lib/api/*.pg.test.ts` and `packages/agent/src/*.pg.test.ts` (API handlers and worker against the real SQL functions) |
| `pnpm db:test`                                    | applies migrations to a throwaway PostgreSQL and runs `supabase/tests/*.sql` (ADR 0013)                                                                                                  |
| `pnpm --filter @pet-agent/mobile bundle:check`    | Metro bundle for iOS and Android                                                                                                                                                         |
| `pnpm --filter @pet-agent/mobile run expo:doctor` | expo-doctor (needs network access to Expo's API)                                                                                                                                         |

`pnpm db:test` needs `psql` and a PostgreSQL server (`PGHOST`, `PGPORT`, `PGUSER`, `PGPASSWORD`; default `postgres@localhost:5432`). Example with Docker: `docker run --rm -e POSTGRES_PASSWORD=postgres -p 5432:5432 postgres:17`, then `PGPASSWORD=postgres pnpm db:test`.

## MVP acceptance criteria → evidence

| #      | Criterion                        | Evidence (status)                                                                                                                                                        |
| ------ | -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1      | Account creation                 | sign-up trigger test in `supabase/tests/10_phase1_rls.sql`; manual protocol below (phase 1)                                                                              |
| 14     | Tenant isolation (RLS part)      | `supabase/tests/10_phase1_rls.sql` (two users, read/write/RPC denial)                                                                                                    |
| 17     | Account deletion and export      | SQL cascade tests + `apps/web/src/lib/api/handlers.test.ts`                                                                                                              |
| 5      | Same state on all clients        | realtime hints for pet and presence (`supabase/tests/20_phase2_pets.sql`, `40_phase4_devices.sql`); clients refetch on hint and reconnect (phases 2–4)                   |
| 8      | Primary body, auto + manual      | `packages/core/src/presence/presence.test.ts` (simulated clock, property test), `apps/web/src/lib/api/device-handlers.test.ts`, `device-handlers.pg.test.ts` (phase 4)   |
| 13     | Devices manageable/revocable     | `supabase/tests/40_phase4_devices.sql` (update, unpair deletes device and auth session), handler tests; runtimes follow in phase 5b                                      |
| 9      | Talk to the pet                  | `apps/web/src/lib/api/ai-handlers.test.ts` (chat API), `packages/agent/src/agent.test.ts` (task processing with stub provider), SQL `50_phase5_ai.sql` (phase 5)         |
| 10     | Memories: view, fix, delete      | `ai.test.ts` (rule check: secrets, cards, IBAN, sensitive), handler tests, SQL tests (RLS, history without content, retention purge) (phase 5)                           |
| 11     | Background task survives restart | `packages/agent/src/worker.pg.test.ts` (worker crashes mid-task, lease expires, second worker completes it) and SQL claim/lease tests (phase 5)                          |
| 12     | Approve or reject actions        | memory proposals → `memory.save` approvals: SQL tests (decide once, expiry), handler tests, `agent.test.ts` (re-check on approval) (phase 5)                             |
| 14     | Tenant isolation (worker)        | `50_phase5_ai.sql` (users G and H: select-own, no client writes, functions refuse foreign ids), `app_task_context` scoped to one user and pet (phase 5)                  |
| 15     | AI costs limited, visible        | `ai.test.ts` (budget, worst case), `agent.test.ts` (refused before the call, `max(computed, reported)`), usage API test, `/ai` usage card (phase 5)                      |
| 18     | BYOK                             | `agent.test.ts` (AES-256-GCM, AAD binding, KEK rotation), SQL (no client grants on `provider_credentials`), handler tests (key never returned, only `keyHint`) (phase 5) |
| 20     | Registry blocks providers        | `ai.test.ts` (default deny, staging/production only approved, overrides only disable, restricted only where allowed) (phase 5)                                           |
| 21     | Kill switches                    | SQL (claim skips killed users and system switch, `agent` cancels tasks and approvals), handler test, `agent.test.ts` (re-check before the call) (phase 5)                |
| 22     | AI disclosure, crisis path       | `ai.test.ts` (crisis DE/EN, resources per region, disclosure, output filter), chat handler test (crisis reply without task) (phase 5)                                    |
| others | –                                | from their phases                                                                                                                                                        |

## Manual protocol: sign-up and account (local Supabase)

1. `supabase start` (Docker), copy URL and anon/service keys into `apps/web/.env.local`.
2. `pnpm dev`, open http://localhost:3000/login, enter an e-mail.
3. Read the code in Inbucket/Mailpit (URL printed by `supabase start`), enter it.
4. On `/account`: change display name, birth year 1990 → "Saved"; birth year 2015 → age error.
5. Export → JSON contains profile and audit entries.
6. Delete → redirected to `/`; the user is gone from `auth.users`.
   Status: not yet executed (no Docker in the agent environment) — see PROGRESS blockers.
