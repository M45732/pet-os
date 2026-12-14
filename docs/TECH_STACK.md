# Tech stack

Versions checked against the npm registry and nodejs.org on **2026-12-14**. Re-check before each upgrade. "Pinned" is what the repo uses; "latest" is what the registry reported.

| Area | Choice | Pinned | Latest on 2026-12-14 | Note |
|---|---|---|---|---|
| Runtime | Node.js Active LTS | 26.x (`.nvmrc`) | 26.15.0 "Lithium" (LTS), 27 alpha | source: https://nodejs.org/dist/index.json |
| Package manager | pnpm (ADR 0002) | 10.x via Corepack | 12.29.0 | pnpm 12 to be evaluated separately; 10.x is what CI images ship (unverified for 12) |
| Language | TypeScript strict | ~6.0.3 | 7.0.2 | `eslint-config-next@16.5.1` requires `typescript >=4.8.4 <6.1.0` |
| Web | Next.js App Router | ^16.5.1 | 16.5.1 | |
| UI | React | 19.3.x | 19.3.1 | aligned with the version Expo SDK 58 expects |
| Styling | Tailwind CSS | ^4.3 | 4.3.5 | via `@tailwindcss/postcss` |
| Validation | Zod | ^4.6.7 | 4.6.7 | |
| Supabase client | `@supabase/supabase-js`, `@supabase/ssr` | ^2.120 / ^0.12 | 2.120.0 / 0.12.7 | |
| Supabase CLI | `supabase` | not yet installed in repo | 3.6.0 | needs Docker for the local stack |
| Mobile | Expo SDK | ~58 | 58.1.3 | Expo Router 58.1.0, React Native per SDK |
| Tests | Vitest | ^5.1 | 5.1.2 | |
| Property tests | fast-check | ^4.11 | 4.11.0 | used from phase 2 |
| E2E | Playwright | planned | 1.66.0 | added with first E2E flow |
| Lint | ESLint flat config + typescript-eslint | ^9 | 10.17.0 | ESLint 9 because `eslint-config-next` 16 is tested with 9 (to re-check) |
| Format | Prettier | ^3.10 | 3.10.3 | |
| Cycles | madge | ^8 | 8.0.0 | `madge --circular` in CI |
| Secret scanning | gitleaks (GitHub Action) | action v2 | – | |
| Dependency updates | Dependabot | – | – | Renovate as alternative |
| Monitoring | adapter, Sentry later | – | – | runs without DSN |
| Desktop | Tauri 2 | phase 3 | to check | |
| Agent | Mastra core (ADR 0006) | phase 5 | to check | `ee/` excluded |
| AI gateway | OpenRouter | phase 5 | – | |

Reference projects (read-only, see `docs/research/REFERENCE_PROJECTS.md`) used Next 16, React 19.3, TS 6.0, Zod 4.6, Expo 58, Vitest 3 at their checked commits.

## Hosting plans (no paid plan is created without owner approval)
| Service | Plan question | Status |
|---|---|---|
| Vercel | Hobby is free; Pro costs $20 per developer seat per month (source: https://vercel.com/docs/plans/hobby, checked 2026-12-14). Whether Hobby allows commercial use: our understanding is that it does not; exact wording to be checked in https://vercel.com/legal/terms | unverified |
| Supabase | Free tier pauses inactive projects; Pro needed for production (unverified) | to check |
| Railway | usage-based; plan for an always-on worker | to check (phase 5) |
| Expo EAS | free tier for development builds (unverified) | to check (phase 6) |
