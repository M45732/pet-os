# 0027 Hosted Supabase is set up by a manual GitHub workflow

- Status: Accepted
- Date: 2026-12-26

## Context

The owner works mostly from a phone and should only create the project and enter a key. Dashboard settings are easy to forget and not reviewable. The Supabase account also holds unrelated projects.

## Decision

- Workflow "Supabase setup": manual start, `main` only. It applies the migrations with the Supabase CLI, runs `supabase/hosted/retention.sql`, sets auth and realtime through the Management API (`scripts/supabase-setup.mjs`) and runs a live test with two temporary users (`scripts/supabase-smoke.mjs`).
- One repository secret, `SUPABASE_ACCESS_TOKEN`: a token scoped to this project. No database password is stored; the CLI creates a temporary login role.
- The script refuses projects whose name does not contain "pet" or whose region is not in the EU.
- CI runs the same live test against the local Supabase stack, which closes the gap named in ADR 0013.

## Alternatives

- `supabase config push`: would also send local development values (site URL, provider stubs).
- Dashboard by hand: not repeatable, not reviewable.
- Migrations on every merge to `main`: too early; the owner decides when the hosted schema changes.

## Consequences

After a merge with new migrations, the workflow must be started again. The token expires and must then be replaced.
