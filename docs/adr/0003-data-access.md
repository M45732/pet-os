# 0003 Data access: Supabase SDK + SQL migrations, no ORM

- Status: Accepted
- Date: 2026-12-14

## Context

Supabase PostgreSQL is the system of record. RLS is the primary tenant boundary for client reads. The worker (Phase 5) needs transactional access (leases, `SKIP LOCKED`).

## Decision

- Schema lives in plain SQL migrations in `supabase/migrations/`.
- Clients and route handlers use `@supabase/supabase-js` with types from `packages/database`.
- Multi-statement mutations that must be atomic are Postgres functions (explicit checks, `security definer` only with a fixed `search_path` and an explicit `auth.uid()` check), called through `rpc`.
- The worker may additionally use a plain `pg` connection for queue operations (decided in Phase 5).
- Types are generated with `supabase gen types` once the local Supabase stack runs in CI; until then they are maintained by hand next to the migration and checked by a test.

## Alternatives

- Prisma (used in Hofkost): strong typing, but RLS needs per-request role switching, and a second schema source of truth.
- Drizzle: lighter, SQL-like, but again a second schema definition and no RLS story out of the box.

## Consequences

One schema source (SQL). RLS stays effective for every client query. Developers write SQL for complex logic.
