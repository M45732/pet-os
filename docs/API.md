# HTTP API

Base path `/api/v1`. JSON only. Schemas live in `packages/protocol`; the typed client is `packages/api-client`.

## Authentication

- Web: Supabase session cookie (same origin).
- Mobile/desktop: `Authorization: Bearer <supabase access token>`.
- Cross-origin (desktop WebView): `proxy.ts` answers CORS only for the Tauri origins and `API_CORS_ORIGINS`, without credentials, so only Bearer tokens work cross-origin (ADR 0015).
- The server validates the token with Supabase Auth (`getUser`) on every request. The user id always comes from the token, never from the body.

## Errors

```json
{
  "error": {
    "code": "bad_request",
    "message": "invalid request",
    "issues": [{ "path": "displayName", "message": "…" }]
  }
}
```

| code         | HTTP                         |
| ------------ | ---------------------------- |
| bad_request  | 400                          |
| unauthorized | 401                          |
| forbidden    | 403                          |
| not_found    | 404                          |
| conflict     | 409                          |
| rate_limited | 429                          |
| internal     | 500                          |
| unavailable  | 503 (backend not configured) |

Rate limit: 60 requests per minute per user and server instance (in-memory; shared limiter planned before launch).

## Endpoints

| Method | Path                                                    | Body                              | Response                                      | Notes                                                                                                                                                                                                                                      |
| ------ | ------------------------------------------------------- | --------------------------------- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| GET    | `/me`                                                   | –                                 | `MeResponse`                                  | reads under RLS                                                                                                                                                                                                                            |
| PATCH  | `/me/profile`                                           | `UpdateProfileCommand`            | `{ profile, replayed }`                       | command `profile.update`; header `Idempotency-Key: <uuid>` required; same key + same body replays, same key + other body → 409; age gate (16+, O-6) → 403                                                                                  |
| GET    | `/me/export`                                            | –                                 | `DataExport` (attachment)                     | all tables from `docs/PRIVACY.md` (format 8 adds `billing`, format 9 `social`, format 10 `pc`); audited (`account.export`)                                                                                                                 |
| POST   | `/me/sign-in-code`                                      | –                                 | `SignInCodeResponse` (201)                    | web session cookie only, 5 per 10 minutes; one-time code for another app (ADR 0030)                                                                                                                                                        |
| DELETE | `/me`                                                   | `{ "confirm": "DELETE" }`         | `{ deleted: true }`                           | audited (`account.delete`) before deletion; cascades per `docs/PRIVACY.md`                                                                                                                                                                 |
| GET    | `/pet`                                                  | –                                 | `{ pet: PetView \| null }`                    | snapshot read under RLS, evaluated lazily with the life engine at request time (no write)                                                                                                                                                  |
| POST   | `/pet`                                                  | `CreatePetCommand`                | `{ pet, replayed }` (201)                     | command `pet.create`: an egg; one pet per user (409 `pet_exists`); `Idempotency-Key` required                                                                                                                                              |
| GET    | `/devices`                                              | –                                 | `DevicesResponse`                             | devices with role, and the presence; evaluated lazily under RLS (phase 4, `docs/DEVICE_PROTOCOL.md`)                                                                                                                                       |
| POST   | `/devices`                                              | `RegisterDeviceCommand`           | `{ device, protocolVersion, replayed }` (201) | command `device.register`; client-generated secret, only its hash is stored; 426 `unsupported_protocol`; 409 `too_many_devices` (20); `Idempotency-Key` required                                                                           |
| PATCH  | `/devices/<id>`                                         | `UpdateDeviceCommand`             | `{ device, replayed }`                        | command `device.update`: name, priority, enabled, permissions (only for reported capabilities, else 400 `capability_missing`); `Idempotency-Key` required                                                                                  |
| DELETE | `/devices/<id>`                                         | –                                 | `{ revoked, deviceId, replayed }`             | command `device.revoke` (unpair): deletes the device and its auth session; `Idempotency-Key` required                                                                                                                                      |
| POST   | `/devices/heartbeat`                                    | `HeartbeatCommand`                | `HeartbeatResponse`                           | header `x-device-token: <deviceId>.<secret>`; 403 `device_unknown`; 409 `heartbeat_replayed` (seq not new); 426 `unsupported_protocol`                                                                                                     |
| POST   | `/devices/pairing-codes`                                | –                                 | `{ code, expiresAt }` (201)                   | phase 10 (ADR 0025): one-time code for a physical body, 10 min, single use; 409 `too_many_pairing_codes` (5 open)                                                                                                                          |
| POST   | `/devices/pair`                                         | `PairBodyCommand`                 | `{ deviceId, protocolVersion }` (201)         | **no session**: redeems the code, registers an `embedded` device; 404 `invalid_pairing_code` (unknown, used or expired); rate limited per IP                                                                                               |
| POST   | `/devices/body/heartbeat`                               | `HeartbeatCommand`                | `HeartbeatResponse`                           | **device token only** (`embedded` devices); same rules as `/devices/heartbeat`                                                                                                                                                             |
| GET    | `/pc-commands`                                          | –                                 | `{ commands, browser }`                       | `browser` = code of this browser for the question at the PC; newest commands to the own PCs with steps, open question and result (ADR 0031)                                                                                                |
| POST   | `/pc-commands`                                          | `CreatePcCommand`                 | `{ command }` (201)                           | command `pc.command.create`; 403 `pc_own_session`, `pc_remote_off`, `agent_paused`; 409 `pc_offline`, `pc_busy`; `Idempotency-Key` required                                                                                                |
| POST   | `/pc-commands/<id>/answer`                              | `AnswerPcCommand`                 | `{ command }`                                 | yes or no to the open question, the first answer counts; 403 `pc_own_session`, `pc_other_browser`; 409 `pc_question_closed`                                                                                                                |
| POST   | `/pc-commands/<id>/cancel`                              | –                                 | `{ command }`                                 | stops a waiting or running command; safe to repeat                                                                                                                                                                                         |
| POST   | `/devices/pc-commands/claim`                            | –                                 | `{ command }`                                 | the PC takes its waiting command, once; session and `x-device-token`; own rate limit                                                                                                                                                       |
| POST   | `/devices/pc-commands/<id>/report`                      | `PcReport`                        | `{ stop, answer }`                            | progress or result of the PC; session and `x-device-token`                                                                                                                                                                                 |
| GET    | `/devices/body/pet`                                     | –                                 | `BodyState`                                   | **device token only**: the pet view (null while disabled or `render.pet` is off), role, away                                                                                                                                               |
| GET    | `/presence`                                             | –                                 | `{ presence }`                                | lazily evaluated presence                                                                                                                                                                                                                  |
| PUT    | `/presence`                                             | `{ deviceId \| null }`            | `{ presence, replayed }`                      | command `presence.select`: pin to a device (409 `device_unavailable` when not eligible) or `null` for automatic; `Idempotency-Key` required                                                                                                |
| POST   | `/pet/actions/<hatch\|feed\|play\|sleep\|wake\|evolve>` | `{ petId }`                       | `{ pet, replayed, unlocked }`                 | commands `pet.<action>`; refusals are 409 with the reason as `message` (`pet_asleep`, `pet_awake`, `not_hungry`, `too_tired`, `invalid_state`, `not_ready`, `on_adventure`); `unlocked` lists new achievements; `Idempotency-Key` required |
| GET    | `/chat`                                                 | –                                 | `ChatHistoryResponse`                         | last messages and `pending` (a reply is being written); phase 5, `docs/AGENT_ENGINE.md`                                                                                                                                                    |
| POST   | `/chat`                                                 | `SendChatCommand`                 | `SendChatResponse` (201)                      | stores the message; crisis and disclosure answers come back at once in `reply` with `crisisResources`, other replies arrive via `chat.message.created`; 429 `rate_limited`; `Idempotency-Key` required                                     |
| GET    | `/ai/settings`                                          | –                                 | `{ settings }`                                | defaults when nothing is stored                                                                                                                                                                                                            |
| PATCH  | `/ai/settings`                                          | `UpdateAiSettingsCommand`         | `{ settings }`                                | kill switches, consents, proactive check-ins, quiet hours, time zone, limits, provider mode; 400 `unknown time zone`, `byok_connection_invalid`; `agent` kill switch cancels open tasks and approvals                                      |
| GET    | `/ai/usage`                                             | –                                 | `Usage`                                       | managed cost today and this month (micro-USD) with limits, user-paid runs, last runs (no content)                                                                                                                                          |
| GET    | `/ai/providers`                                         | –                                 | `ProvidersResponse`                           | own connections (only `keyHint`) and providers allowed for BYOK in this environment                                                                                                                                                        |
| POST   | `/ai/providers`                                         | `CreateProviderConnectionCommand` | `{ connection, replayed }` (201)              | encrypts the key (ADR 0008); 503 `byok_not_configured`, 400 `provider_not_allowed`, `consent_missing`, 409 `too_many_connections`; `Idempotency-Key` required                                                                              |
| DELETE | `/ai/providers/<id>`                                    | –                                 | `{ revoked }`                                 | deletes the stored credential                                                                                                                                                                                                              |
| GET    | `/memories`                                             | –                                 | `{ memories }`                                | own memories under RLS                                                                                                                                                                                                                     |
| POST   | `/memories`                                             | `CreateMemoryCommand`             | `{ memory, replayed }` (201)                  | rule check (`docs/MEMORY_ENGINE.md`): 400 `memory_secret`, `memory_sensitive` (retry with `allowSensitive`), 409 `too_many_memories`; `Idempotency-Key` required                                                                           |
| PATCH  | `/memories/<id>`                                        | `UpdateMemoryCommand`             | `{ memory }`                                  | correct a memory; same rule check                                                                                                                                                                                                          |
| DELETE | `/memories/<id>`                                        | –                                 | `{ deleted }`                                 | history keeps the action, not the content                                                                                                                                                                                                  |
| GET    | `/personality`                                          | –                                 | `{ personality }`                             | traits, baseline, version, history; created on first read                                                                                                                                                                                  |
| POST   | `/personality`                                          | `AdjustPersonalityCommand`        | `{ personality }`                             | ± 10 per trait inside baseline ± 25; 409 `stale_version`                                                                                                                                                                                   |
| POST   | `/personality/reset`                                    | `ResetPersonalityCommand`         | `{ personality }`                             | reset some or all traits to baseline; 409 `stale_version`                                                                                                                                                                                  |
| GET    | `/agent`                                                | –                                 | `AgentOverviewResponse`                       | recent tasks and approvals                                                                                                                                                                                                                 |
| POST   | `/agent/approvals/<id>`                                 | `DecideApprovalCommand`           | `{ approval, replayed }`                      | approve or reject once; 409 `approval_not_pending`; `Idempotency-Key` required                                                                                                                                                             |
| POST   | `/agent/tasks/<id>/cancel`                              | –                                 | `{ cancelled }`                               | cancel a pending or waiting task; 409 `task_finished`                                                                                                                                                                                      |

