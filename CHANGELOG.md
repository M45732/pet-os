# Changelog

All notable changes. Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), versions: Semantic Versioning.

## [Unreleased]

### Added

- A suggestion for the next message in the chat, taken over with Tab, space or a tap; it is never sent by itself (ADR 0042).
- PC tasks ask back when the pet needs to know something or gets stuck, and the next message goes on with the task; they stand in the conversation on web and desktop and unfold to their steps (ADR 0041).
- The pet reads its replies aloud: free AI voices that run on the Windows PC after one download, the voice of the device on the web and as a fallback; off by default, with a button at every reply (ADR 0040).
- Settings in the desktop app on a level with the web: AI, memories, skills, devices and account, plus theme and language; the pages are shared by both apps (ADR 0039).
- Conversations in the chat on web, desktop and mobile: start a new one, list, open and delete; stop a reply, answer again, edit an own message, copy. All three apps now use assistant-ui (ADR 0038).
- One input for chat and PC tasks in the desktop panel and the web chat, with the pet's MCP servers; a click on the pet opens a small text field with the latest answer (ADR 0036, prototype).
- MCP servers in the desktop app: the pet finds the ones other apps on the PC use, offers them, and uses their tools for tasks after one native yes per server; the levels of trust apply to every tool; also for commands from the web page "PC" (ADR 0035, prototype).
- Chat replies with the user's own ChatGPT plan, written on the Windows PC, also for messages from web and phone (ADR 0034, prototype, off in production).
- PC control from the web: a page "PC" in the web app sends a sentence to the Windows app, shows the steps, answers questions and stops; switched on at the PC only, off by default (ADR 0031).
- Chat in the desktop app, in step with web and mobile; the user's own messages now appear on the other devices at once. Sign-in on the desktop with a code the user already has, without a new e-mail.
- Installable web app for phones: home screen icon, bottom navigation, offline page, install hint on the pet page and sign-in with a code from the Devices page (ADR 0033).
- Sign-in code for the desktop and mobile apps on the web Devices page, so they work without own SMTP (ADR 0030); the Windows installer from CI connects to the staging backend.
- Levels of trust for PC control: always confirm (default), only confirm critical steps, or full access; also for ChatGPT; loosening needs a native yes (ADR 0032).
- Railway staging setup for the worker: owner guide `docs/RAILWAY_SETUP.md`, cost estimate, `WORKER_POLL_MS` for fewer queue checks.
- Free sentences for PC control with the user's own ChatGPT plan ("open Paint and draw a circle"): sign-in with ChatGPT in the desktop app, step-by-step tasks, drawing with the mouse, a native confirmation before every step; tokens and requests stay on the PC (ADR 0029, prototype).
- PC control prototype in the desktop app: the pet opens any Start menu app, clicks named buttons, fills text fields, takes window screenshots and starts and pauses Spotify through Microsoft's winapp (included in the setup), with a native confirmation before every step; off by default (ADR 0028).
- Vercel staging setup for the web app: Frankfurt functions, deployments from `main` only, owner guide `docs/VERCEL_SETUP.md`.
- Hosted Supabase setup: manual workflow "Supabase setup" (migrations, retention jobs, auth and realtime settings, live test), owner guide `docs/SUPABASE_SETUP.md`, sign-in e-mail template with the code, CI job on the real Supabase stack (ADR 0027).
- Phase 11 concepts (no code): access check for Sign in with ChatGPT and Claude subscriptions, design for runner-only subscription use, Managed Pet Pods concept (ADR 0026).
- Phase 10 social ecosystem: opt-in friends by code, requests, visits with fixed greetings, daily play dates (XP for both pets), gifts of earned items, blocking, reports with moderation functions and suspensions, `/friends` on web and mobile; physical pet bodies with one-time pairing codes and device-token auth, `packages/device-sdk` with the `pet-body-sim` simulator; export format 9 adds `social` (ADR 0024, ADR 0025).
- Phase 9 commercial launch preparation: plans Free, Companion and Agent Pro with an `entitlements` table as source of truth, Stripe Checkout, Billing Portal and signed webhooks for the web, RevenueCat webhooks for store purchases, owner switch to enforce plan limits (off by default), plan caps applied in the worker, `/billing` page and plan on mobile, Stripe subscriptions cancelled before account deletion, `/api/health`, load test (`pnpm db:load`), security review, monitoring, scaling and store readiness docs, export format 8 (ADR 0023).

