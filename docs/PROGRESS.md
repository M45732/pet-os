# Progress

Last update: 2027-01-01 (conversations and assistant-ui, ADR 0038; hosted Supabase and the web app on Vercel staging are live; all phases merged, phase 11 as concept; PC control prototype, ADR 0028; ChatGPT plan for PC control, ADR 0029; levels of trust, ADR 0032; PC control from the web, ADR 0031).

## Phase status

| Phase                       | Status                                                                                                                                        |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| 0 Research and architecture | merged (PR #1); follow-ups P0-04…08                                                                                                           |
| 1 SaaS foundation           | merged (PR #2); hosted Supabase set up                                                                                                        |
| 2 First living pet          | merged (PR #7, #8, #9)                                                                                                                        |
| 3 Desktop body              | merged (PR #10)                                                                                                                               |
| 4 Cross-device presence     | merged (PR #11); tested locally (unit, SQL, API on PostgreSQL 16, builds)                                                                     |
| 5 AI companion              | merged (PR #15); tested locally (unit, SQL, worker and API on PostgreSQL 16, builds)                                                          |
| 5b Personal runner          | merged (PR #17); tested locally (unit, SQL, API + runner against PostgreSQL 16, builds)                                                       |
| 6 Mobile system integration | merged (PR #18); tested locally (unit, SQL, API on PostgreSQL 16, mobile bundle, prebuild); native compile in CI; no device run               |
| 7 Useful agent              | merged (PR #19); tested locally (unit, SQL, worker and API on PostgreSQL 16, builds); no live OAuth (needs owner app registrations)           |
| 8 Evolution and content     | merged (PR #20); tested locally (unit, SQL, API on PostgreSQL 16, builds); no visual check against a live backend                             |
| 9 Commercial launch         | merged (PR #21); tested locally (unit, SQL, API on PostgreSQL 16, load test, builds); billing off, no accounts, no production deploy          |
| 10 Social ecosystem         | merged (PR #22); core implemented (friends, visits, play, gifts, moderation, physical bodies, device SDK); tested locally; no hardware run    |
| 11 Subscriptions and pods   | concept only (ADR 0026): access checked 2026-12-20; SIWC blocked on OpenAI partner approval, Claude subscriptions not allowed, pods not built |

## Reading aloud (ADR 0040)

Reply → sentences → voice of the device, or on Windows a local AI voice (Pocket TTS). Run locally on Linux: `pnpm check` parts, `cargo test`, the panel and the speaking chain in Chromium against a stand-in for Rust, and the real German and English model through its Python package, with the sound checked by speech recognition. The Windows CI job builds the engine, loads the real German model and makes speech with all four voices.

Not run: sound on a real PC or phone, how the voices sound to a person in daily use, Safari.

## Installable web app (ADR 0033)

Order chosen by the owner: web app on the phone first, then the Android app, iOS last. Run locally: `pnpm check`, web build, and a walkthrough in Chromium with emulated iPhone and Android phones against a stand-in for Supabase (sign-in with a code, all pages, offline page, install hint; Chromium reports no installability errors).

Not run: a real iPhone or Android phone, Safari itself, push notifications (not built).

## PC control prototype (desktop, ADR 0028)

Fixed sentences → closed set of actions → native confirmation per step → Microsoft's `winapp ui`. Run locally: `pnpm check` (551 passed, 10 skipped; on Node 22), `cargo test` (24 passed) and `cargo clippy` on Linux, `cargo clippy --target x86_64-pc-windows-gnu`. The CI job "Desktop build (Windows)" additionally runs a test with the bundled winapp v0.9.0 against Notepad (open, fill, screenshot, click), then installs the setup and starts winapp from the installed folder.

Not run: Spotify itself (button names unverified), the native dialog on a real PC (step 10 of the manual protocol in `docs/DESKTOP_CAPABILITIES.md`).

## ChatGPT plan for PC control (desktop, ADR 0029)

Free sentence → ChatGPT names one step at a time → same native confirmation → winapp or mouse. Run locally on Linux: `cargo test` (47 passed), `cargo clippy` also for `x86_64-pc-windows-msvc`, desktop and i18n unit tests. The sign-in, token renewal and streaming run against a stand-in server. The Windows CI job drags a Notepad window with the mouse and, if Paint is installed there, draws a circle.

Not run: a real sign-in with OpenAI and real answers from ChatGPT (needs the owner's account; step 12 of the manual protocol in `docs/DESKTOP_CAPABILITIES.md`).

## Conversations and assistant-ui (ADR 0038)

New migration `20270101090000_chat_conversations.sql`: run the workflow "Supabase setup" right after the merge; until then the new web chat does not work. Run locally (Node 22, PostgreSQL 16): `pnpm check`, `pnpm db:test`, `pnpm db:integration`, web and desktop builds, mobile bundle; the shared chat of web and desktop in Chromium against a stand-in for the API (send, failed send, stop, regenerate, edit, switch, new, delete, copy; light, dark and phone width).

Not run: a real account, the panel inside the Windows app, the mobile app on a device or simulator.

## Chat in the desktop app

Same conversation as web and mobile; a new migration (`20261231160000_chat_sync.sql`) also sends a hint for the user's own message, so it appears on the other devices at once. Needs one more run of the workflow "Supabase setup" after the merge. Run locally: desktop and i18n unit tests, typecheck, lint, `pnpm db:test`, `pnpm db:integration` (Node 22, PostgreSQL 16); the panel in a browser with a stand-in for Tauri.

Not run: two real clients against the hosted backend (step 7 of the manual protocol). No worker runs yet; model replies come with ADR 0034.

## MCP servers on the desktop (ADR 0035)

| What                                                                          | Result                                                               | How                                                                   |
| ----------------------------------------------------------------------------- | -------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Search in six apps, native yes per server, tools for ChatGPT, levels of trust | Rust and panel tests green; a real file server from npm reads a file | `cargo test`, `pnpm check`, `cargo test --lib -- --ignored live_real` |

Commands from the web use the same servers (Rust test through the whole path with a stand-in for our API).

Not run: real settings files of the other apps, the native dialog, and ChatGPT choosing a tool (needs the owner's PC and account).

## One conversation for chat and PC tasks (ADR 0037)

PC tasks know the chat and the tasks before them, and chat replies know how earlier tasks ended. No migration. Run locally (Node 22, PostgreSQL 16): `pnpm check` (620 passed, 23 skipped), `pnpm db:integration` (23 passed), `cargo test` (93 passed), `cargo clippy`; pet window and panel together in Chromium with stand-ins for Tauri, the API and ChatGPT, including two tasks given at once.

Not run: ChatGPT itself with the longer requests (step 16 of the manual protocol).

## One input for chat and PC tasks (ADR 0036)

The panel, the web chat and a small text field at the pet share one input: fixed sentences run on the PC, other messages are chat, and the pet can hand a message over to the PC. No migration. Run locally (Node 22, PostgreSQL 16): `pnpm check` (613 passed, 21 skipped), `pnpm db:test`, `pnpm db:integration` (21 passed); pet window and panel together in Chromium with stand-ins for Tauri, the API and ChatGPT, and the web chat and `/pc` with a stand-in for the API.

Not run: ChatGPT deciding about real messages, and the text field on a real Windows desktop (step 16 of the manual protocol).

## Chat replies with the ChatGPT plan (ADR 0034)

The desktop app answers the user's open chat messages with the user's ChatGPT plan, also those from web and phone. New provider mode `desktop`, off in production; migration `20261231180000_desktop_replies.sql` needs one more run of "Supabase setup". Run locally (Node 22, PostgreSQL 16): `pnpm check`, `pnpm db:test`, `pnpm db:integration` (claim → answer → chat, foreign user, limit, consent), `cargo test` and `cargo clippy` on Linux with a stand-in for OpenAI, the panel in a browser with a stand-in for Tauri.

Not run: a real answer from ChatGPT and the hosted backend (step 14 of the manual protocol; needs the owner's account).

## Levels of trust for PC control (desktop, ADR 0032)

Always confirm (default), only critical steps, or full access, for fixed sentences and ChatGPT. Run locally on Linux: `cargo test` (60 passed), `cargo clippy` also for `x86_64-pc-windows-gnu`, `pnpm check` (561 passed, 10 skipped; Node 22), the panel in Chromium with a stand-in for Rust.

Not run: the native question and the saved level on a real PC (step 13 of the manual protocol in `docs/DESKTOP_CAPABILITIES.md`).

## PC control from the web (ADR 0031)

A sentence from the page `/pc` → server → Rust in the Windows app → same rules and level as typed there → steps, questions and stop in the browser. Each browser needs one native yes at the PC. Run locally on Linux (Node 22, PostgreSQL 16): `cargo test` (73 passed), `cargo clippy`, `pnpm test` (583 passed, 14 skipped), `pnpm db:test`, `pnpm db:integration` (14 passed), typecheck, lint; the web page and the panel in Chromium with stand-ins for the API and for Rust.

Not run: a real PC against the hosted backend (step 14 of the manual protocol in `docs/DESKTOP_CAPABILITIES.md`). After the merge the workflow "Supabase setup" must run once more (`20261231170000_pc_commands.sql`).

## Done in phase 10 (commands actually run, Node 26, pnpm 10.28.0, PostgreSQL 16)

| Area                                                                                                                                                                                                                                  | Result                                                                                                                                          | Command                                        |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| Protocol `social.ts`, `body.ts`; core `social/` (visit refusals, code generation); export format 9                                                                                                                                    | unit tests green                                                                                                                                | `pnpm check` (477 passed, 10 skipped)          |
| Migration `20261220210000_phase10_social.sql`: social profiles, restrictions, friendships, blocks, visits, reports, device pairing codes; `app_social_command`, moderation and purge functions, `app_device_pair`, `app_device_owner` | Phase 1–10 SQL suites green (two users, RLS isolation, idempotent replay, suspension, retention, deletion cascade); repository invariants green | `pnpm db:test`                                 |
| API `/social`, `/devices/pairing-codes`, `/devices/pair`, `/devices/body/heartbeat`, `/devices/body/pet`                                                                                                                              | handler tests green; friends → play → gift and pair → heartbeat → pet state against real SQL green                                              | `pnpm check`, `pnpm db:integration` (10 tests) |
| Web `/friends`, pet body card on `/devices`; mobile friends screen                                                                                                                                                                    | typecheck, lint, web build green                                                                                                                | `pnpm check`, `pnpm build`                     |
| `packages/device-sdk` and simulator `pet-body-sim`                                                                                                                                                                                    | 5 tests green, bundle builds                                                                                                                    | `pnpm check`, `pnpm build`                     |

Not run in phase 10: real hardware for a pet body, two people using the friends page against a hosted backend, a moderation run with real reports.

## Done in phase 9 (commands actually run, Node 26, pnpm 10.28.0, PostgreSQL 16)

| Area                                                                                                                                                                                                                                                           | Result                                                                                                                                                | Command                                       |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| Core `billing/`: plans, effective plan, plan decision, caps, Stripe and RevenueCat event mapping (ADR 0023)                                                                                                                                                    | unit tests green                                                                                                                                      | `pnpm check`                                  |
| Migration `20261220180000_phase9_billing.sql`: `billing_config`, `entitlements`, `billing_customers`, `billing_events`, `app_billing_apply` (idempotent, stale-safe, no account switch), `app_billing_state`, `app_ops_overview`, purge; RLS, export, deletion | Phase 1–9 SQL suites green (two users); repository invariants (RLS everywhere, no client writes, `app_*` not for clients, pinned `search_path`) green | `pnpm db:test`                                |
| API `/billing`, `/billing/checkout`, `/billing/portal`, Stripe and RevenueCat webhooks, `/api/health`; deletion cancels Stripe subscriptions first; export format 8                                                                                            | handler tests green (signatures, replay, stale events, refusals); webhook → entitlement against real SQL green                                        | `pnpm check`, `pnpm db:integration` (8 tests) |
| Worker applies plan caps; scheduled runs and proactive check-ins skipped without the feature                                                                                                                                                                   | agent tests green                                                                                                                                     | `pnpm check`                                  |
| Web `/billing` page, mobile plan view (read-only)                                                                                                                                                                                                              | typecheck, lint, web build green                                                                                                                      | `pnpm check`, `pnpm build`                    |
| Load test (500 users, 1000 tasks, 8 concurrent claimers)                                                                                                                                                                                                       | passed after the queue fix; numbers in `docs/SCALING.md`                                                                                              | `pnpm db:load`                                |
| Task queue fix (affects phase 5 code): one running task per user, enforced by a unique index; `app_claim_tasks` and `app_runner_claim` rewritten                                                                                                               | the load test found two running tasks per user before the fix; SQL test for the index                                                                 | `pnpm db:load`, `pnpm db:test`                |
| Security review, monitoring, store readiness                                                                                                                                                                                                                   | documents written; `pnpm audit --prod`: 5 moderate (minimatch via expo, css-what via react-native-svg), 0 high                                        | `pnpm audit --prod`                           |

Not run in phase 9: anything against Stripe, RevenueCat or the stores (no accounts), mobile in-app purchase UI (not built), external penetration test, production deployment (needs approval).

## Done in phase 8 (commands actually run, Node 26, pnpm 10.28.0, PostgreSQL 16)

| Area                                                                                                                                                                                                                                              | Result                                                                            | Command                                       |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- | --------------------------------------------- |
| Asset pipeline v2: species sprout, pebble, puff; stage crests; 16 items; slot composition (ADR 0022)                                                                                                                                              | 133 drawings current; pet-assets tests green; preview rendered and checked by eye | `pnpm assets:check`, `pnpm check`             |
| Core `evolution/`: stages, adult form, adventures (seeded), achievements, slots (ADR 0021)                                                                                                                                                        | unit tests green                                                                  | `pnpm check` (421 unit tests total)           |
| Migration `20261220150000_phase8_progression.sql`: `item_definitions`, `inventory_items`, `adventures`, `achievements`, `pets.form/appearance`, `pet.evolve`, `app_progress_command`, `app_unlock_achievements`, retention; RLS, export, deletion | Phase 1–8 SQL suites green (two users)                                            | `pnpm db:test`                                |
| API `/progress`, `/inventory/equip`, `/adventures`, `/adventures/claim`, `pet.evolve`; export format 7                                                                                                                                            | handler tests green; adventure start → claim → rewards against real SQL green     | `pnpm check`, `pnpm db:integration` (7 tests) |
| Web: egg choice, stage line, grow-up button, adventure banner, `/collection` (evolution, adventures, home, inventory, achievements); mobile: egg choice, collection screen; desktop shows the look                                                | typecheck, lint, web build green                                                  | `pnpm check`, `pnpm build`                    |

Not run in phase 8: visual check of `/collection` and the mobile screen against a live backend (no Supabase project), mobile bundle on a device; personality changes from experiences (source `experience`) are still not wired.

## Done in phase 7 (commands actually run, Node 26, pnpm 10.28.0, PostgreSQL 16)

| Area                                                                                                                                                            | Result                                                | Command                                       |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- | --------------------------------------------- |
| Skill engine: manifests, `authorizeToolCall`, untrusted wrapping in core (ADR 0019)                                                                             | unit tests green                                      | `pnpm check` (379 unit tests total)           |
| Migration `20261220120000_phase7_skills.sql`: installed skills, reminders, schedules, integrations, sealed credentials, OAuth state; RLS, export, deletion      | Phase 1–7 SQL suites green                            | `pnpm db:test`                                |
| Agent tool loop (OpenAI + Anthropic tool calling), approvals (`tool.execute`), audit, reminder delivery, morning briefing schedules, MCP client (operator only) | agent unit tests green; worker against real SQL green | `pnpm check`, `pnpm db:integration` (6 tests) |
| Google Calendar (read) and Outlook mail (headers) via OAuth PKCE, tokens sealed with the KEK (ADR 0020)                                                         | unit tests with fake provider responses green         | `pnpm check`                                  |
| Web: `/skills` page, API routes for skills, reminders, schedules, integrations, activity; export format 6                                                       | handler tests green; build green                      | `pnpm check`, `pnpm build`                    |

Not run in phase 7: live OAuth with Google or Microsoft (no app registrations), MCP against a real server (feature not offered to users), visual check of `/skills` against a live backend, tools on the personal runner (runner keeps chat only).

## Done in phase 6 (commands actually run, Node 26, pnpm 10.28.0, PostgreSQL 16)

| Area                                                                                                                                                            | Result                                                                                                                                                           | Command                                                                                                                         |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Capability sync: heartbeat `capabilities`, migration `20261220090000_phase6_mobile.sql` (ADR 0018)                                                              | Phase 1, 2, 4, 5, 5b and 6 SQL suites green; handler unit and real-SQL tests green                                                                               | `pnpm db:test`, `pnpm check`, `pnpm db:integration`                                                                             |
| Widget content in core (`petWidgetProps`, `petWidgetTimeline`, `sleepActivityProps`, `predictWake`)                                                             | unit tests green (prediction matches the life engine)                                                                                                            | `pnpm check` (330 unit tests total)                                                                                             |
| Mobile: widgets (iOS SwiftUI, Android Compose), Live Activity, wake reminder, "On this phone" screen, local module `pet-system` (overlay, notification counter) | typecheck green; iOS and Android bundles export; expo-doctor 20/20; `expo prebuild --platform android` generates the widget receiver and runs all config plugins | `pnpm --filter @pet-agent/mobile typecheck`, `bundle:check`, `expo:doctor`, `npx expo prebuild --platform android --no-install` |
| Builds                                                                                                                                                          | web, worker, runner green                                                                                                                                        | `pnpm build`                                                                                                                    |

Not run in phase 6: Gradle/Kotlin compile (no Android SDK here; CI job `mobile-android` compiles it), any iOS native build (no macOS), the device protocol in `docs/MOBILE_CAPABILITIES.md` (no hardware), push notifications (deferred).

## Done in phase 5b (commands actually run, Node 26, pnpm 10.28.0, PostgreSQL 16)

| Area                                                                                                                                                                            | Result                                                                                                                                        | Command                                                  |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| Protocol (`packages/protocol/src/runner.ts`), Ed25519 signatures, runner client and loop (`packages/agent`), ADR 0009 accepted                                                  | runner unit tests green (signatures, envelope checks, loop)                                                                                   | `pnpm check` (318 unit tests total)                      |
| Migration `20261219200000_phase5b_runner.sql` (`runtimes`, `runtime_pairing_codes`, hand-off columns on `agent_tasks`, pairing, heartbeat, claim, result check, expiry, revoke) | Phase 1, 2, 4, 5 and 5b SQL suites green, two users                                                                                           | `pnpm db:test`                                           |
| API `/runner/*` (signed), `/runtimes`, `/runtimes/pairing`, `/runtimes/<id>`; export format 5                                                                                   | handler contract tests with the real runner client green; full flow against real SQL green (pair → hand-off → claim → reply in chat → revoke) | `pnpm check`, `pnpm db:integration`                      |
| Web `/runners` (pairing code, list, revoke, provider mode, local-model consent, kill switch)                                                                                    | typecheck, lint, web build green                                                                                                              | `pnpm check`, `pnpm build`                               |
| `apps/runner` (`pet-runner` CLI, Dockerfile amd64/arm64)                                                                                                                        | CLI test green (pair, answer with mocked local model, stop on revoke, identity 0600/encrypted); esbuild bundle runs                           | `pnpm build`, `node apps/runner/dist/pet-runner.js help` |

Not run in phase 5b: a real local model (no Ollama here), the Docker image build (no Docker here; CI job `runner-image` builds it), a runner against a hosted deployment.

## Done in phase 5 (commands actually run, Node 26, pnpm 10.28.0, PostgreSQL 16)

| Area                                                                                                                                                                          | Result                                                                              | Command                                                                  |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| Core AI rules (`packages/core/src/ai`): registry, safety (crisis, disclosure, output filter), budgets, memory rules, personality, prompt, proactive, chat planning; export v4 | 63 unit tests green                                                                 | `pnpm check` (281 unit tests total)                                      |
| `packages/agent`: envelope crypto, provider adapters, task processing, worker loop                                                                                            | 19 unit tests green; crash-recovery and proactive scheduling against real SQL green | `pnpm check`, `pnpm db:integration`                                      |
| Migration `20261219180000_phase5_ai_companion.sql` (13 tables, RLS, service-role functions, retention)                                                                        | Phase 1, 2, 4 and 5 SQL suites green, two users                                     | `pnpm db:test`                                                           |
| Web API (`/chat`, `/ai/*`, `/memories`, `/personality`, `/agent`) and api-client                                                                                              | handler tests green                                                                 | `pnpm check`                                                             |
| Web `/chat`, `/memories`, `/ai`; mobile `chat`, `memories`                                                                                                                    | typecheck, lint, web build green; iOS + Android bundles built                       | `pnpm check`, `pnpm build`, `… mobile bundle:check`                      |
| `apps/worker`                                                                                                                                                                 | config tests green; esbuild bundle; starts and logs without backend                 | `pnpm --filter @pet-agent/worker build`, `node apps/worker/dist/main.js` |

Not run in phase 5: a real model call (no OpenRouter key; the stub provider was used), chat against a hosted Supabase project, the worker on Railway, the realtime hint in a browser.

## Done in phase 4 (commands actually run, Node 26.15.1, pnpm 10.28.0, PostgreSQL 16)

| Area                                                                                                                                                                                                                                                  | Result                                                                  | Command                                        |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- | ---------------------------------------------- |
| Device protocol schemas (`packages/protocol/src/device.ts`), presence engine and client device session (`packages/core/src/presence`), ADR 0016                                                                                                       | 24 unit tests incl. simulated clock and a property test green           | `pnpm check` (167 unit tests total)            |
| Tables `devices`, `device_capabilities`, `device_permissions`, `presence_sessions`; functions for register, heartbeat (token hash, `seq` replay protection), update, unpair (deletes auth session), presence commit; broadcast with `presenceVersion` | Phase 1, 2 and 4 SQL suites green, two users                            | `pnpm db:test`                                 |
| API `/api/v1/devices` (GET, POST), `/devices/<id>` (PATCH, DELETE), `/devices/heartbeat`, `/presence` (GET, PUT); export format 3                                                                                                                     | handler tests green; same handlers against the real SQL functions green | `pnpm check`, `pnpm db:integration`            |
| Web: presence line, "Call pet here", travel animation on `/pet`; device overview `/devices` (roles, rename, priority, disable, permissions, pin/automatic, unpair)                                                                                    | typecheck, lint, build green                                            | `pnpm check`, `pnpm build`                     |
| Mobile: device session (SecureStore, AppState), presence card, travel animation, `devices` screen                                                                                                                                                     | typecheck green; iOS + Android bundles built                            | `pnpm --filter @pet-agent/mobile bundle:check` |
| Desktop: device session (OS credential store), overlay hides while the pet is elsewhere, depart/arrive animation, tray and panel "Call pet here"                                                                                                      | typecheck green; frontend build green                                   | `pnpm --filter @pet-agent/desktop build`       |

Not run in phase 4: clicking through the flows against a live backend (no Supabase project); deleting `auth.sessions` on unpair is verified only on the plain-Postgres stubs; desktop Rust unchanged (no new native code).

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
- Personality changes from experiences (source `experience`) are not wired yet (phase 8 uses the personality only to pick the adult form).
- Phase 8: decorations are placed on the web only (mobile shows them); adventures and growing up have no push notification; balance numbers (levels, durations) are first guesses to tune with real play.
- OpenAI and Anthropic API terms not re-read; both stay `restricted` (development and test only).
- OpenRouter: DPA and minimum age for end users of integrating products to confirm before production.
- Presence: no run with real devices against a hosted backend; detection of a closed client takes up to 75 s (TTL) unless another device writes earlier; OS-wide activity (`sensor.device_activity`) is not reported by any client yet.
- Desktop: no run against a live backend (no Supabase project); Windows manual protocol (`docs/DESKTOP_CAPABILITIES.md`) not executed by an agent (no Windows desktop); tray, autostart and context menu verified only by build, not by clicking on Windows.
- Desktop settings pages (ADR 0039): tried in a browser with stand-ins for Tauri and the API, not on Windows; open there: title bar with the chosen theme, saving the data export, the two buttons that open the web app in the browser.
- Chat on phones and suggestions (ADR 0042): checked in a browser with a simulated keyboard, not on a real iPhone or Android phone; the native layout only by typecheck; no suggestion of a real model seen yet.
- PC tasks that ask back (ADR 0041): tested with a stand-in for ChatGPT and in a browser; not with a real ChatGPT account or on Windows.
- Desktop "later" items not built: walking on the taskbar, sitting on window frames, reacting to user activity, automatic gaming mode for full-screen apps, code signing and auto-update (production).
- Mobile phase 6: Kotlin module and Android widget compiled only in CI; widgets, Live Activity, overlay and notification listener not tried on real devices; notification counts are not used by the pet's behaviour yet (shown on "On this phone" only); remote push not built.
- Phase 7: Gmail not built (restricted scope needs a CASA assessment); MCP servers are operator-configured only and off for users; reminders are delivered as chat messages only (no push); calendar and mail are read-only.
- Phase 9: billing is off (`billing_config.enforce = false`) and runs only after MVP and cost validation (plan 27); no Stripe, RevenueCat, App Store or Play accounts; mobile in-app purchase UI not built; no external penetration test; rate limiting is still per instance (needs a shared store before scaling out); no monitoring vendor chosen (`docs/MONITORING.md`); prices are placeholders.
- Phase 10: no virtual world or community events, no free text between users, no marketplace with money or trading between strangers, no third-party skill marketplace (all need owner decisions, see blockers); moderation has SQL functions but no operator UI; mobile friends screen has no gifts, reports or blocking yet (web has all); physical bodies tested only with the simulator.
- Phase 1 leftovers still open: expo-doctor network checks, manual sign-up protocol, generated DB types, OAuth, distributed rate limiting, branch protection.

## Blockers

| What is missing                                                                                            | For                                              | Who provides it                       |
| ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------ | ------------------------------------- |
| Owner decisions O-1 … O-9 (+ pnpm, product name)                                                           | defaults in use (species "Sprout", rules v1)     | project owner                         |
| Google / Apple OAuth clients                                                                               | social login                                     | project owner                         |
| Repo admin action: protect `main`, require CI                                                              | P1-10                                            | project owner                         |
| Windows PC test (manual protocol), later code-signing cert                                                 | desktop acceptance on real hardware, release     | project owner                         |
| OpenRouter account + API key, DPA; Railway project (EU)                                                    | managed AI in staging, worker hosting            | project owner (paid accounts)         |
| Legal review of crisis texts, disclosure, AI consent                                                       | launch (phase 9)                                 | project owner                         |
| `RUNNER_SIGNING_KEY` in the web secret store (`pnpm runner:keygen`)                                        | runners on a deployment                          | project owner                         |
| Licence for runner and protocol (O-3)                                                                      | publishing the runner as open source             | project owner                         |
| Provider review of local inference (Ollama, LM Studio)                                                     | local models in staging/production               | project owner                         |
| Expo account + EAS project; Apple developer account (app group `group.dev.petagent.app`, widget extension) | iOS builds, EAS builds, TestFlight               | project owner (paid Apple membership) |
| APNs key and FCM project                                                                                   | push notifications, remote Live Activity updates | project owner                         |
| Android phone + iPhone for the device protocol                                                             | phase 6 acceptance on hardware                   | project owner                         |
| Play Console declarations (special-use foreground service, notification access)                            | store release (phase 9)                          | project owner                         |
| Google Cloud OAuth client + app verification for `calendar.events.readonly` (sensitive scope)              | calendar integration on a deployment             | project owner                         |
| Microsoft Entra app registration (`Mail.ReadBasic`, `offline_access`)                                      | Outlook mail integration on a deployment         | project owner                         |
| Decision on Gmail (restricted scope, yearly CASA assessment)                                               | Gmail integration                                | project owner                         |
| Prices, plan names, and when to switch billing on (plan 27)                                                | phase 9 go-live                                  | project owner                         |
| Stripe account (EU entity, tax settings), RevenueCat project, App Store / Play subscriptions               | payments                                         | project owner (paid accounts)         |
| Monitoring vendor (e.g. Sentry EU) and uptime check                                                        | production monitoring                            | project owner                         |
| External penetration test, legal review of terms and privacy policy                                        | production launch                                | project owner                         |
| Decision: marketplace (cosmetics for money? trading between users?) against plan 20/25                     | phase 10 marketplace                             | project owner                         |
| Decision: shared virtual world and community events (moderation load, age 16+)                             | phase 10 world and community                     | project owner                         |
| Decision: free-text messages between users (needs content moderation, DSA duties)                          | phase 10 messaging                               | project owner                         |
| Decision: third-party skills from outside developers (review process, liability)                           | developer ecosystem                              | project owner                         |
| Who moderates reports, and response times                                                                  | phase 10 launch                                  | project owner                         |
| SIWC interest form (OpenAI Platform organization)                                                          | phase 11 SIWC in the runner                      | project owner                         |
| Whether Managed Pet Pods are wanted, and which cloud                                                       | phase 11 pods                                    | project owner                         |

## Next steps

1. Owner reviews the phase 4–10 work.
2. After merging, run "Supabase setup" again (new migration `20261231150000_sign_in_code.sql`). Staging is live at `https://pet-os-mu.vercel.app` (health check passes, functions in `fra1`). Next: owner signs in on the web, creates a sign-in code on the Devices page (ADR 0030) and signs in to the Windows app; then check desktop sync and presence. The worker (Railway) is not deployed, so chat gets no server-side answers yet.
3. Start the worker on Railway (`docs/RAILWAY_SETUP.md`) after the owner has agreed to the running costs; reminders and the daily briefing work without an OpenRouter key.
4. Register OAuth apps (Google, Microsoft) and try both integrations on staging.
5. Phase 10 follow-ups after owner decisions (marketplace, world, messaging, moderation UI); try a pet body on real hardware.
6. Phase 11 is done as concepts; build only after provider approval (`docs/SUBSCRIPTION_INTEGRATIONS.md`, `docs/PET_PODS.md`).
7. Before go-live: accounts from the blocker list, prices, then switch `billing_config.enforce` on (owner).