| GET | `/runtimes` | – | `{ runtimes }` | own Personal Runners (phase 5b): mode, status, online, providers, key fingerprint; never the key |
| POST | `/runtimes/pairing` | – | `{ code, expiresAt }` (201) | one-time pairing code (8 characters, 10 min); 409 `too_many_pairing_codes`; 503 when `RUNNER_SIGNING_KEY` is missing |
| DELETE | `/runtimes/<id>` | – | `{ revoked, runtimeId }` | disconnect a runner: no more claims or heartbeats, leased tasks return to the queue; audit `runtime.revoke` |
| POST | `/runner/pair` | `RunnerPairRequest` | `RunnerPairResponse` (201) | runner only, no session: code + Ed25519 public key → runtime id + server key; 404 `invalid_pairing_code`, 409 `too_many_runtimes`/`key_in_use`, 426 `unsupported_protocol` |
| POST | `/runner/heartbeat` | `RunnerHeartbeat` | `RunnerHeartbeatResponse` | signed runner request (headers below); renews leases of running tasks; `killed` when a kill switch is on |
| POST | `/runner/claim` | – | `{ killed, task }` | signed; at most one server-signed task envelope (ADR 0009) |
| POST | `/runner/tasks/<id>/result` | `RunnerTaskResult` | `{ accepted }` | signed; nonce must match the lease; server re-checks the provider, filters the text and writes the chat; 409 `lease_lost` |
| POST | `/runner/tasks/<id>/fail` | `RunnerTaskFailure` | `{ accepted }` | signed; retryable errors go back to the queue, others end with a notice |
| GET | `/skills` | – | `{ skills }` | every skill of the catalogue with installed/enabled/permissions (phase 7, `docs/SKILL_SYSTEM.md`) |
| PATCH | `/skills/<id>` | `UpdateSkillCommand` | `{ skill, replayed }` | command `skill.update`: install, enable, grant/revoke permissions (only those the skill asks for, else 400 `permission_not_requested_by_skill`); `Idempotency-Key` required |
| GET | `/reminders` | – | `{ reminders }` | scheduled and delivered reminders |
| POST | `/reminders` | `CreateReminderCommand` | `{ reminder, replayed }` (201) | command `reminder.create`; 400 `time_in_past`, `invalid_time_zone`; 409 `too_many_reminders` (50); `Idempotency-Key` required |
| DELETE | `/reminders/<id>` | – | `{ cancelled }` | 409 `reminder_not_scheduled` |
| GET | `/schedules` | – | `{ schedules }` | daily briefing schedule |
| PUT | `/schedules` | `UpsertScheduleCommand` | `{ schedule, replayed }` | command `schedule.upsert` (one per kind); `Idempotency-Key` required |
| GET | `/integrations` | – | `IntegrationsResponse` | connections (no tokens) and providers configured on this deployment |
| POST | `/integrations/<provider>` | – | `{ url }` | starts OAuth with PKCE; 503 `integration_not_configured`; 429 when 5 authorisations are pending |
| GET | `/integrations/<provider>/callback` | – | 303 to `/skills?connected=…` or `?error=…` | browser redirect from the provider; needs the same signed-in user; state single use |
| DELETE | `/integrations/<provider>` | – | `{ removed, revokedAtProvider }` | revokes at Google (best effort), deletes the tokens |
| GET | `/activity` | – | `{ entries }` | audit entries of tools, approvals, skills, reminders, schedules, integrations (no contents) |

