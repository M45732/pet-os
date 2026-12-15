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

## Phase 2 tables

| Table            | Purpose                                                                                                    | Client access  |
| ---------------- | ---------------------------------------------------------------------------------------------------------- | -------------- |
| `pet_species`    | catalogue (`sprout`), names de/en, asset version                                                           | select enabled |
| `pets`           | identity, stage, level, XP total, `state_version`, `rules_version`; one per user in the MVP (unique index) | select own     |
| `pet_states`     | one snapshot per pet: life state JSON as of `simulated_until`                                              | select own     |
| `pet_activities` | episodes with source `simulated`, `user` or `agent_action`; unique per (pet, kind, start); 12 months       | select own     |
| `pet_experience` | XP ledger, granted only by the server                                                                      | select own     |
| `events`         | outbox with the envelope from `docs/EVENT_SYSTEM.md`; broadcast trigger on insert                          | select own     |

Writes: `app_commit_pet_command` and `app_lookup_command` (service role only). Realtime: policy `pet_topics_receive_own` on `realtime.messages`.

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

Columns follow the envelope in `docs/EVENT_SYSTEM.md`, plus `state_version` for realtime hints and `processed_at` for consumers. Retention by sensitivity (`docs/PRIVACY.md`): every command deletes a bounded batch of expired rows; `app_purge_old_events()` can run from `pg_cron`.

Not partitioned yet: monthly partitions need a job that creates them ahead of time, and the volume in phase 2 (a few events per interaction) does not justify it. Partitioning by `occurred_at` follows when the table approaches tens of millions of rows; the primary key then becomes `(id, occurred_at)`.
