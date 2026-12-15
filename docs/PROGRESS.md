# Progress

Last update: 2026-12-15 (session 3).

## Phase status

| Phase                       | Status                                                                               |
| --------------------------- | ------------------------------------------------------------------------------------ |
| 0 Research and architecture | merged (PR #1); follow-ups P0-04…08                                                  |
| 1 SaaS foundation           | merged (PR #2); hosted Supabase pending                                              |
| 2 First living pet          | merged (PR #7, #8, #9)                                                               |
| 3 Desktop body              | implemented; tested locally (Linux) and in CI (Windows build + benchmark); in review |
| 4–11                        | not started                                                                          |

## Done in phase 3 (commands actually run, Node 26.15.0, pnpm 10.28.0, Rust 1.97.0 on Linux)

| Area                                                                                                                                           | Result                                                                           | Command                                                            |
| ---------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `apps/desktop` (Tauri 2, ADR 0015): transparent always-on-top pet window, click-through, tray, autostart, context menu, panel, single instance | typecheck, lint green; frontend build green                                      | `pnpm check`, `pnpm --filter @pet-agent/desktop build`             |
| Placement on monitor work areas (edges, taskbar, several monitors, HiDPI, unplugged monitor), settings, window bridge                          | unit tests green                                                                 | `pnpm test` (127 unit tests total)                                 |
| Rust: chunked OS credential store for sessions, launch flags                                                                                   | 7 tests, clippy `-D warnings`, rustfmt green                                     | `cargo test`, `cargo clippy --all-targets`, `cargo fmt --check`    |
| Linux debug build, smoke run under Xvfb in demo mode: default corner, panel via second start, size change, gaming mode hide/show, bubble, drag | works (checked on screenshots)                                                   | `pnpm --filter @pet-agent/desktop tauri build --debug --no-bundle` |
| API CORS for Tauri origins (Bearer only, no credentials), `API_CORS_ORIGINS`                                                                   | unit tests; `next start` + curl: preflight 204 with headers, foreign origin none | `pnpm test`, `curl -X OPTIONS …`                                   |
| Windows CI job: rustfmt, clippy, tests, release build, unsigned NSIS installer, benchmark (`apps/desktop/scripts/benchmark.ps1`)               | see PR checks                                                                    | CI job `desktop`                                                   |

### Benchmark (P3-03)

Not yet measured on real hardware. CI results are added here from the job artefact once the job ran.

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
- Personality engine only outlined (`docs/PERSONALITY_ENGINE.md`); per the master plan it belongs to phase 5 (P5-04).
- Desktop: no run against a live backend (no Supabase project); Windows manual protocol (`docs/DESKTOP_CAPABILITIES.md`) not executed by an agent (no Windows desktop); tray, autostart and context menu verified only by build, not by clicking on Windows.
- Desktop "later" items not built: walking on the taskbar, sitting on window frames, reacting to user activity, automatic gaming mode for full-screen apps, chat window (phase 5), code signing and auto-update (production).
- Phase 1 leftovers still open: expo-doctor network checks, manual sign-up protocol, generated DB types, OAuth, distributed rate limiting, branch protection.

## Blockers

| What is missing                                            | For                                          | Who provides it                                |
| ---------------------------------------------------------- | -------------------------------------------- | ---------------------------------------------- |
| Owner decisions O-1 … O-9 (+ pnpm, product name)           | defaults in use (species "Sprout", rules v1) | project owner                                  |
| Supabase project (EU) with URL, anon key, service-role key | hosted auth, realtime check, manual protocol | project owner (no paid plan created by agents) |
| Google / Apple OAuth clients                               | social login                                 | project owner                                  |
| Repo admin action: protect `main`, require CI              | P1-10                                        | project owner                                  |
| Vercel project (EU functions)                              | preview deployments                          | project owner                                  |
| Windows PC test (manual protocol), later code-signing cert | desktop acceptance on real hardware, release | project owner                                  |

## Next steps

1. Owner reviews the phase 3 PR; optionally runs the Windows manual protocol with the CI installer.
2. Create Supabase project; verify realtime private channel, events purge cron and desktop sync there.
3. Phase 4: cross-device presence (device registration, heartbeats, primary body), per the master plan.
