# Phase 4 – Cross-device presence

P4-01 … P4-03 are outlined in [phase-3-to-5b.md](phase-3-to-5b.md) and get the full field set when the phase starts. P4-00 comes first and blocks them.

### P4-00 Test foundation (MASTER_PROMPT 0.8)

- **Goal:** make the binding test-first rules enforceable before new feature work starts, so every later phase can begin with the tests for its acceptance criteria.
- **Description:** CI collects coverage (`pnpm test:coverage`) but enforces no thresholds. There are no component or end-to-end tests. The criterion → test mapping in `docs/TESTING.md` covers MVP criteria 1, 14 and 17 only.
- **Requirements:**
  1. Coverage thresholds in `vitest.config.ts` for `packages/core` and `packages/protocol`, target 90 % lines and branches. If current coverage is lower, set the threshold to the measured value rounded down, document the gap in `docs/TESTING.md` and raise it in later PRs. No threshold for the whole repo.
  2. `pnpm test:all` runs every mandatory local suite (format check, lint, typecheck, unit with coverage, cycle check, DB tests when PostgreSQL is available). The per-level commands stay.
  3. Playwright for `apps/web` with a first end-to-end test: sign-up → hatch → feed, against a local Supabase started by the Supabase CLI. Runs as its own CI job on the Linux runner.
  4. Testing Library set up for web components and React Native components, each with one existing component covered as a template.
  5. ESLint rule that forbids `Date.now()`, `new Date()` without arguments, `Math.random()` and `crypto.randomUUID()` in `packages/core` and `packages/protocol`; existing violations replaced by injected clock, random source or ID generator.
  6. Test factories and a two-tenant helper for TypeScript integration tests (the SQL suites already use two users).
  7. `docs/TESTING.md`: test levels, the test-first workflow, and the criterion → test mapping for all 22 MVP criteria (status "planned (phase X)" where not yet testable).
  8. Pull request template: a "Tests" section (new and changed tests; for bug fixes the failing output before the fix).
- **Acceptance:** CI fails when coverage of a core package drops below its threshold (shown once with a temporary change that is not committed); `pnpm test:all` exists and is documented in `AGENTS.md`; at least one Playwright test green in CI; the lint rule fails on `Date.now()` in `packages/core`; mapping in `docs/TESTING.md` complete; PR template updated.
- **Dependencies:** MASTER_PROMPT 0.8 merged (branch `docs/test-first-development`). No hosted Supabase project needed.
- **Security:** fixtures without personal data; CI uses only the local Supabase default keys, no secrets.
- **Tests:** new test helpers (factories, two-tenant helper, clock and ID fakes) have their own unit tests.
- **Phase:** 4 (first issue)
- **Status (2026-12-17):** part 1 done on branch `feat/p4-00-test-foundation`: requirements 1, 2, 5, 7, 8 (thresholds, `test:all`, determinism lint rule with its own test, workflow and full criterion mapping in `docs/TESTING.md`, PR template). Part 2 open: requirements 3, 4, 6 (Playwright E2E with local Supabase, Testing Library templates, factories and two-tenant helper for TypeScript integration tests). Part 2 needs Docker for `supabase start`, which the agent environment lacks; it can be built and verified in CI.
