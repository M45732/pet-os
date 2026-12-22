# 0006 Agent framework: Mastra core behind our own policy layer

- Status: Superseded by [0017](0017-own-agent-loop.md) (2026-12-19)
- Date: 2026-12-14

## Context

The plan prefers Mastra. Facts (checked 2026-12-14 via GitHub search API, code not reviewed): `mastra-ai/mastra` is active (last push 2026-12-14), licence shown as NOASSERTION because the repo mixes Apache-2.0 core with the Mastra Enterprise License in `ee/` directories (per MASTER_PROMPT 4.4; licence files still to be read at a pinned commit).

## Decision (proposed)

- Use Mastra core packages for agent loop, tool calling and workflows, never anything from `ee/` paths. A lint rule forbids imports matching `@mastra/*/ee` and any package whose licence is not Apache-2.0/MIT.
- Tenancy, authorization, tool policy, budgets and audit live in our `agent-engine` code and wrap every Mastra call. A run receives a context bound to exactly one user and one pet.
- The spike in Phase 5 must show: per-run isolation, durable workflow resume after a worker restart using our `agent_tasks` table, tool calls gated by our policy before execution.

## Alternatives

- Vercel AI SDK + own workflow layer: smaller dependency, we already own the queue (ADR 0005); more code for multi-step tools and memory.
- Letta: strong memory model, but a separate server process and Python stack.

## Consequences

If the spike fails one criterion, we switch to the AI SDK alternative without changing the domain packages.
