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

| Path                                    | What                                                                                                                                                                 |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `docs/`                                 | plan, architecture, ADRs, issues, research                                                                                                                           |
| `docs/PROGRESS.md`                      | status, blockers, next steps (update at end of every session)                                                                                                        |
| `apps/web`                              | Next.js: pages, API route handlers (`src/app/api/v1`), handler logic in `src/lib/api/handlers.ts`                                                                    |
| `apps/mobile`                           | Expo Router app (`app/` screens, `src/lib`, `src/widgets`, local module `modules/pet-system`, ADR 0018)                                                              |
| `apps/desktop`                          | Tauri 2 app (ADR 0015): `src/pet` hub window, `src/panel`, `src/lib`, Rust in `src-tauri`                                                                            |
| `packages/protocol`                     | Zod schemas for API, commands, events                                                                                                                                |
| `packages/core`                         | framework-free domain logic, engines as modules (`evolution/`: stages, adventures, achievements, `docs/EVOLUTION.md`)                                                |
| `packages/i18n`                         | de/en catalogues + translator                                                                                                                                        |
| `packages/database`                     | DB types (hand-written, checked against migrations)                                                                                                                  |
| `packages/api-client`                   | typed fetch client                                                                                                                                                   |
| `packages/chat-ui`                      | chat of all apps on assistant-ui: sync with the server, runtime, the thread for web and desktop (ADR 0038)                                                           |
| `packages/settings-ui`                  | pages for AI, memories, skills, devices, account, shared by web and desktop (ADR 0039)                                                                               |
| `packages/agent`                        | server-only AI execution: provider adapters, BYOK crypto, task processing, worker loop (ADR 0017), tools, integrations, MCP (ADR 0019/0020)                          |
| `apps/worker`                           | Node worker process for AI tasks (esbuild bundle, Dockerfile), `docs/AGENT_ENGINE.md`                                                                                |
| `packages/device-sdk`                   | SDK and simulator `pet-body-sim` for physical pet bodies (ADR 0025), `docs/PHYSICAL_BODIES.md`                                                                       |
| `apps/runner`                           | Personal Runner CLI `pet-runner` (ADR 0009), `docs/PERSONAL_RUNTIME.md`, `docs/SELF_HOSTING.md`                                                                      |
| `packages/pet-assets`, `assets/pets`    | animation manifests + SVG frames + stage parts, item art in `assets/items` (generated by `scripts/generate-pet-assets.mjs`, ADR 0022), sprite player, `composeFrame` |
| `supabase/migrations`, `supabase/tests` | SQL schema and RLS tests                                                                                                                                             |

## Commands

Node 26 (`.nvmrc`), pnpm 10 (`packageManager`).

- `pnpm install` · `pnpm dev` (web) · `pnpm --filter @pet-agent/mobile start`
- `pnpm check` = format check, lint, typecheck, unit tests, cycle check
- `pnpm db:test` (needs PostgreSQL, see `docs/TESTING.md`) · `pnpm db:integration` (API handlers against real SQL) · `pnpm db:load` (load test) · `pnpm build`
- Desktop: `pnpm --filter @pet-agent/desktop tauri:dev` (needs Rust; on Linux the WebKitGTK dev packages), `cargo test` in `apps/desktop/src-tauri`, `pnpm --filter @pet-agent/desktop tauri build`; `--demo` runs without backend.
- Social (ADR 0024): only the pet card crosses between users; never expose memories, chat, agent context, presence or profile data to friends; no free text between users without a new ADR.
- Billing (ADR 0023): entitlements change only through `app_billing_apply` from verified webhooks; never trust a client for the plan; `billing_config.enforce` stays off until the owner switches it.
- `pnpm assets:generate` after changing pet art; `pnpm assets:check` verifies generated files are current.
- After adding a dependency used by several workspaces, put its version in the `catalog:` of `pnpm-workspace.yaml`.
- Mobile native dependency versions follow Expo SDK 58 (`bundledNativeModules.json`).
