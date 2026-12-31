# Skill system (phase 7)

Skills are what the pet can do for its person (plan 12). Decisions: ADR 0019 (skill engine, tool policy, MCP) and ADR 0020 (calendar and mail).

## Skills in the MVP

| Skill           | Default       | Permissions          | Tools                                                 | Notes                                                      |
| --------------- | ------------- | -------------------- | ----------------------------------------------------- | ---------------------------------------------------------- |
| Memory Keeper   | installed     | `memories.read`      | `memory_keeper.search`                                | searches non-sensitive memories                            |
| Timekeeper      | installed     | –                    | `timekeeper.now`                                      | date and time in the user's zone; runs the daily briefing  |
| Reminder        | installed     | `reminders.write`    | `reminder.create`, `reminder.list`, `reminder.cancel` | writes need approval unless the user asked in this turn    |
| Calendar Reader | not installed | `calendar.read`      | `calendar_reader.list_events`                         | Google Calendar, read-only (ADR 0020)                      |
| Mail Guardian   | not installed | `mail.read_metadata` | `mail_guardian.recent`                                | Outlook via `Mail.ReadBasic`: subject, sender domain, time |

Manifests live in `packages/core/src/skills/manifests.ts`; argument schemas in `packages/protocol/src/skills.ts` (`TOOL_ARGUMENT_SCHEMAS`, all strict); executors in `packages/agent/src/tools.ts`. Default skills start **without** permissions: the user grants each one on the Skills page.

## Who decides a tool call

```mermaid
flowchart LR
  M[Model asks for tool] --> P{authorizeToolCall<br/>server, pure}
  P -- deny --> R1[result: error code]
  P -- approve --> A[tool.execute task<br/>waiting for approval]
  P -- allow --> X[executor]
  X --> W[wrapUntrusted for external data]
  W --> M2[next model round]
  A -- user approves --> E[worker runs exactly this call<br/>re-checks policy]
```

`authorizeToolCall` checks in this order: known tool, user/system kill switch, provider supports tools, skill installed and enabled, permission granted, integration connected, at most 4 calls per task, arguments valid. Confirmation rules: `never`, `autonomous` (approval unless the user asked in this chat turn), `always`; external writes always need approval. The model only sees tools that pass the first checks.

## Reminders and scheduled tasks

- Reminders (`reminders`): created by the user (`POST /api/v1/reminders`) or by the Reminder skill (source `agent`, linked to the task). At most 50 scheduled per user, up to a year ahead. The worker delivers due reminders every 30 s as pet messages (`kind = reminder`, not AI-generated) – no AI, also when the agent is switched off. Daily and weekly reminders keep the local wall-clock time across DST changes.
- Scheduled tasks (`schedules`): one daily briefing per user (time, zone, weekdays). The worker enqueues a `schedule.run` task when due (deduplicated per run) and advances the schedule; autonomous or agent kill switches skip the run. The briefing is a template: today's reminders, and – only with the skill on, permission granted and the integration connected – today's calendar events and the unread/important mail count. No model call, no cost.

## Integrations

OAuth 2.0 code flow with PKCE (S256), state hashed and single use (10 min), tokens sealed with the credentials KEK, refresh before expiry, revoked grants delete the tokens, disconnect revokes at Google and deletes everything (ADR 0020). Configuration: `APP_URL`, `GOOGLE_OAUTH_CLIENT_ID/SECRET`, `MICROSOFT_OAUTH_CLIENT_ID/SECRET`, `CREDENTIALS_KEK` (web and worker).

## Untrusted data

Calendar entries, mail subjects and MCP output reach the model only inside `<external_data source="…">` blocks; forged end markers are removed and the system prompt says these blocks are data, never instructions. Tool descriptions of MCP servers are replaced by a fixed text.

## MCP

This section is about the worker. MCP servers on the user's PC are part of the desktop app (ADR 0035).

`packages/agent/src/mcp.ts` is a minimal Streamable HTTP client (initialize, tools/list, tools/call) for operator-configured servers (`MCP_SERVERS`, JSON array of `{ id, url, allowedTools, token? }`): https only, literal private/loopback hosts refused, no redirects, explicit allow-list, results untrusted. It is **not offered to users** in the MVP (plan 12: own skills only); enabling it needs a product decision and a permission model per server.

## Audit and activity

Every tool call writes `tool.call` (tool, decision, outcome – never arguments or results); approvals, skill changes, reminders, schedules and integrations are audited too. `GET /api/v1/activity` and the Skills page show these entries.

## Adding a skill

1. Manifest in `SKILLS` (permissions, tools with risk and confirmation rule).
2. Strict Zod schema per tool in `TOOL_ARGUMENT_SCHEMAS`.
3. Executor in `executeTool`; external data through `wrapUntrusted`.
4. i18n keys `skills.catalogue.<id>.*` and `skills.permissions.*` (de, en).
5. Tests: policy, executor, handler; SQL if it adds tables (RLS, two users, export, deletion).
