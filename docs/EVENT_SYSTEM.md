# Event system

## Envelope (Zod schema `EventEnvelope` in `packages/protocol`)

| Field            | Type                                         | Note                                                                                                       |
| ---------------- | -------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `eventId`        | UUID                                         | unique, used for deduplication                                                                             |
| `type`           | string                                       | e.g. `pet.fed`, dotted lowercase                                                                           |
| `schemaVersion`  | int ≥ 1                                      | per type                                                                                                   |
| `occurredAt`     | ISO 8601 UTC                                 |                                                                                                            |
| `userId`         | UUID                                         | tenant                                                                                                     |
| `petId`          | UUID \| null                                 |                                                                                                            |
| `deviceId`       | UUID \| null                                 |                                                                                                            |
| `runtimeId`      | UUID \| null                                 |                                                                                                            |
| `source`         | `server` \| `worker` \| `runner` \| `client` | clients only send commands; `client` marks client-originated facts such as presence pings, still validated |
| `payload`        | object                                       | validated per type                                                                                         |
| `correlationId`  | UUID                                         | links command → events → agent run                                                                         |
| `idempotencyKey` | string \| null                               | from the command                                                                                           |
| `sensitivity`    | `low` \| `medium` \| `high`                  | drives retention and minimisation                                                                          |

## Commands vs events

A client sends a **command** (a request). The server validates it and writes the authoritative **events**. A client never authorises rewards, experience or paid agent actions.

```mermaid
sequenceDiagram
  participant Client
  participant API
  participant DB as events (outbox)
  participant RT as Realtime
  participant Worker
  Client->>API: command pet.feed
  API->>DB: insert pet.fed (same tx as state change)
  DB-->>RT: broadcast pet:<id>
  RT-->>Client: pet.fed hint (all devices)
  DB-->>Worker: poll unprocessed events (phase 5)
  Worker->>DB: follow-up events (e.g. agent.task.created)
```

## Initial event types

`user.created`, `pet.created`, `pet.hatched`, `pet.fed`, `pet.mood.changed`, `pet.energy.changed`, `pet.level.up`, `pet.evolved`, `pet.activity.started`, `pet.activity.completed`, `device.connected`, `device.disconnected`, `device.activity.changed`, `device.presence.changed`, `runtime.connected`, `runtime.disconnected`, `notification.received`, `agent.task.created`, `agent.task.started`, `agent.task.completed`, `agent.task.failed`, `agent.approval.requested`, `skill.installed`, `memory.created`.

Implemented so far: `pet.created`, `pet.hatched`, `pet.fed`, `pet.level.up`, … (phase 2, see `docs/LIFE_ENGINE.md`) `device.presence.changed` (phase 4: payload `version`, `primaryDeviceId`, `manualDeviceId`, `reason`, `transition`; ids only, sensitivity `low`) `chat.changed` (ADR 0038: a conversation was opened, deleted or edited; broadcast hint only, ids only) and `chat.message.created` (phase 5: for messages of the pet and of the user, payload `messageId` only, never content; sensitivity `low`; broadcast on `pet:<id>`, clients refetch `GET /chat`). Not a stored event but only a broadcast on the same topic: `pc.command.changed` (ADR 0031: command id, device id and status, never the sentence).

## Storage

MVP: Postgres outbox table with Supabase Realtime broadcast (ADR 0004). Consumers track their position by `processed_at` / cursor. A broker may follow later (new ADR).

## Versioning

`type` + `schemaVersion` select the payload schema. New versions are additive; old versions stay readable until their retention ends.
