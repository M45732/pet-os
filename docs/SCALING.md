# Scaling tests (phase 9)

`pnpm db:load` (`scripts/load-test.sh` → `scripts/load-test.mjs`) applies all migrations to a throwaway PostgreSQL 16 database and drives the real SQL functions:

1. `pet.create` for `LOAD_USERS` users (default 500), `LOAD_CONCURRENCY` at a time (20).
2. `pet.feed` for every pet (state version check, XP ledger, events with the broadcast trigger).
3. Task queue: two tasks per user, `LOAD_WORKERS` (8) workers claiming with leases until empty. Invariants: no task is claimed twice, no user ever has two running tasks.

## Result 2026-12-20 (local container, PostgreSQL 16, not production hardware)

| Step            | n   | p50     | p95     | p99     | Throughput          |
| --------------- | --- | ------- | ------- | ------- | ------------------- |
| pet.create      | 500 | 10.9 ms | 22.1 ms | 95.7 ms | 1439/s              |
| pet.feed        | 500 | 16.7 ms | 28.8 ms | 38.2 ms | 1119/s              |
| app_claim_tasks | 136 | 5.7 ms  | 12.5 ms | 16.5 ms | 1000 tasks in 0.4 s |

## Finding

The first run failed the second invariant: two workers claiming at the same moment could each start a different task of the same user, because neither saw the other's uncommitted "running" row. That broke the guarantee that per-user AI budgets cannot race (plan 26). Fixed in the phase 5 migrations (`20261219180000_phase5_ai_companion.sql`, runner claim in `20261219200000_phase5b_runner.sql`): a partial unique index allows one running task per user, and both claim functions (worker and personal runner) skip a user whose task another claim just started. The SQL suite checks the index; the load test passes.

## Not covered

Supabase connection pooling (Supavisor) limits, Realtime fan-out, Vercel function cold starts and HTTP-level load need a staging project (owner task). Numbers above are for the database functions only.
