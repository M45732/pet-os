# 0009 Personal Runner protocol

- Status: Proposed (final in Phase 5b)
- Date: 2026-12-14

## Context

The runner runs on user-controlled machines, may only open outbound connections, and accepts only signed, single-use, time-limited tasks for its own user (MASTER_PROMPT 11.6).

## Decision (proposed)

- Pairing: the dashboard issues a one-time code (10 min, single use). The runner generates an Ed25519 key pair and sends the public key with the code; the server returns a runtime id and a short-lived access token (15 min), renewed with a signed challenge.
- Transport: outbound WebSocket over TLS to the API; HTTPS long-polling as fallback. No inbound ports.
- Messages: versioned Zod schemas in `packages/protocol` (`runner.v1.*`). Every task envelope carries `task_id`, `user_id`, `runtime_id`, `allowed_tools`, `budget`, `nonce`, `expires_at` and a server signature (Ed25519). Results are signed by the runner key and validated by the server before any state change.
- Heartbeat every 30 s; lease 90 s. Revocation invalidates the runtime id and all tokens; the kill switch is a server message plus a local flag file.

## Alternatives

- mTLS client certificates: strong, but hard to set up on NAS/Unraid for users.
- Server-Sent Events + POST: simpler than WebSocket, but two channels to secure.

## Consequences

Contract tests in `packages/protocol` exercise both sides. Licence of runner and protocol still open (O-3).
