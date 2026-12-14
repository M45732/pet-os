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
| Path | What |
|---|---|
| `docs/` | plan, architecture, ADRs, issues, research |
| `docs/PROGRESS.md` | status, blockers, next steps (update at end of every session) |

Commands are added here when the monorepo exists (phase 1).
