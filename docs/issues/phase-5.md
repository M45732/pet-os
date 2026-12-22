# Phase 5 – AI Companion

## P5-01 Worker with `agent_tasks` queue

- **Goal:** AI work runs outside web requests and survives worker restarts (criterion 11).
- **Description:** `apps/worker` (Node, esbuild bundle, Dockerfile); `packages/agent` worker loop; SQL `app_claim_tasks` (`SKIP LOCKED`, one running task per user), leases with renewal, recovery with backoff, `max_attempts`, `dedupe_key`.
- **Acceptance:** a task claimed by a crashed worker is completed by another one after the lease expires.
- **Security:** service role only; `app_task_context` scoped to one user and pet; logs without content.
- **Tests:** `packages/agent/src/worker.pg.test.ts`, `supabase/tests/50_phase5_ai.sql`.
- **Status:** done (no run on Railway: no project, owner decision).

## P5-02 Provider adapters and policy registry

- **Goal:** only approved providers can be activated (criterion 20).
- **Description:** registry in `packages/core/src/ai/registry.ts` (Zod-validated, default deny, environment configs, runtime overrides only disable); adapters for OpenAI-compatible APIs (OpenRouter, OpenAI), Anthropic Messages API, stub.
- **Acceptance:** staging and production enable only `openrouter`; restricted providers only in development and test; subscription providers never server-side.
- **Tests:** `ai.test.ts` (registry), `agent.test.ts` (adapters with mocked `fetch`).
- **Status:** done. OpenAI and Anthropic API terms still to be re-read (`docs/PROVIDER_COMPLIANCE.md`).

## P5-03 Managed AI via OpenRouter and BYOK

- **Goal:** BYOK with at least one provider, key encrypted and never sent to clients (criterion 18).
- **Description:** envelope encryption (AES-256-GCM, KEK from env, AAD per user/provider/connection, rotation via previous KEK); `/api/v1/ai/providers`; mode switch managed/BYOK in `/ai`.
- **Tests:** `agent.test.ts`, `ai-handlers.test.ts`, SQL grants.
- **Status:** done (no live call against OpenRouter: no key; owner provides).

## P5-04 Chat, personality and memory engine

- **Goal:** talk to the pet (criterion 9); memories visible, correctable, deletable (criterion 10); personality with bounded change (plan 8).
- **Description:** `/api/v1/chat`, `/memories`, `/personality`; web `/chat`, `/memories`, `/ai`; mobile `chat` and `memories` screens; `docs/AGENT_ENGINE.md`, `MEMORY_ENGINE.md`, `PERSONALITY_ENGINE.md`.
- **Tests:** core, handler and SQL tests.
- **Status:** done. Desktop chat not built (desktop panel points to web and mobile).

## P5-05 Approvals, cost limits, kill switches

- **Goal:** criteria 12, 15, 21.
- **Description:** memory proposals by the model need approval; budgets in micro-USD checked before each managed call; usage view; user and system kill switches for agent, autonomous tasks, sensors, runner.
- **Status:** done.

## P5-06 AI disclosure and crisis path

- **Goal:** criterion 22.
- **Description:** deterministic crisis detection with region-specific helplines, disclosure answer, output filter, AI marker in every client, consent step before the first chat.
- **Status:** done. Legal review of wording and helpline list by the owner before launch.

## P5-07 Proactive check-ins

- **Goal:** the pet may check in on its own, opt-in, with frequency limit and quiet hours (plan 25).
- **Status:** done (worker scheduling with `dedupe_key`, re-check before the model call).

## P5-08 ADR 0017: own agent loop instead of Mastra

- **Status:** done; closes the spike from ADR 0006.
