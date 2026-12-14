# 0013 RLS tests on plain PostgreSQL with Supabase stubs

- Status: Accepted
- Date: 2026-12-14

## Context

RLS must be tested with at least two users for every tenant table. The full local Supabase stack needs Docker, which is not always available (e.g. in agent sandboxes).

## Decision

- `supabase/tests/00_bootstrap_stubs.sql` creates minimal stand-ins (roles `anon`, `authenticated`, `service_role`, schema `auth` with `users`, `uid()`, `role()`, `jwt()`) so migrations apply to a plain PostgreSQL. Pattern taken from 5 Elements (commit df281ad, adapted).
- Test files are plain SQL with small assert helpers, run by `scripts/db-test.sh` with `psql` against a throwaway database; CI uses a `postgres` service container.
- When the Supabase CLI stack is available in CI, the same tests also run against it (planned).

## Alternatives

- pgTAP via `supabase test db`: standard, but requires Docker and the CLI.
- Vitest against local Supabase: also Docker.

## Consequences

Stubs can drift from real Supabase behaviour; the planned CLI run closes that gap. Migrations must not rely on Supabase-only extensions without a stub.
