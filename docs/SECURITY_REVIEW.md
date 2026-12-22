# Security review (phase 9, 2026-12-20)

Internal review by the coding agent before launch preparation. It is **not** an external penetration test; that remains an owner task before production (see `docs/PROGRESS.md`). Threat model: `docs/SECURITY_MODEL.md`.

## Automated checks (run on every `pnpm db:test`, `pnpm check`, CI)

| Check                                                                                                           | Where                                          | Result 2026-12-20             |
| --------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- | ----------------------------- |
| Every table in `public` has row level security                                                                  | `supabase/tests/95_phase9_billing.sql`         | pass                          |
| `anon`/`authenticated` hold no INSERT/UPDATE/DELETE/TRUNCATE grant on any table (writes are commands, ADR 0010) | same                                           | pass                          |
| No `app_*` function is executable by clients                                                                    | same                                           | pass                          |
| Every `security definer` function pins `search_path`                                                            | same                                           | pass                          |
| Two-user RLS tests for every tenant table                                                                       | `supabase/tests/*.sql` (phases 1–9)            | pass                          |
| No client write policies in migrations                                                                          | `packages/database/src/schema.test.ts`         | pass                          |
| Every user table covered by export or deletion                                                                  | same                                           | pass                          |
| Secret scanning                                                                                                 | CI job `gitleaks`                              | configured (runs on GitHub)   |
| Dependency audit, high and above                                                                                | CI step `pnpm audit --audit-level high --prod` | pass locally: 0 high/critical |

`pnpm audit --prod` lists 5 **moderate** advisories, all in transitive mobile dependencies (`minimatch` via `expo > @expo/fingerprint`, `css-what` via `react-native-svg > css-select`). Both are build-time or SVG-parsing paths without untrusted input in our app; they are resolved by the next Expo SDK / react-native-svg releases. Tracked, not overridden (overrides could break Expo's pinned versions).

## Manual review by area

| Area              | Reviewed                                                  | Finding                                                                                                                                                                                                                                                                                       |
| ----------------- | --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Task queue        | per-user serialisation under concurrency                  | **Fixed**: two workers could start two tasks of one user (found by `pnpm db:load`, `docs/SCALING.md`); unique index + claim fix                                                                                                                                                               |
| Payment webhooks  | signature/secret check, replay, ordering, account binding | Stripe v1 HMAC with tolerance, constant-time compares, dedupe by event id, stale events ignored, subscription cannot move between accounts; raw body limited to 256 KiB                                                                                                                       |
| Checkout          | who can buy for whom                                      | user id comes from the session, never from the body; plan id validated; rate limited                                                                                                                                                                                                          |
| Account deletion  | paid subscriptions                                        | web subscriptions cancelled first, deletion stops on failure; store subscriptions documented                                                                                                                                                                                                  |
| Agent tools       | permission enforcement outside the model                  | unchanged from ADR 0019; plan features are enforced in the worker, not the prompt                                                                                                                                                                                                             |
| Personal runner   | request signatures, replay                                | unchanged from ADR 0009; runner claim now also respects the one-running-task rule                                                                                                                                                                                                             |
| Health endpoint   | information leakage                                       | returns only status, version and time                                                                                                                                                                                                                                                         |
| Logs              | personal data                                             | handlers log codes and ids only                                                                                                                                                                                                                                                               |
| Social (phase 10) | discovery, probing, cross-user data, abuse                | no search; codes 32^8 with 20 requests/day; same answer for unknown, own, blocked and suspended codes; block/report only for related people; friends get a fixed pet card built server-side (SQL test checks the keys); presets instead of free text; operator pause, suspension, name hiding |
| Bodies (phase 10) | pairing, token-only access                                | pairing codes 50 bits, 10 min, single use, hash only; token-only endpoints work for `embedded` devices only; disabled device or revoked `render.pet` gets no pet                                                                                                                              |

## Open before production

- External penetration test of web, API and runner protocol.
- Rate limiting is per instance (in memory); a shared limiter (e.g. Upstash, Postgres) is needed for several instances.
- Branch protection on `main` and required CI (repo admin).
- Error tracking and alerting (`docs/MONITORING.md`).
- Legal review of crisis texts, AI disclosure, consent texts and store descriptions.
