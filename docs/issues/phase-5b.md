# Phase 5b – Personal Runner

## P5B-01 Runner protocol and pairing

- **Goal:** a user connects their own runner with a one-time code; the runner has its own revocable identity (plan 11.6, criterion 19).
- **Description:** ADR 0009 accepted (HTTPS polling, per-request Ed25519 signatures instead of access tokens); `packages/protocol/src/runner.ts`; tables `runtimes`, `runtime_pairing_codes`; `/api/v1/runner/pair`, `/runtimes`, `/runtimes/pairing`, `/runtimes/<id>`.
- **Acceptance:** codes are single use, expire after 10 min, at most 5 open codes and 5 active runners; unknown, revoked and badly signed runners get the same 403; replays and clock skew are refused.
- **Security:** codes stored as SHA-256 only; no client access to pairing codes; `last_seq` hidden by column grant.
- **Tests:** `supabase/tests/60_phase5b_runner.sql`, `runner-handlers.test.ts`, `packages/agent/src/runner.test.ts`.
- **Status:** done.

## P5B-02 Task hand-off, signed envelopes, results

- **Goal:** chat replies and check-ins can be written by the user's runner with allowed providers only.
- **Description:** provider mode `runner`; worker builds the prompt and hands off; claim leases one task with a fresh nonce and returns a server-signed envelope; result checked (lease, nonce, provider), filtered and written by the server; unclaimed tasks end after 5 min with a notice; nonce cleared when the task ends.
- **Acceptance:** end-to-end against real SQL: message → hand-off → claim → model → reply in chat, run recorded as user-paid; a second result for the same nonce is refused.
- **Tests:** `runner-handlers.pg.test.ts`, `agent.test.ts`, SQL tests.
- **Status:** done.

## P5B-03 Runner app (`apps/runner`)

- **Goal:** runnable on a PC, server or NAS; Docker image for amd64 and arm64.
- **Description:** CLI `pet-runner` (pair, run, status, pause, resume, unpair); providers OpenRouter/OpenAI/Anthropic with own key, Ollama/LM Studio/OpenAI-compatible (local inference via the OpenAI-compatible adapter); identity file 0600, optional passphrase encryption; local limits and audit log without content; exits with code 3 when revoked.
- **Acceptance:** CLI test pairs, answers a signed task with a (mocked) local model and stops on revoke; CI builds the multi-arch image.
- **Tests:** `apps/runner/src/runner.test.ts`, CI job `runner-image`.
- **Status:** done. Not in MVP: offline queue, QR pairing, Unraid template, installers, OS keychain.

## P5B-04 Web management, kill switch, export

- **Goal:** runners are visible and revocable (criterion 13), stoppable (criterion 21), exported (criterion 17).
- **Description:** web page `/runners` (pairing code with command, list with online state, revoke, provider mode, local-model consent, runner kill switch); export format 5 with `ai.runtimes`.
- **Tests:** handler tests, `ai.test.ts` (export drops `last_seq`, nonces, requests), SQL deletion test.
- **Status:** done. Mobile shows no runner page yet (web only).
