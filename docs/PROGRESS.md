# Progress

Last update: 2026-12-14 (session 2).

## Phase status

| Phase                       | Status                                                                                          |
| --------------------------- | ----------------------------------------------------------------------------------------------- |
| 0 Research and architecture | merged (PR #1); follow-ups P0-04…08                                                             |
| 1 SaaS foundation           | merged (PR #2); hosted Supabase pending                                                         |
| 2 First living pet          | implemented and tested locally as three stacked PRs (#7 engine, #8 backend, clients); in review |
| 3–11                        | not started                                                                                     |

## Done in phase 2 (commands actually run, Node 26.15.0, pnpm 10.28.0)

| Area                                                                                                                           | Result                                                         | Command                                                       |
| ------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------- | ------------------------------------------------------------- |
| Life engine in `packages/core/src/life` (deterministic `simulate`, needs, sleep, actions, XP/levels, reunion), ADR 0014        | unit + property tests (fast-check) green                       | `pnpm check` (101 unit tests total)                           |
| Pet tables (`pet_species`, `pets`, `pet_states`, `pet_activities`, `pet_experience`, `events`), commit function, realtime hint | Phase 1 + Phase 2 SQL suites green on PostgreSQL 16, two users | `pnpm db:test`                                                |
| `/api/v1/pet` (GET/POST), `/api/v1/pet/actions/{hatch,feed,play,sleep,wake}`, idempotency, stale-version retry, export v2      | handler tests green; build green                               | `pnpm check`, `pnpm build`                                    |
| Animation manifest schema (ADR 0007), own SVG mascot "Sprout" (35 frames, 14 states), sprite player                            | generated files current; player tests green                    | `pnpm assets:check`, `pnpm test`                              |
| Web `/pet`: onboarding, egg, hatching, needs, actions, activities (simulated marked), realtime + 60 s local prediction         | typecheck, lint, build green                                   | `pnpm check`, `pnpm build`                                    |
| Mobile `pet` screen with the same flow (react-native-svg)                                                                      | typecheck green; iOS + Android bundles built                   | `pnpm --filter @pet-agent/mobile typecheck`, `… bundle:check` |

## Not done / partially done

- Realtime broadcast tested only against PG16 stubs (`realtime.send`), not against a hosted Supabase project.
- No end-to-end run of web or mobile against a live backend (no Supabase project, no Docker for `supabase start`).
- Personality engine only outlined (`docs/PERSONALITY_ENGINE.md`); planned for phase 3.
- Phase 1 leftovers still open: expo-doctor network checks, manual sign-up protocol, generated DB types, OAuth, distributed rate limiting, branch protection.

## Blockers

| What is missing                                            | For                                          | Who provides it                                |
| ---------------------------------------------------------- | -------------------------------------------- | ---------------------------------------------- |
| Owner decisions O-1 … O-9 (+ pnpm, product name)           | defaults in use (species "Sprout", rules v1) | project owner                                  |
| Supabase project (EU) with URL, anon key, service-role key | hosted auth, realtime check, manual protocol | project owner (no paid plan created by agents) |
| Google / Apple OAuth clients                               | social login                                 | project owner                                  |
| Repo admin action: protect `main`, require CI              | P1-10                                        | project owner                                  |
| Vercel project (EU functions)                              | preview deployments                          | project owner                                  |

## Next steps

1. Owner reviews and merges the phase 2 PR stack in order (#7, #8, clients PR).
2. Create Supabase project; verify realtime private channel and the events purge cron there.
3. Phase 3: personality engine and memory, per the master plan.
