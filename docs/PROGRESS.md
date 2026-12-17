# Progress

Last update: 2026-12-17 (session 4, docs only: test-first rules, roadmap status, issue P4-00).

## Phase status

| Phase                       | Status                                                                        |
| --------------------------- | ----------------------------------------------------------------------------- |
| 0 Research and architecture | merged (PR #1); follow-ups P0-04…08                                           |
| 1 SaaS foundation           | merged (PR #2); hosted Supabase pending                                       |
| 2 First living pet          | merged (PR #7, #8, #9)                                                        |
| 3 Desktop body              | merged (PR #10); tested locally (Linux) and in CI (Windows build + benchmark) |
| 4 Cross-device presence     | next; starts with P4-00 test foundation (`docs/issues/phase-4.md`)            |
| 5–11                        | not started                                                                   |

## Session 5 (2026-12-17): P4-00 part 1 (Node 22.23.5 locally, repo expects 26; pnpm 10.28.0; PostgreSQL 16.15)

| Area                                                              | Result                                                                                 | Command                                  |
| ----------------------------------------------------------------- | -------------------------------------------------------------------------------------- | ---------------------------------------- |
| Determinism lint rule for `packages/core` and `packages/protocol` | test written first, 8 of 12 red, then green; full lint clean                           | `npx vitest run tests/lint`, `pnpm lint` |
| Coverage thresholds core 90/90, protocol 90/66                    | green; a temporary uncovered file made it fail (branches 80.08 % < 90 %), file removed | `pnpm test:coverage`                     |
| `pnpm test:all`                                                   | all suites green incl. both SQL suites                                                 | `pnpm test:all`                          |

Part 2 of P4-00 (E2E, Testing Library, TS integration helpers) is open; see `docs/issues/phase-4.md`.

## Session 4 (2026-12-17, docs only, no code changed, no tests run)

- MASTER_PROMPT 2.1: section 0.8 makes test-first development binding; rules mirrored in `AGENTS.md`.
- Roadmap status updated to phases 0–3 merged.
- New issue P4-00 (test foundation) before P4-01: coverage thresholds, `test:all`, first Playwright E2E, clock/random/ID lint rule, complete criterion → test mapping.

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

CI run 49430031063 (commit `5e89679`, 2026-12-15) on the GitHub Windows runner: Windows Server 2025, AMD EPYC 9V45 (4 logical cores), 16 GB RAM, WebView2 158.0.4370.61. Release build in demo mode, 15 s warm-up, 60 one-second samples of the app plus all WebView2 processes (8 processes). Unsigned NSIS installer 1.6 MB, `pet-agent-desktop.exe` 4.39 MB.

| Mode               | CPU of machine avg / p95 / max | Working set total avg (app + WebView2) | Private bytes avg |
| ------------------ | ------------------------------ | -------------------------------------- | ----------------- |
| `off` (full anim.) | 0.05 % / 0.39 % / 0.74 %       | 375.7 MB (28.3 + 347.4)                | 128.4 MB          |
| `reduced` (stills) | 0.06 % / 0.39 % / 1.14 %       | 374.5 MB (27.3 + 347.2)                | 126.5 MB          |

Caveats: a shared CI virtual machine without a user at the screen; working set counts memory shared between WebView2 processes several times (private bytes is the better estimate of the app's own cost); GPU load is not measured. No performance promise before runs on real hardware (MASTER_PROMPT 17).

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
- Test foundation per MASTER_PROMPT 0.8 (P4-00): no coverage thresholds enforced yet, no component or end-to-end tests, criterion → test mapping covers criteria 1, 14 and 17 only.

## Blockers

| What is missing                                            | For                                          | Who provides it                                |
| ---------------------------------------------------------- | -------------------------------------------- | ---------------------------------------------- |
| Owner decisions O-1 … O-9 (+ pnpm, product name)           | defaults in use (species "Sprout", rules v1) | project owner                                  |
| Supabase project (EU) with URL, anon key, service-role key | hosted auth, realtime check, manual protocol | project owner (no paid plan created by agents) |
| Google / Apple OAuth clients                               | social login                                 | project owner                                  |
| Repo admin action: protect `main`, require CI              | P1-10                                        | project owner                                  |
| Review and merge of `docs/test-first-development`          | binding test-first rules (MASTER_PROMPT 0.8) | project owner                                  |
| Vercel project (EU functions)                              | preview deployments                          | project owner                                  |
| Windows PC test (manual protocol), later code-signing cert | desktop acceptance on real hardware, release | project owner                                  |

## Next steps

1. Owner merges `docs/test-first-development`; optionally runs the Windows manual protocol with the CI installer.
2. Create Supabase project; verify realtime private channel, events purge cron and desktop sync there.
3. P4-00 part 2: Playwright E2E with local Supabase in CI, Testing Library templates, TS integration helpers (`docs/issues/phase-4.md`).
4. Phase 4: cross-device presence (device registration, heartbeats, primary body), test-first per MASTER_PROMPT 0.8.
