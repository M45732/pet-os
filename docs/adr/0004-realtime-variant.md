# 0004 Realtime: Broadcast from Database on private channels

- Status: Accepted
- Date: 2026-12-14

## Context

All clients must show the same pet state (MVP criterion 5). Supabase offers "Postgres Changes" and "Broadcast" (including "Broadcast from Database" via `realtime.broadcast_changes()` / `realtime.send()`).

Facts (checked 2026-12-14): Supabase calls Broadcast "the recommended method for scalability and security"; database-triggered broadcasts use private channels that require RLS policies on `realtime.messages`. Source: https://supabase.com/docs/guides/realtime/subscribing-to-database-changes and https://supabase.com/docs/guides/realtime/migrate-from-postgres-changes

## Decision

- Authoritative changes emit an outbox event (table `events`) in the same transaction. A trigger broadcasts a minimal payload (`event_id`, `type`, `pet_id`, `state_version`) on the private topic `pet:<pet_id>`.
- `realtime.messages` RLS allows a user to join only topics of pets they own.
- Clients treat a broadcast as a hint: they fetch the current state (or apply the payload if `state_version` is newer) and drop older versions.

## Alternatives

- Postgres Changes: simplest, but every change is checked against RLS per subscriber, which Supabase documents as a scaling bottleneck.
- Own WebSocket server on Railway: full control, more infrastructure.

## Consequences

Needs a trigger per broadcasting table and RLS on `realtime.messages`. Implemented in Phase 2 with the first pet tables.
