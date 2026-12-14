# 0002 Workspace manager: pnpm workspaces

- Status: Accepted
- Date: 2026-12-14

## Context

The monorepo holds a Next.js app, an Expo app and shared TypeScript packages; later a Tauri app, a worker and a runner. The plan asks to weigh Expo monorepo support and consistency with 5 Elements.

Facts (checked 2026-12-14):

- Expo configures Metro automatically for monorepos since SDK 52 and supports isolated installs (pnpm default) since SDK 54. Source: https://docs.expo.dev/guides/monorepos/
- 5 Elements uses npm workspaces for web and packages and keeps the Expo app out of the root workspace with its own `package-lock.json` and `file:` links plus `tsconfig` path overrides (commit df281ad).

## Decision

pnpm workspaces with a `catalog:` in `pnpm-workspace.yaml` for versions shared by several workspaces (React, TypeScript, Zod, Vitest). The Expo app is a normal workspace member. Version pinned via `packageManager` in the root `package.json` (Corepack).
Turborepo is not added yet; `pnpm -r` is enough at this size. Revisit when CI time hurts.

## Alternatives

- npm workspaces with the mobile app outside (5 Elements pattern): proven, but needs path hacks and two installs; React version drift between web and mobile is invisible.
- npm workspaces including mobile: hoisting conflicts between React Native and Next.js dependencies.
- Bun workspaces: fast, but less tooling maturity on Windows CI for the later Tauri build (unverified).

## Consequences

- One lockfile, one install, shared versions through the catalog. Web and mobile use the React version Expo SDK 58 requires.
- If isolated installs break a native module, fallback is `nodeLinker: hoisted` (documented by Expo).
- Deviates from 5 Elements; recorded in `docs/research/REFERENCE_PROJECTS.md`.
