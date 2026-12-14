# HTTP API

Base path `/api/v1`. JSON only. Schemas live in `packages/protocol`; the typed client is `packages/api-client`.

## Authentication

- Web: Supabase session cookie (same origin).
- Mobile/desktop: `Authorization: Bearer <supabase access token>`.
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

| Method | Path          | Body                      | Response                  | Notes                                                                                                                                                     |
| ------ | ------------- | ------------------------- | ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/me`         | –                         | `MeResponse`              | reads under RLS                                                                                                                                           |
| PATCH  | `/me/profile` | `UpdateProfileCommand`    | `{ profile, replayed }`   | command `profile.update`; header `Idempotency-Key: <uuid>` required; same key + same body replays, same key + other body → 409; age gate (16+, O-6) → 403 |
| GET    | `/me/export`  | –                         | `DataExport` (attachment) | all tables from `docs/PRIVACY.md`; audited (`account.export`)                                                                                             |
| DELETE | `/me`         | `{ "confirm": "DELETE" }` | `{ deleted: true }`       | audited (`account.delete`) before deletion; cascades per `docs/PRIVACY.md`                                                                                |

## Commands (ADR 0010)

Route handler → Zod → `packages/core` decision → service-role call to a Postgres function that writes state, audit and idempotency record in one transaction (`app_update_profile`).
