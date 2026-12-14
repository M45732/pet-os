# 0001 Record architecture decisions

- Status: Accepted
- Date: 2026-12-14

## Context

The project is built across many agent sessions (MASTER_PROMPT 0.6). Decisions must survive a session and be reviewable by the owner.

## Decision

Every reversible technical decision is recorded as an ADR in `docs/adr/`. Irreversible decisions, paid accounts, licence questions and product decisions are not decided in an ADR alone: they are raised with the owner first (MASTER_PROMPT 0.5).

## Alternatives

- Decisions only in PR descriptions: lost after merge, hard to find.
- A single ARCHITECTURE.md changelog: mixes current state with history.

## Consequences

New ADRs are added in the same PR as the change they justify. A changed decision gets a new ADR that supersedes the old one.
