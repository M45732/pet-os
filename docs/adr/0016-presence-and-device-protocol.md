# ADR 0016: Presence engine and device protocol

Status: Accepted (phase 4)

## Context

Plan sections 13 and 14 require device registration with capabilities and permissions, heartbeats, leases, timeouts, exactly one primary body with deterministic conflict resolution, manual choice that always wins, revocable devices, replay protection and protocol negotiation. iOS cannot report activity in other apps. There is no scheduler yet (worker comes in phase 5), and all writes go through commands (ADR 0010).

## Decision

1. **Device identity = server UUID + client-generated secret.** The client creates 32 random bytes and sends them once at registration; the server stores only the SHA-256. Device-scoped requests carry `x-device-token: <id>.<secret>` in addition to the user's session. Because the secret is part of the registration body, idempotent retries need no token reissue.
2. **Heartbeats are not commands** (no idempotency key); a strictly growing `seq` per device gives replay protection. Clients derive it from wall-clock time so no storage is needed.
3. **Presence is computed in `@pet-agent/core`** (`resolvePresence`, pure, simulated-clock tests) and committed by the API with optimistic concurrency on `presence_sessions.version`. Reads evaluate lazily at `now`, like the life engine (ADR 0014), so timeouts need no scheduler.
4. **Engagement tiers with stickiness** (foreground + recent in-app activity) instead of numeric scores: the current body only loses the pet to a strictly more engaged device. Ties: priority, latest activity, latest heartbeat, device id.
5. **Manual choice is stored separately** (`manual_device_id`) and wins whenever that device is eligible; it survives the device going offline and ends on disable, loss of `render.pet`, removal or "automatic".
6. **Capabilities and permissions are separate tables**; defaults grant rendering and touch only.
7. **Unpairing deletes the device row and its Supabase auth session** (`auth.sessions`), revoking refresh tokens. A separate `device_sessions` table (planned in `docs/DATABASE.md`) is not needed: the one session id lives on the device row, is updated by every heartbeat to the current session, and is hidden by a column grant.
8. **Realtime:** presence changes are events on the existing `pet:<id>` topic with `presenceVersion`; clients answer with a heartbeat.

## Alternatives

- Server-generated device tokens: replays of the registration would need to return or rotate the token (secret in `command_requests` or a side effect on replay). Rejected.
- Supabase Realtime Presence as source of truth: not authoritative, no RLS on presence state, hard to test deterministically. Kept as a possible later optimisation for faster offline detection.
- Score-based selection (weighted sum): harder to reason about and to test for flapping.
- Persisted `seq` per client: needs storage on every platform; time-based `seq` is enough.

## Consequences

- Detection of a closed client takes up to the TTL (75 s) unless another device writes earlier; reads already show it as offline.
- Access tokens of an unpaired device stay valid until expiry (≤ 1 h by default) but can no longer heartbeat or appear as a body.
- Deleting `auth.sessions` rows relies on Supabase internals; verify on a hosted project before production.
- Signed single-use action instructions are deferred to the phase that introduces device actions.
