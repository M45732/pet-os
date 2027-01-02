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

| Phase | Tables                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2     | `pet_species`, `pets` (incl. `state_version`, `rules_version`), `pet_states` (snapshots), `pet_activities` (`simulated` vs `agent_action`), `pet_experience`, `events` (outbox)                                                                                                                                                                                                                                                                                                                                                                         |
| 4     | implemented: `devices` (incl. hidden `token_hash`, `auth_session_id`, `last_seq`; replaces the planned `device_sessions`, ADR 0016), `device_capabilities`, `device_permissions`, `presence_sessions`                                                                                                                                                                                                                                                                                                                                                   |
| 5     | implemented: `ai_settings` (incl. user kill switches, consents, limits), `system_kill_switches`, `system_disabled_providers`, `provider_connections`, `provider_credentials` (server-only, ADR 0008), `pet_personalities`, `personality_changes`, `pet_memories`, `memory_history`, `chat_conversations` (ADR 0038), `chat_messages`, `agent_tasks`, `agent_runs` (also the usage record, replaces `usage_records`), `agent_approvals`                                                                                                                  |
| 5b    | implemented: `runtimes` (public key, status, hidden `last_seq`; per-request signatures replace the planned `runtime_sessions`, ADR 0009), `runtime_pairing_codes` (hash only, no client access); `agent_tasks` gains `executor`, `runner_request`, `runner_nonce`, `runtime_id`, `handed_off_at`                                                                                                                                                                                                                                                        |
| 8     | implemented: `item_definitions` (catalogue, select enabled), `inventory_items` (one row per pet and item, slot), `adventures` (outcome fixed at start, one open per pet, 12 months), `achievements` (unique per pet); `pets` gains `form` and `appearance`, stage `child`/`adult`; species `pebble`, `puff`; writes via `app_progress_command`, `app_unlock_achievements` (ADR 0021)                                                                                                                                                                    |
| 9     | implemented: `billing_config` (single row, owner switch `enforce`), `entitlements` (unique per source and external id, `event_at` for stale events), `billing_customers` (Stripe customer per user), `billing_events` (idempotency keys: source and event id, no user link, no client access, 90 days); writes only through `app_billing_apply` (service role); unique index: one running `agent_tasks` row per user (ADR 0023)                                                                                                                         |
| 10    | implemented: `social_profiles` (opt-in, friend code), `social_restrictions` (moderation: name hidden, suspended until), `friendships` (one row per pair, `user_a < user_b`, pending/accepted), `user_blocks`, `pet_visits` (visit/play, greeting, optional gift; 90 days), `moderation_reports` (snapshot not readable by clients), `device_pairing_codes` (hash, 10 min, single use); platform `embedded`, item source `gift`, kill switch scope `social`; writes via `app_social_command`, `app_moderation_*`, `app_device_pair` (ADR 0024, ADR 0025) |
| 7     | implemented: `installed_skills` (per-user choice over manifest defaults, permissions as jsonb), `reminders`, `schedules`, `integrations` (metadata), `integration_credentials` (sealed OAuth tokens, no client access), `oauth_states` (hashed state + PKCE verifier, 10 min, no client access); `chat_messages.kind` gains `reminder`, `briefing`; `agent_tasks.type` gains `schedule.run`, `tool.execute`                                                                                                                                             |
| –     | implemented: `pc_commands` (ADR 0031: sending session, sentence, plan, steps, open question and answer of commands from the web to one PC; owner reads, only `app_pc_command_*` write)                                                                                                                                                                                                                                                                                                                                                                  |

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

## Phase 5 notes

- Clients may only `select` their own rows; every write goes through a service-role function (`app_chat_send`, `app_chat_open`, `app_chat_delete`, `app_chat_regenerate`, `app_claim_tasks`, `app_complete_task`, `app_memory_*`, `app_personality_*`, `app_provider_*`, `app_update_ai_settings`, …). Column grants hide lease fields, task payloads and the credential table entirely.
- `agent_tasks`: `dedupe_key` unique per user; check constraint `running ⇔ lease set`; partial indexes for claim and lease recovery.
- Money is stored as integer micro-USD (`cost_micro_usd`), never as float.
- Retention: `app_purge_expired_memories()` (worker every 15 min) removes expired memories, chat older than 12 months (and conversations without messages since then), finished tasks older than 90 days and runs older than 24 months, in bounded batches.

## Event table (phase 2)

Columns follow the envelope in `docs/EVENT_SYSTEM.md`, plus `state_version` for realtime hints and `processed_at` for consumers. Retention by sensitivity (`docs/PRIVACY.md`): every command deletes a bounded batch of expired rows; `app_purge_old_events()` can run from `pg_cron`.

Not partitioned yet: monthly partitions need a job that creates them ahead of time, and the volume in phase 2 (a few events per interaction) does not justify it. Partitioning by `occurred_at` follows when the table approaches tens of millions of rows; the primary key then becomes `(id, occurred_at)`.

## Grants

New Supabase projects give `anon`, `authenticated` and `service_role` no table privileges by default (change of 2026-05-30). Every migration that adds a table must grant what the API needs: `select` for `authenticated` (with RLS), and `select` for `service_role` only when server code reads the table directly instead of through a function. Functions stay executable by default, so revoke them explicitly.
