# Phase 4 – Cross-Device Presence

## P4-01 Device registration, capabilities, permissions

- **Goal:** every client is a registered, manageable and revocable device.
- **Description:** `POST/GET/PATCH/DELETE /api/v1/devices`, tables `devices`, `device_capabilities`, `device_permissions`; client-generated device secret (hash only on the server); unpairing deletes the device and its auth session.
- **Requirements:** capabilities and permissions checked separately; defaults: rendering and touch on, sensors off; at most 20 devices; protocol version negotiation.
- **Acceptance:** criterion 13 for devices: list, rename, prioritise, disable, change permissions, unpair in web and mobile; an unpaired device cannot heartbeat.
- **Dependencies:** phase 1 auth, phase 2 pets.
- **Security:** secret never stored or returned; column grant hides hash and session id; same 403 for unknown device and wrong secret; RLS two-user tests.
- **Tests:** `supabase/tests/40_phase4_devices.sql`, `device-handlers.test.ts`, `device-handlers.pg.test.ts`.
- **Phase:** 4. **Status:** done.

## P4-02 Presence engine with leases and deterministic conflict resolution

- **Goal:** exactly one primary body, chosen automatically or manually (criterion 8).
- **Description:** `resolvePresence` in `packages/core/src/presence`, heartbeats with `seq`, `presence_sessions` with optimistic concurrency, lazy evaluation on reads, `PUT /api/v1/presence`.
- **Requirements:** manual choice always wins; stickiness against flapping; works without OS-wide activity (iOS); defaults documented in `docs/DEVICE_PROTOCOL.md`.
- **Acceptance:** simulated-clock tests for takeover, timeout, manual choice, disable/remove; property test: deterministic, at most one primary, stable fixpoint.
- **Dependencies:** P4-01.
- **Security:** server decides; clients only report signals.
- **Tests:** `packages/core/src/presence/presence.test.ts`, handler tests.
- **Phase:** 4. **Status:** done.

## P4-03 Travel animation, offline/reconnect

- **Goal:** the pet visibly travels between devices; clients recover after network loss.
- **Description:** client device session (`createDeviceSession`) with backoff, replay handling and revocation; realtime presence hints; arrive/depart animation in web, mobile and desktop; desktop overlay hides while the pet is elsewhere, tray/panel "Call pet here".
- **Acceptance:** criterion 5 (presence hints reach all clients), reconnect refetch, backoff capped at 5 min.
- **Dependencies:** P4-02.
- **Security:** replay protection by `seq`; revoked devices never re-register by themselves.
- **Tests:** `packages/core/src/presence/session.test.ts`.
- **Phase:** 4. **Status:** done; manual run against a hosted Supabase project pending (blocker in `docs/PROGRESS.md`).
