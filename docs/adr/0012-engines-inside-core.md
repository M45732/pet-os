# 0012 Engines start as modules in packages/core

- Status: Accepted
- Date: 2026-12-14

## Context

The target structure lists many `*-engine` packages. Empty packages add build and CI cost without value.

## Decision

Life, personality, memory, presence and other engines start as folders inside `packages/core/src/` with their own `index.ts`. An engine becomes its own package only when it gets its own dependencies or its own consumers (e.g. the runner should not pull the full core); that move gets an ADR. `packages/core` stays framework-free: an ESLint rule forbids imports of React, React Native, Next.js, Expo, Tauri and Supabase there.

## Consequences

Fewer packages now; import paths `@pet-agent/core/<engine>` stay stable when an engine moves out (re-export).
