# 0009 Personal Runner protocol

- Status: Accepted (Phase 5b, 2026-12-19)
- Date: 2026-12-14, finalised 2026-12-19

## Context

The runner runs on user-controlled machines, may only open outbound connections, and accepts only signed, single-use, time-limited tasks for its own user (MASTER_PROMPT 11.6). The web API runs on Vercel functions, which cannot hold WebSocket connections.

## Decision

- **Pairing:** the web app issues a one-time code (8 characters, Crockford base32, 10 min, single use, stored as SHA-256 only, at most 5 open per user). The runner generates an Ed25519 key pair and sends the public key with the code to `POST /api/v1/runner/pair`; the server answers with a runtime id and the server's public key. At most 5 active runners per user.
- **Authentication: a signature per request instead of access tokens.** Every runner request carries `x-runtime-id`, `x-runtime-seq` (milliseconds, strictly growing, at most 5 min from server time) and `x-runtime-signature`, an Ed25519 signature over `pet-agent-runner-request-v1\nMETHOD\npath\nruntimeId\nseq\nsha256(body)`. The server stores the last sequence number, so a captured request cannot be replayed, and there is no bearer token that could leak. Unknown, revoked and badly signed runtimes get the same `403 runtime_unknown`.
- **Transport:** outbound HTTPS polling (claim every 5 s when idle, heartbeat every 30 s). No WebSocket (not available on the Vercel functions that serve the API), no inbound ports.
- **Tasks:** the worker builds the prompt as for managed AI and, when the user chose the runner, hands the task off (`executor = 'runner'`). A claim leases at most one task (90 s, renewed by heartbeats) with a fresh nonce and returns an envelope signed by the server key (`RUNNER_SIGNING_KEY`) over `pet-agent-runner-task-v1\n<payload>`. The payload names task, user, runtime, nonce, expiry, `allowedTools: []` and the providers the server allows for this user and runtime (registry, environment, consents, kill switches). The runner verifies signature, runtime, expiry, nonce (single use) and provider before it calls its model.
- **Results:** the runner posts text and token counts with the nonce. The server checks lease owner and nonce, checks the provider again, applies the same output filter and memory rules as the managed worker and writes the chat itself. Runner results never write state directly.
- **Revocation and kill switch:** revoking a runtime (web app) or the user's runner/agent kill switch stops claims and heartbeats; leased tasks go back to the queue. Locally, a `PAUSED` file or `PET_RUNNER_PAUSED` stops taking tasks.
- **Unclaimed tasks:** a handed-off task nobody claims within 5 minutes ends with a notice in the chat.
- Protocol schemas live in `packages/protocol/src/runner.ts` (`RUNNER_PROTOCOL_VERSION = 1`); the runner client, signatures and loop in `packages/agent`, the CLI in `apps/runner`.

## Alternatives

- Short-lived access tokens renewed with a signed challenge (the proposal): one more secret per runner and a renewal flow, without adding protection over per-request signatures.
- WebSocket: lower latency, but needs an always-on connection host next to Vercel. Can be added later behind the same envelopes.
- mTLS client certificates: strong, but hard to set up on NAS/Unraid for users.

## Consequences

- Chat replies through a runner take up to one poll interval longer (≤ 5 s).
- Contract tests run the real runner client against the API handlers (`runner-handlers.test.ts`) and against the real SQL functions (`runner-handlers.pg.test.ts`).
- Licence of runner and protocol still open (O-3); the package stays `UNLICENSED` until decided.
