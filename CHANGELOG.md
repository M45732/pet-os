# Changelog

All notable changes. Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), versions: Semantic Versioning.

## [Unreleased]

### Added

- Phase 5 AI companion: chat with the pet (web, mobile) through a worker with a Postgres task queue and leases, default-deny provider policy registry (OpenRouter approved; others restricted, experimental or disabled), managed AI with hard per-user budgets, BYOK with envelope encryption, memories with rule check and approval of the pet's suggestions, personality with bounded change and reset, proactive check-ins (opt-in, quiet hours), kill switches, crisis path and AI disclosure, export format 4 (ADR 0017).
- Phase 4 cross-device presence: device registration with client-generated secrets, capabilities vs permissions, heartbeats with replay protection, deterministic presence engine (manual choice, engagement with stickiness, leases/timeouts), device overview in web and mobile, travel animation, desktop overlay that hides while the pet is elsewhere, unpairing that ends the device's session, export format 3 (ADR 0016).
- Phase 1 foundation: pnpm monorepo, shared packages (protocol, core, i18n, database, api-client), Supabase migration with RLS and SQL tests, Next.js web app (OTP login, account, export, deletion, API v1), Expo app (OTP login, account), CI workflow and Dependabot.

- Phase 0 architecture documents, ADRs 0001–0013, issue list.
