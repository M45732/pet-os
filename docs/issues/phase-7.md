# Phase 7 – Useful Agent

## P7-01 Skill engine and tool policy

- **Goal:** modular skills with tools; permissions enforced on the server, outside the model (plan 12, 24.2).
- **Description:** manifests in `@pet-agent/core`, strict argument schemas, `authorizeToolCall`, `installed_skills`, `PATCH /api/v1/skills/<id>`, Skills page; tool loop in the worker for OpenAI-compatible and Anthropic tool calling (ADR 0019).
- **Acceptance:** disabled skills, missing permissions, unknown tools and bad arguments are refused without running; at most 4 calls per task; only usable tools are offered; uninstalling revokes permissions.
- **Security:** policy is pure and server-side; audit without arguments; budget re-checked per round.
- **Tests:** `packages/core/src/skills/skills.test.ts`, `packages/agent/src/skills.test.ts`, `apps/web/src/lib/api/skill-handlers.test.ts`, `supabase/tests/80_phase7_skills.sql`.
- **Status:** done.

## P7-02 Reminders

- **Goal:** the pet reminds its person at the right time (plan 12: Reminder skill).
- **Description:** `reminders` table; user API and Reminder skill; delivery by the worker as pet messages; daily/weekly recurrence in local time.
- **Acceptance:** due reminders are delivered once; recurrence keeps local time across DST; limit 50; other users cannot see or cancel.
- **Tests:** SQL suite (delivery, recurrence, RLS), `skills.pg.test.ts` (tool call → reminder → delivery against PostgreSQL).
- **Status:** done.

## P7-03 Scheduled tasks (daily briefing)

- **Goal:** a morning overview without AI cost.
- **Description:** `schedules`, `app_fire_due_schedules`, `schedule.run` task, template briefing from reminders, calendar and mail.
- **Acceptance:** fires once per due time, advances, respects kill switches; uses integrations only with skill, permission and connection.
- **Tests:** SQL suite, `skills.test.ts`, `skills.pg.test.ts`.
- **Status:** done.

## P7-04 Calendar and e-mail integrations (max. two)

- **Goal:** read-only Google Calendar and Outlook mail metadata (plan 23, ADR 0020).
- **Description:** OAuth with PKCE and hashed single-use state, sealed tokens, refresh, revocation, disconnect; Calendar Reader and Mail Guardian skills.
- **Acceptance:** tokens never reach clients or logs; denied consent saves nothing; revoked grants delete tokens; only configured providers are offered.
- **Security:** minimal read scopes; mail without bodies or full addresses; untrusted wrapping.
- **Tests:** `skills.test.ts` (OAuth, refresh, revocation, normalisation), `skill-handlers.test.ts` (round trip, single-use state, disconnect), SQL suite (no client access to tokens or states).
- **Status:** done in code; needs owner app registrations (Google OAuth verification for the sensitive scope, Microsoft Entra app) before real use.

## P7-05 Confirmations and audit log

- **Goal:** the person decides about actions; everything the pet does is visible (plan 24.2).
- **Description:** `tool.execute` approvals on the existing approval flow; activity log from `audit_logs`.
- **Acceptance:** approved calls run exactly as approved and re-check the policy; activity shows tool, decision and outcome only.
- **Tests:** `skills.test.ts`, SQL suite, `skill-handlers.test.ts`.
- **Status:** done.

## P7-06 MCP adapter

- **Goal:** MCP through a modular tool adapter (plan 4.4).
- **Description:** minimal Streamable HTTP client with SSRF guard, allow-list and untrusted results; operator-configured, off for users in the MVP.
- **Tests:** `skills.test.ts` (allow-list, session header, SSE response, unsafe URLs, error handling).
- **Status:** done (experimental; activation for users is a product decision).