- Phase 8 evolution and content: species Pebble and Puff with egg choice, growing up from baby to child to adult with a personality-based adult form, earned-only items (accessories, homes, decorations) with inventory and a home scene, adventures with a seeded outcome fixed at the start, achievements with fixed rewards, `/collection` page (web) and collection screen (mobile), asset pipeline v2 with stage parts and slot composition, export format 7 (ADR 0021, ADR 0022).
- Phase 7 useful agent: skill engine with manifests and a server-side tool policy, tool calling in the worker (OpenAI-compatible and Anthropic), Memory Keeper, Timekeeper and Reminder skills, reminders with daily/weekly recurrence delivered by the worker, daily briefing schedule without AI, read-only Google Calendar and Outlook mail metadata integrations with OAuth PKCE and encrypted tokens, tool approvals, activity log, experimental MCP client, Skills page, export format 6 (ADR 0019, ADR 0020).
- Phase 6 mobile system integration: iOS Home and Lock Screen widgets and Android home screen widget (expo-widgets), Live Activity and Dynamic Island for the sleeping pet with predicted wake-up, local wake-up reminder, Android overlay and category-only notification counter in a local Expo module, "On this phone" permission screen, capability sync via heartbeat, EAS profiles and an Android native CI build (ADR 0018).
- Phase 5b Personal Runner: pairing with one-time codes, Ed25519 runtime identity with signed requests and replay protection, server-signed single-use task envelopes, hand-off of chat replies and check-ins to the user's runner, provider checks and output filter on the server, revoke and kill switch, `/runners` page, `pet-runner` CLI with local models or own API keys and a multi-arch Docker image, export format 5 (ADR 0009).
- Phase 5 AI companion: chat with the pet (web, mobile) through a worker with a Postgres task queue and leases, default-deny provider policy registry (OpenRouter approved; others restricted, experimental or disabled), managed AI with hard per-user budgets, BYOK with envelope encryption, memories with rule check and approval of the pet's suggestions, personality with bounded change and reset, proactive check-ins (opt-in, quiet hours), kill switches, crisis path and AI disclosure, export format 4 (ADR 0017).
- Phase 4 cross-device presence: device registration with client-generated secrets, capabilities vs permissions, heartbeats with replay protection, deterministic presence engine (manual choice, engagement with stickiness, leases/timeouts), device overview in web and mobile, travel animation, desktop overlay that hides while the pet is elsewhere, unpairing that ends the device's session, export format 3 (ADR 0016).
- Phase 1 foundation: pnpm monorepo, shared packages (protocol, core, i18n, database, api-client), Supabase migration with RLS and SQL tests, Next.js web app (OTP login, account, export, deletion, API v1), Expo app (OTP login, account), CI workflow and Dependabot.

- Phase 0 architecture documents, ADRs 0001–0013, issue list.

### Fixed

- The input of the chat on phones no longer ends up behind the bottom bar or the keyboard.
- The pet keeps the thread between chat and PC tasks: tasks for the PC know the conversation before them, and chat replies know how earlier tasks ended (ADR 0037).
- Security overrides for the transitive dependencies `node-forge` and `ws` (high-severity advisories that failed `pnpm audit` on main).
- Explicit `select` grants for the service role: new Supabase projects no longer grant them by default, which would have broken the health check and physical pet bodies.
- Task queue: concurrent workers could claim two tasks of the same user; a unique index now allows one running task per user (found by the phase 9 load test).
