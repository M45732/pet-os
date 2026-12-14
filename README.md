# pet-agent

> Don't just use AI. Live with it.

A SaaS platform for personal AI agents that live as digital pets across web, desktop and mobile. Technical name `pet-agent` (repository `pet-os`); product name not decided yet.

**Status:** Phase 1 (SaaS foundation) — see [docs/PROGRESS.md](docs/PROGRESS.md).

## Quick start

```bash
nvm use            # Node 26
npm i -g pnpm@10   # Node 25+ ships without Corepack
pnpm install
cp apps/web/.env.example apps/web/.env.local   # fill in Supabase values
pnpm dev           # web on http://localhost:3000
pnpm --filter @pet-agent/mobile start          # Expo
pnpm check         # format, lint, typecheck, tests, cycles
```

Without Supabase values the apps start and show "not configured". Details: [docs/TESTING.md](docs/TESTING.md), [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## Start here

- Plan: [docs/MASTER_PROMPT.md](docs/MASTER_PROMPT.md)
- Vision: [docs/PRODUCT_VISION.md](docs/PRODUCT_VISION.md) · MVP: [docs/MVP.md](docs/MVP.md) · Roadmap: [docs/ROADMAP.md](docs/ROADMAP.md)
- Architecture: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) · Decisions: [docs/adr/](docs/adr/)
- Agent rules: [AGENTS.md](AGENTS.md)

## Licence

`UNLICENSED` (private) until decision O-3.
