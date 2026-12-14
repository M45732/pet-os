# Database

PostgreSQL on Supabase, schema as SQL migrations (ADR 0003). Only tables needed by the current phase are created.

## Rules

- UUID primary keys (`gen_random_uuid()`), foreign keys, check constraints, indexes on every FK and lookup column, `timestamptz` in UTC.
- RLS enabled on every tenant table; default deny. Clients get `select` on their own rows only; writes go through commands (ADR 0010).
- Every tenant row has a `user_id` (directly or via a pet owned by the user), `on delete cascade` from `auth.users`.
- Every new table is added to data export and account deletion in the same PR (`docs/PRIVACY.md` lists them).
- RLS tests with two users for every tenant table (ADR 0013).
- Seeds contain no personal data.

## Phase 1 tables

| Table                 | Purpose                                                                        | Client access |
| --------------------- | ------------------------------------------------------------------------------ | ------------- |
| `profiles`            | one row per auth user: display name, locale, birth year (age gate), timestamps | select own    |
| `command_requests`    | idempotency store for commands (key, user, command, response, expiry)          | none          |
| `audit_logs`          | security-relevant actions (actor, action, target, metadata, ip hash)           | select own    |
| `privacy_preferences` | consent flags per purpose, versioned                                           | select own    |

## Phase 2–5b tables (planned)

| Phase | Tables                                                                                                                                                                                                          |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2     | `pet_species`, `pets` (incl. `state_version`, `rules_version`), `pet_states` (snapshots), `pet_activities` (`simulated` vs `agent_action`), `pet_experience`, `events` (outbox)                                 |
| 4     | `devices`, `device_capabilities`, `device_permissions`, `device_sessions`, `presence_sessions`                                                                                                                  |
| 5     | `pet_personalities`, `pet_memories`, `agent_tasks`, `agent_runs`, `agent_approvals`, `provider_connections`, `provider_credentials` (server-only, no client grants, ADR 0008), `usage_records`, `kill_switches` |
| 5b    | `runtimes`, `runtime_sessions`, `runtime_pairing_codes`                                                                                                                                                         |

## Relations (MVP target)

```mermaid
erDiagram
  AUTH_USERS ||--|| PROFILES : has
  AUTH_USERS ||--o{ AUDIT_LOGS : acts
  AUTH_USERS ||--o{ PRIVACY_PREFERENCES : sets
  AUTH_USERS ||--o{ PETS : owns
  PET_SPECIES ||--o{ PETS : "is species of"
  PETS ||--o{ PET_STATES : snapshots
  PETS ||--o{ PET_ACTIVITIES : does
  PETS ||--o{ PET_MEMORIES : remembers
  PETS ||--|| PET_PERSONALITIES : has
  PETS ||--o{ EVENTS : emits
  AUTH_USERS ||--o{ DEVICES : registers
  DEVICES ||--o{ DEVICE_CAPABILITIES : reports
  DEVICES ||--o{ DEVICE_PERMISSIONS : granted
  DEVICES ||--o{ PRESENCE_SESSIONS : holds
  AUTH_USERS ||--o{ AGENT_TASKS : requests
  AGENT_TASKS ||--o{ AGENT_RUNS : executes
  AGENT_TASKS ||--o{ AGENT_APPROVALS : needs
  AUTH_USERS ||--o{ PROVIDER_CONNECTIONS : configures
  AUTH_USERS ||--o{ RUNTIMES : pairs
  RUNTIMES ||--o{ RUNTIME_SESSIONS : opens
  AUTH_USERS ||--o{ USAGE_RECORDS : consumes
```

## Event table (phase 2)

Partitioned by month (`events_yyyy_mm`), retention by sensitivity (see `docs/PRIVACY.md`). Columns follow the envelope in `docs/EVENT_SYSTEM.md`.
