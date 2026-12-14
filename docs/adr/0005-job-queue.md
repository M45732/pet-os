# 0005 Job queue: own Postgres table with leases and SKIP LOCKED

- Status: Accepted
- Date: 2026-12-14

## Context

Agent tasks must survive worker restarts (MVP criterion 11) and have domain states (`pending`, `running`, `waiting_for_approval`, `completed`, `failed`, `cancelled`), cost limits, retries and leases. No Redis or broker in the MVP.

## Decision

`agent_tasks` is the queue. Workers claim with
`SELECT … FOR UPDATE SKIP LOCKED LIMIT n`, set `lease_owner`, `lease_expires_at`, and renew the lease by heartbeat. Expired leases return the task to `pending` with `attempt + 1` and backoff (`run_after`). Scheduled life-engine transitions use the same table with a task type. `pg_cron` (if available on the plan) only wakes the worker; it carries no logic.

## Alternatives

| Option                           | Pro                   | Contra                                                                               |
| -------------------------------- | --------------------- | ------------------------------------------------------------------------------------ |
| pg-boss                          | mature, retries, cron | its own schema and states; approval state and per-user budgets would live outside it |
| Graphile Worker                  | fast, LISTEN/NOTIFY   | same mismatch with domain states; licence check pending (unverified)                 |
| Supabase Queues (pgmq) + pg_cron | managed in Supabase   | message semantics, no lease renewals for long agent runs, state machine still needed |

## Consequences

About 200 lines of our own queue code with property tests for lease expiry; the domain states and the queue are the same row, so the UI reads one table. Re-evaluate if throughput needs more than a few hundred tasks per second.
