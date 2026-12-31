# Agent engine (phase 5, tools in phase 7)

The pet's AI runs in a separate worker process (`apps/worker`), never in a web request. Rules live in `packages/core/src/ai` (framework-free, unit-tested); execution lives in `packages/agent` (server only). Decision record: ADR 0017.

## Flow of a chat message

1. `POST /api/v1/chat` validates `SendChatCommand` (max 2,000 characters) and runs `planChatTurn` from core:
   - **crisis** (acute or concern, DE/EN patterns) → a fixed, rule-based answer with region-specific helplines; no model call (`docs/SAFETY_AND_WELLBEING.md`);
   - **disclosure** ("are you human / an AI?") → a fixed truthful answer;
   - **kill switch** (user or system `agent`) → a notice, no task;
   - otherwise → **model**: enqueue a `chat.reply` task.
2. `app_chat_send` stores the user message, the immediate reply (if any) and the task in one transaction with the idempotency key.
3. The worker claims the task, builds the prompt, calls the provider, filters the output and calls `app_complete_task`, which stores the reply and emits `chat.message.created` (realtime hint on `pet:<id>`).
4. Clients refetch `GET /api/v1/chat` on the hint; while a reply is pending they also poll.

In provider mode `desktop` step 3 runs on the user's PC with the user's ChatGPT plan: `POST /chat/replies/claim` leases the task and returns the prompt, `POST /chat/replies/<taskId>` takes the answer; prompt, filter and storage stay on the server (ADR 0034).

## Tasks

Types: `chat.reply`, `proactive.checkin`, `memory.save`. States: `pending → running → completed | failed | cancelled`, plus `waiting_for_approval` (plan 10).

| Rule           | Value                                                                                                                  |
| -------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Claim          | `app_claim_tasks(worker, limit, lease)`: `FOR UPDATE SKIP LOCKED`, at most one running task per user                   |
| Lease          | 60 s, renewed every 20 s while the task runs; a lost lease aborts the run (`LeaseLostError`)                           |
| Crash recovery | expired leases return to `pending` with exponential backoff; after `max_attempts` the task fails with a notice         |
| Timeout        | 45 s per model call (`AbortController`)                                                                                |
| Idempotency    | `dedupe_key` unique per user (e.g. `proactive:<hour>`); command keys via `command_requests`                            |
| Kill switches  | checked at claim (system and user) and again before the model call; `agent` cancels open tasks and approvals           |
| Approvals      | `agent_approvals` with expiry; expired approvals are closed at claim time                                              |
| Logging        | one `agent_runs` row per attempt: provider, model, auth type, tokens, cost, outcome, duration; **no prompt or answer** |

## Provider selection

1. User mode `byok` with an active connection → decrypt the key (envelope encryption, ADR 0008) and use the user's provider; costs are user-paid.
2. Otherwise the managed provider of the environment (`AI_MANAGED_PROVIDER`, default `openrouter` in staging and production; `stub` only in development and test).
3. `canActivate` checks the registry for environment, runtime mode, auth type and consents before anything is sent. Managed use requires the user's `ai_processing` and `third_country_transfer` consents and known pricing.

## Budgets (criterion 15)

All amounts are integer micro-USD. Defaults: 50,000 per day (0.05 USD), 1,000,000 per month (1 USD); user limits are capped at 500,000 and 10,000,000. Before a managed call the worker checks spent + worst case (prompt tokens estimated, max output tokens) against both limits; on overrun the task fails with a notice and no request is made. After the call the recorded cost is `max(computed from tokens × price, provider-reported cost)`. BYOK and local runs are counted but not limited.

## Prompt

`buildPrompt` assembles: role and rules (AI disclosure, no human claims, no romance, crisis handling, locale), a compact personality summary, up to the most relevant memories (no sensitive ones without consent), the last 16 messages. The model may append at most two `[[remember: …]]` tags; they are stripped from the visible reply and become `memory.save` approval tasks (criterion 12).

## Output filter

After the model (`finalizeModelReply`): remove remember tags; an answer that claims to be human is replaced by the truthful disclosure answer, romantic or sexual content and empty answers by a neutral fallback. Crisis handling never depends on the model: it is decided before the call (step 1).

## Proactive check-ins (plan 25)

The worker schedules `proactive.checkin` at most once per hour per pet (`dedupe_key`), only when: opt-in is on, the daily maximum (default 2) is not reached, the local time (IANA zone) is outside quiet hours (default 21:00–08:00), the last check-in is at least 3 h ago, there was no chat in the last hour, the pet has hatched, and no kill switch is set. The conditions are re-checked right before the model call.

## Worker

`apps/worker` is a small Node process (bundled with esbuild, `Dockerfile` included): it polls `app_claim_tasks`, runs up to `WORKER_CONCURRENCY` tasks, renews leases, schedules check-ins, purges expired memories and stops cleanly on `SIGTERM`. Logs are JSON lines without content. Configuration: `docs/DEPLOYMENT.md`.

## Tools, reminders and schedules (phase 7)

- Chat replies with a tool-capable provider get the tools the policy allows (`toolsForModel`, `docs/SKILL_SYSTEM.md`). Up to 4 tool calls per task; each further round is checked against the budget; the final round has no tools. `agent_runs.tools` lists the tools used; each call is audited (`tool.call`).
- Proactive check-ins and personal runners do not use tools.
- `schedule.run` builds the daily briefing from a template (no model). `tool.execute` runs an approved call without the model after re-checking the policy.
- Every 30 s the worker delivers due reminders (`app_deliver_due_reminders`) and enqueues due schedules (`app_fire_due_schedules`).