| GET | `/progress` | – | `ProgressResponse` | phase 8 (ADR 0021): inventory, adventures (available, active, recent), achievements, evolution readiness, stats; unlocks reached achievements (idempotent); `stateVersion` = pet version it was built for (clients never show an older one) |
| POST | `/inventory/equip` | `EquipItemCommand` | `ProgressCommandResponse` | command `item.equip` (`slot: null` takes off / puts away); 409 `not_owned`, `wrong_slot`; `Idempotency-Key` required |
| POST | `/adventures` | `StartAdventureCommand` | `ProgressCommandResponse` | command `adventure.start`; outcome fixed and hidden until return; 409 `not_hatched`, `level_too_low`, `stage_too_low`, `pet_asleep`, `too_tired`, `already_away`, `state_changed` (pet changed while checking, after retries); `Idempotency-Key` required |
| POST | `/adventures/claim` | `ClaimAdventureCommand` | `ProgressCommandResponse` | command `adventure.claim`: XP and the find; 409 `not_back_yet`, `nothing_to_claim`; `Idempotency-Key` required |

| Method | Path                          | Body              | Response                | Notes                                                                                                                                     |
| ------ | ----------------------------- | ----------------- | ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/billing`                    | –                 | `BillingOverview`       | phase 9 (ADR 0023): effective plan, whether limits are enforced, plan caps, own entitlements, whether web checkout is offered             |
| POST   | `/billing/checkout`           | `CheckoutCommand` | `{ url }`               | Stripe Checkout session (subscription); 503 `billing_not_configured`; rate limited                                                        |
| POST   | `/billing/portal`             | –                 | `{ url }`               | Stripe Billing Portal; 409 `no_customer`                                                                                                  |
| POST   | `/billing/stripe/webhook`     | Stripe event      | `{ received, outcome }` | no session; `Stripe-Signature` (v1 HMAC, 300 s tolerance) required; idempotent per event id; applies the subscription as read from Stripe |
| POST   | `/billing/revenuecat/webhook` | RevenueCat event  | `{ received, outcome }` | no session; `Authorization` must equal the configured secret (constant-time compare)                                                      |
| GET    | `/social`                     | –                 | `SocialOverview`        | phase 10 (ADR 0024): own friend code, friends with pet cards, requests, blocks, visits; marks received visits seen; opt-in                |
| POST   | `/social`                     | `SocialCommand`   | `SocialCommandResponse` | commands `social.*`, `friend.*`, `user.block/unblock/report`, `pet.visit`; 409 with a `SocialRefusal` code; `Idempotency-Key` required    |
| GET    | `/api/health` (outside `/v1`) | –                 | `{ status, db, time }`  | for uptime checks; `degraded` when the database does not answer                                                                           |

Runner requests are authenticated by signature, not by a session: `x-runtime-id`, `x-runtime-seq` (milliseconds, strictly growing, ±5 min) and `x-runtime-signature` (Ed25519 over `pet-agent-runner-request-v1\nMETHOD\npath\nruntimeId\nseq\nsha256(body)`). Unknown, revoked or badly signed: 403 `runtime_unknown`; replayed sequence: 409 `request_replayed`; clock off: 400 `clock_skew`.

## Commands (ADR 0010)

Route handler → Zod → `packages/core` decision → service-role call to a Postgres function that writes state, audit and idempotency record in one transaction (`app_update_profile`).

Pet commands (phase 2):

1. `app_lookup_command` returns a stored response for a reused key, so a replay never re-runs domain logic.
2. The handler reads the pet under RLS, runs `planPetAction` (life engine: simulate to now, apply the action) and calls `app_commit_pet_command` with the expected `state_version`.
3. The function locks the pet row, rejects a stale version (`P0410`, the handler re-reads and retries up to three times), writes pet, snapshot, activities (upsert), XP ledger and events, and stores the response under the key.
4. Each event triggers a realtime broadcast `{ eventId, type, petId, stateVersion }` on the private topic `pet:<id>` (ADR 0004). Clients refetch `GET /pet` when `stateVersion` is newer than theirs.

Clients never send XP, needs or state; `PetActionCommand` accepts only `petId`.

Device and presence commands (phase 4): `app_register_device`, `app_update_device`, `app_revoke_device` and `app_commit_presence` store their response under the idempotency key like the pet commands. `app_device_heartbeat` authenticates the device by token hash, rejects a `seq` that is not new (`P0412`) and returns the user's presence snapshot; the handler runs `resolvePresence` and commits a change with the expected `presence_sessions.version` (`P0410` → re-read, at most 3 attempts). Presence events are broadcast on `pet:<id>` with `presenceVersion`; `stateVersion` is 0 for them.
