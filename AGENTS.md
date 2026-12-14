# AGENTS.md

Rules for coding agents and humans working in this repo. Keep short and current.

## Before you start

1. Read `docs/PROGRESS.md`, this file, and the ADR index `docs/adr/README.md`.
2. The binding plan is `docs/MASTER_PROMPT.md`. MUST = mandatory, SOLL = default (deviation via ADR), KANN = do not build yet.

## Conventions

- Code, identifiers, comments, commits, PRs, ADRs: English. Product docs: German and English. UI text only via i18n.
- Conventional Commits. Feature branches; one feature per PR; never merge to `main` yourself.
- TypeScript strict. Zod for every external input.
- `packages/core` stays framework-free (no React, Expo, Next.js, Tauri, Supabase).
- Writes are commands (ADR 0010); never add client write policies to authoritative tables.
- Every new table: RLS + two-user SQL test + export + deletion in the same PR.
- Every reversible architecture decision: new ADR.

## Do not

- Commit secrets, real `.env` files, personal data.
- Create paid accounts or plans, deploy to production, release, or change other repositories.
- Use third-party characters, art, sounds or trademarks.
- Mark anything done that is not implemented and tested; invent test results or versions.

## Where things live

| Path                                    | What                                                                                              |
| --------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `docs/`                                 | plan, architecture, ADRs, issues, research                                                        |
| `docs/PROGRESS.md`                      | status, blockers, next steps (update at end of every session)                                     |
| `apps/web`                              | Next.js: pages, API route handlers (`src/app/api/v1`), handler logic in `src/lib/api/handlers.ts` |
| `apps/mobile`                           | Expo Router app (`app/` screens, `src/lib`)                                                       |
| `packages/protocol`                     | Zod schemas for API, commands, events                                                             |
| `packages/core`                         | framework-free domain logic, engines as modules                                                   |
| `packages/i18n`                         | de/en catalogues + translator                                                                     |
| `packages/database`                     | DB types (hand-written, checked against migrations)                                               |
| `packages/api-client`                   | typed fetch client                                                                                |
| `supabase/migrations`, `supabase/tests` | SQL schema and RLS tests                                                                          |

## Commands

Node 26 (`.nvmrc`), pnpm 10 (`packageManager`).

- `pnpm install` · `pnpm dev` (web) · `pnpm --filter @pet-agent/mobile start`
- `pnpm check` = format check, lint, typecheck, unit tests, cycle check
- `pnpm db:test` (needs PostgreSQL, see `docs/TESTING.md`) · `pnpm build`
- After adding a dependency used by several workspaces, put its version in the `catalog:` of `pnpm-workspace.yaml`.
- Mobile native dependency versions follow Expo SDK 58 (`bundledNativeModules.json`).
