# Monitoring (phase 9)

No external monitoring account exists yet (owner decision: Sentry, Better Stack, Grafana Cloud or similar; all need a contract). What is in the code:

## Health

`GET /api/health` → `{ status, checks: { api, database }, version, time }`. 200 when the database answers, 503 (`degraded`) when it does not, `skipped` when the backend is not configured. No authentication, no personal data. Use it for uptime checks every minute.

## Operations overview

`select public.app_ops_overview();` (service role only) returns aggregates without personal data:

| Field                      | Alert proposal                              |
| -------------------------- | ------------------------------------------- |
| `tasks_pending`            | > 500 for 10 min: add worker concurrency    |
| `oldest_pending_seconds`   | > 120: worker down or overloaded            |
| `tasks_failed_last_hour`   | > 5 % of `runs_last_hour`: provider problem |
| `expired_leases`           | > 0 for 5 min: worker crashed mid-task      |
| `cost_last_hour_micro_usd` | above the hourly share of the monthly cap   |
| `devices_online`           | sudden drop of > 50 %: realtime or auth     |
| `kill_switches`            | any entry: someone pulled a switch          |

A scheduled job (pg_cron or the worker) can write these into a metrics system once one is chosen.

## Logs

Handlers log only error codes and short messages (no request bodies, tokens, keys, e-mail addresses or chat content). The worker logs task ids and outcomes. Keep it that way when adding a log drain.

## Not done

Error tracking with source maps, tracing, dashboards and paging need the monitoring vendor decision and are listed in `docs/PROGRESS.md`.
