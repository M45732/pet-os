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

| Method | Path                                            | Body                      | Response                   | Notes                                                                                                                                                                      |
| ------ | ----------------------------------------------- | ------------------------- | -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/me`                                           | –                         | `MeResponse`               | reads under RLS                                                                                                                                                            |
| PATCH  | `/me/profile`                                   | `UpdateProfileCommand`    | `{ profile, replayed }`    | command `profile.update`; header `Idempotency-Key: <uuid>` required; same key + same body replays, same key + other body → 409; age gate (16+, O-6) → 403                  |
| GET    | `/me/export`                                    | –                         | `DataExport` (attachment)  | all tables from `docs/PRIVACY.md`; audited (`account.export`)                                                                                                              |
| DELETE | `/me`                                           | `{ "confirm": "DELETE" }` | `{ deleted: true }`        | audited (`account.delete`) before deletion; cascades per `docs/PRIVACY.md`                                                                                                 |
| GET    | `/pet`                                          | –                         | `{ pet: PetView \| null }` | snapshot read under RLS, evaluated lazily with the life engine at request time (no write)                                                                                  |
| POST   | `/pet`                                          | `CreatePetCommand`        | `{ pet, replayed }` (201)  | command `pet.create`: an egg; one pet per user (409 `pet_exists`); `Idempotency-Key` required                                                                              |
| POST   | `/pet/actions/<hatch\|feed\|play\|sleep\|wake>` | `{ petId }`               | `{ pet, replayed }`        | commands `pet.<action>`; refusals are 409 with the reason as `message` (`pet_asleep`, `pet_awake`, `not_hungry`, `too_tired`, `invalid_state`); `Idempotency-Key` required |

## Commands (ADR 0010)

Route handler → Zod → `packages/core` decision → service-role call to a Postgres function that writes state, audit and idempotency record in one transaction (`app_update_profile`).

Pet commands (phase 2):

1. `app_lookup_command` returns a stored response for a reused key, so a replay never re-runs domain logic.
2. The handler reads the pet under RLS, runs `planPetAction` (life engine: simulate to now, apply the action) and calls `app_commit_pet_command` with the expected `state_version`.
3. The function locks the pet row, rejects a stale version (`P0410`, the handler re-reads and retries up to three times), writes pet, snapshot, activities (upsert), XP ledger and events, and stores the response under the key.
4. Each event triggers a realtime broadcast `{ eventId, type, petId, stateVersion }` on the private topic `pet:<id>` (ADR 0004). Clients refetch `GET /pet` when `stateVersion` is newer than theirs.

Clients never send XP, needs or state; `PetActionCommand` accepts only `petId`.
