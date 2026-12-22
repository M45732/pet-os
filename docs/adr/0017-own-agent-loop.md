# 0017 Own minimal agent loop instead of Mastra

- Status: Accepted
- Date: 2026-12-19
- Supersedes: [0006](0006-agent-framework.md)

## Context

ADR 0006 proposed Mastra core behind our policy layer, to be confirmed by a Phase 5 spike with three criteria: per-run isolation, durable resume after a worker restart using our `agent_tasks` table, and tool calls gated by our policy before execution.

What Phase 5 actually needs (MASTER_PROMPT 9, 10, 11, 26): one model call per chat reply or check-in, no model-driven tool calls yet (memory proposals become approval tasks, criterion 12), hard budgets per user, a default-deny provider registry, a deterministic safety layer before and after the model, and crash-safe execution with leases.

All of that sits in our own code either way: the queue (ADR 0005), budgets, registry, safety, memory rules and approvals. A framework would only contribute the model call and a tool loop we do not use yet, while adding a dependency whose repository mixes Apache-2.0 code with an enterprise licence (`ee/` directories), which we would need to police by lint rule.

## Decision

- The agent loop is our own code: `packages/core/src/ai` (pure rules: registry, safety, budget, memory, personality, prompt, proactive, chat planning) and `packages/agent` (server only: provider adapters, envelope crypto, task processing, worker loop).
- Provider adapters speak plain HTTP (`fetch`) to OpenAI-compatible endpoints (OpenRouter, OpenAI) and the Anthropic Messages API. No provider SDK.
- Durability comes from `agent_tasks` with leases, `SKIP LOCKED` claims, lease renewal and recovery of expired leases with backoff (`app_claim_tasks`).
- The three spike criteria are covered by our own tests: isolation (`app_task_context` returns data for exactly one user and pet; RLS tests), resume after restart (`packages/agent/src/worker.pg.test.ts`), policy before execution (`canActivate` and the budget check run before every provider call; `agent.test.ts`).

## Alternatives

- Mastra core: re-evaluate when the agent needs multi-step tool calling with model-chosen tools (Phase 7, Useful Agent). A new ADR is required then, including a licence check at a pinned commit.
- Vercel AI SDK: same reason; it would replace only the adapters.

## Consequences

- Fewer dependencies, no licence boundary to police, full control over budgets and logging (no prompts in logs).
- We own the adapter code and must follow API changes ourselves; adapters are small and covered by unit tests with mocked `fetch`.
- Phase 7 may add a tool loop; the adapter contract (`ProviderAdapter.generate`) stays stable.
