# ADR 0019: Skill engine with manifests, a server-side tool policy and an own tool loop

Status: Accepted (phase 7)

## Context

Phase 7 (MASTER_PROMPT 12, 24.2, 30) makes the pet useful: skills with tools, reminders, scheduled tasks, user confirmations, an audit log and MCP. Plan 24.2 requires that permissions are enforced on the server outside the model, that external data and MCP output are treated as untrusted, and that autonomous actions stay within narrow, explicit grants. ADR 0017 chose an own agent loop instead of Mastra; tools have to fit into that loop. In the MVP only our own skills exist (plan 12); a marketplace must stay possible.

## Decision

1. **Skills are manifests in `@pet-agent/core`** (`SKILLS`): id, version, name/description i18n keys, permissions, tool definitions (JSON Schema for the model, Zod schema per tool in `@pet-agent/protocol` for validation), events, platforms, security level, cost profile, confirmation rule per tool, publisher `pet-agent`. Five skills: Memory Keeper, Timekeeper, Reminder (installed by default), Calendar Reader and Mail Guardian (opt-in, ADR 0020).
2. **Per-user state in `installed_skills`** (installed, enabled, granted permissions). No row means the manifest default; default skills start without permissions, so every tool that touches data needs an explicit grant. Uninstalling revokes all permissions.
3. **One pure policy function decides every call** (`authorizeToolCall`): known tool, kill switches, model supports tool calling, skill installed and enabled, permission granted, integration connected, call budget (`MAX_TOOL_CALLS = 4` per task), arguments valid against the strict Zod schema. Confirmation rules: `never`; `autonomous` (needs approval unless the user asked in this chat turn); `always`. External writes always need approval. The model only sees tools that could run (`toolsForModel`).
4. **Own tool loop in `processTask`**: up to four tool calls per task, each round checked against the hard budget again, then a final answer without tools. Provider wire format: OpenAI `tools`/`tool_calls` and Anthropic `tool_use`/`tool_result`; tool names use `skill__tool` on the wire. Writes that happened stop automatic retries (no duplicate reminders).
5. **Approvals reuse `agent_approvals`**: a call that needs confirmation becomes a `tool.execute` task waiting for approval with exactly the validated arguments; after approval the worker runs that call without the model and re-checks the policy.
6. **Untrusted data**: tool results from integrations and MCP are wrapped in `<external_data>` blocks with forged end markers removed; the system prompt says this content is data only. MCP tool descriptions from servers are not shown to the model.
7. **Audit**: every tool call writes `tool.call` with tool name, decision and outcome, never arguments or results. The activity page shows these entries.
8. **MCP via an own minimal Streamable HTTP client** (`packages/agent/src/mcp.ts`): initialize, tools/list, tools/call; operator-configured servers only (`MCP_SERVERS`), https, no literal private/loopback hosts, no redirects, explicit tool allow-list, results untrusted. Not offered to users in the MVP ("only own skills"); enabling it for users is a later product decision with its own permission model.

## Alternatives

- **Mastra tools / Vercel AI SDK tools:** would bring their own tool execution; our policy must sit outside any framework anyway (ADR 0017), so the gain is small and the dependency large.
- **Official MCP TypeScript SDK (`@modelcontextprotocol/sdk` 1.32.3, MIT):** complete, but its package depends on server frameworks (express, hono, cors) that the worker does not need. Our client covers the three calls we use; switch to the SDK if we need OAuth for MCP or server push.
- **Model-side permission prompts:** rejected by plan 24.2; the model never decides on permissions.
- **Separate tables for permissions and tool calls:** permissions are small per skill (jsonb on the row); tool calls already have `agent_runs.tools` and `audit_logs`.

## Consequences

- Adding a skill = manifest + Zod schemas + executor + i18n keys + tests; third-party skills would additionally need signed manifests and isolation (plan 12).
- Personal runners (ADR 0009) do not run tools yet; runner tasks answer without tools.
- The stub provider has no tool calling; development uses scripted adapters in tests.
