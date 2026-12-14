# Architecture

Status: target architecture for the MVP (phases 0–5b). Decisions: `docs/adr/`.

## 1. System overview

```mermaid
flowchart TB
  subgraph Clients
    W[Web app<br/>Next.js on Vercel]
    M[Mobile app<br/>Expo]
    D[Desktop app<br/>Tauri 2, phase 3]
  end
  subgraph Server["Server (authoritative)"]
    API[HTTP API + commands<br/>Next.js route handlers]
    WK[Worker<br/>Railway, phase 5]
    DB[(Supabase Postgres<br/>RLS, events outbox)]
    RT[Supabase Realtime<br/>Broadcast, private channels]
    AU[Supabase Auth]
  end
  R[Personal Runner<br/>user-controlled, phase 5b]
  AI[(AI providers<br/>via adapters + policy registry)]

  W & M & D -- "read (RLS) / commands" --> API
  W & M & D -- "auth" --> AU
  W & M & D -- "subscribe pet:<id>" --> RT
  API --> DB
  WK --> DB
  DB -- "broadcast trigger" --> RT
  WK --> AI
  R -- "outbound WebSocket, signed tasks" --> API
  R --> AI
```

## 2. Responsibilities

- **Server is authoritative** for identity, accounts, personality, memories, growth, inventory, skills, game state, permissions, devices, agent tasks, runtimes, subscriptions, entitlements, events.
- **Clients** render, animate, collect input, read local sensors (only with permission), execute approved local actions, show widgets and notifications.
- The agent never depends on a client being online.

## 3. Read and write paths

```mermaid
sequenceDiagram
  participant C as Client
  participant A as API (route handler)
  participant P as packages/core
  participant DB as Postgres
  participant RT as Realtime
  C->>A: POST command + Idempotency-Key (Zod-validated)
  A->>A: authenticate session, rate limit
  A->>DB: lookup command_requests(key)
  alt already processed
    DB-->>A: stored response
  else new
    A->>P: domain decision (pure, deterministic)
    A->>DB: transaction: state + events outbox + audit_logs + command_requests
    DB-->>RT: broadcast pet:<id> {event_id, state_version}
  end
  A-->>C: result
  RT-->>C: hint on all devices → refetch / apply newer state_version
```

- Reads: clients read own rows through Supabase with RLS, or through API routes.
- Writes: only commands (ADR 0010). Authoritative tables have no client write policies.
- Logic lives once in `packages/*` and runs in API (synchronous commands) and worker (asynchronous/scheduled work).
- Service-role key only in server routes and worker; every privileged access checks tenant and permission itself.

## 4. Sync and robustness

- `pets.state_version` increases monotonically; clients drop older states; the server wins.
- Optimistic UI only for cosmetic effects, never for rewards, experience or costs.
- Reconnect with exponential backoff and jitter; events deduplicated by `event_id`.
- Leases for worker tasks, presence and runners expire; tasks are reassigned.

## 5. Life engine (phase 2)

A pure function `simulate(state, from, to, seed, rulesVersion)` with a seeded PRNG. State is computed lazily on access and at scheduled transitions; no per-second DB writes, no worker per pet. Needs have floors; long absence leads to fast recovery, never death or permanent illness.

```mermaid
stateDiagram-v2
  [*] --> Egg
  Egg --> Hatching: hatch command
  Hatching --> Alive
  state Alive {
    [*] --> Idle
    Idle --> Sleeping: energy low / night
    Sleeping --> Idle: rested
    Idle --> Eating: feed
    Idle --> Playing: play
    Eating --> Idle
    Playing --> Idle
    Idle --> Exploring: curiosity high (simulated)
    Exploring --> Idle
    Idle --> Working: agent task running
    Working --> Idle
  }
```

## 6. Runtime and provider selection (phase 5)

```mermaid
flowchart TD
  T[Agent task] --> M{User runtime mode}
  M -- managed_cloud --> RW[Railway worker]
  M -- personal_* / self_hosted --> RN[Personal Runner]
  RW --> A1{Auth type}
  RN --> A2{Auth type}
  A1 -- managed_api / user_api_key --> PR[Policy registry check]
  A2 -- user_api_key / local_inference / official_subscription_oauth --> PR
  PR -- "approved & combination allowed & budget ok" --> X[Execute via provider adapter]
  PR -- otherwise --> DENY[Reject: default deny]
```

## 7. Permission check (every tool call and local action)

```mermaid
flowchart LR
  Req[Tool call / local action] --> S{Skill installed?}
  S -- no --> N[Deny]
  S -- yes --> P{Permission granted?}
  P -- no --> N
  P -- yes --> C{Device/runtime has capability?}
  C -- no --> N
  C -- yes --> B{Budget left?}
  B -- no --> N
  B -- yes --> K{Kill switch off?}
  K -- no --> N
  K -- yes --> A{Needs approval?}
  A -- yes --> W[waiting_for_approval]
  A -- no --> E[Execute + audit]
```

## 8. Repository structure

Target structure: MASTER_PROMPT 5.4. MVP start (ADR 0012): `apps/web`, `apps/mobile`, `packages/{config,protocol,core,database,api-client,i18n}`, `supabase/`. `apps/desktop` from phase 3, `apps/worker` when timed processing is needed, `apps/runner` from phase 5b. No empty placeholders.

Dependency rules (checked in CI for cycles):

- `core` → `protocol` only (plus Zod). No React, Expo, Next.js, Tauri, Supabase.
- `protocol` → Zod only.
- `database` → `protocol` types, `@supabase/supabase-js` types.
- `api-client` → `protocol`.
- apps → any package; packages never import apps.

## 9. Further diagrams

- Authentication: `docs/SECURITY_MODEL.md`
- Event flows: `docs/EVENT_SYSTEM.md`
- Database relations: `docs/DATABASE.md`
- Device communication and presence: `docs/DEVICE_PROTOCOL.md` (phase 4, outline in `docs/issues/`)
- Agent tasks: `docs/AGENT_ENGINE.md` (phase 5)
