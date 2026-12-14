# 0010 Commands as the only write path

- Status: Accepted
- Date: 2026-12-14

## Context

Clients must never write directly into authoritative tables (MASTER_PROMPT 5.2).

## Decision

- Every mutation is a command: `POST /api/v1/commands/<name>` or a resource route (e.g. `PATCH /api/v1/me/profile`), body validated by a Zod schema from `packages/protocol`, header `Idempotency-Key` (UUID) required for non-idempotent commands.
- The handler authenticates the Supabase session, runs domain logic from `packages/core`, writes in one transaction (Postgres function where atomicity matters), records an `audit_logs` row for security-relevant commands and stores the response under the idempotency key (`command_requests`, 24 h).
- RLS for authoritative tables grants clients `select` only; `insert/update/delete` policies are absent, so direct writes fail.
- Exception in Phase 1: `profiles.display_name` and `locale` are low-risk preferences; they still go through the command route for consistency.

## Alternatives

- Direct client writes with RLS `with check`: fast to build, but no place for idempotency, audit, rate limits or domain rules.
- Supabase Edge Functions as the command layer: a third backend (plan forbids without ADR).

## Consequences

Every write costs one HTTP round trip through Vercel. Domain logic is testable without a database.
