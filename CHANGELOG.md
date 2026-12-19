# Changelog

All notable changes. Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), versions: Semantic Versioning.

## [Unreleased]

### Added

- Phase 4 cross-device presence: device registration with client-generated secrets, capabilities vs permissions, heartbeats with replay protection, deterministic presence engine (manual choice, engagement with stickiness, leases/timeouts), device overview in web and mobile, travel animation, desktop overlay that hides while the pet is elsewhere, unpairing that ends the device's session, export format 3 (ADR 0016).
- Phase 1 foundation: pnpm monorepo, shared packages (protocol, core, i18n, database, api-client), Supabase migration with RLS and SQL tests, Next.js web app (OTP login, account, export, deletion, API v1), Expo app (OTP login, account), CI workflow and Dependabot.

- Phase 0 architecture documents, ADRs 0001–0013, issue list.
