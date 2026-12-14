# Phase 2 – First living pet

Common fields unless stated: **Security:** commands only, RLS select-own, server-authoritative state. **Tests:** unit + SQL RLS tests.

### P2-01 Life engine `simulate()`
- **Goal:** pure deterministic simulation of needs and activities.
- **Requirements:** seeded PRNG (pet id + time window), `rulesVersion`, floors for needs, fast recovery after absence, `simulated` activities.
- **Acceptance:** property tests (fast-check): determinism, value ranges, 72 h+ absence plausible (criterion 6).  **Phase:** 2

### P2-02 Pet tables and outbox
- **Goal:** `pet_species`, `pets` (`state_version`), `pet_states`, `pet_activities`, `pet_experience`, `events`.
- **Acceptance:** RLS tests two users; export/deletion updated.  **Phase:** 2

### P2-03 Commands: create pet, hatch, feed, play, sleep
- **Goal:** command routes with idempotency and events.  **Acceptance:** criterion 2, 7.  **Phase:** 2

### P2-04 Realtime broadcast (ADR 0004)
- **Goal:** trigger broadcast on `pet:<id>`, RLS on `realtime.messages`, client hook with version check.  **Acceptance:** two clients see the same state (prep for criterion 5).  **Phase:** 2

### P2-05 Animation manifest + first species assets
- **Goal:** Zod manifest schema, own SVG placeholder mascot with licence manifest in `assets/pets/<species>/`.  **Phase:** 2

### P2-06 Web pet client
- **Goal:** egg/hatch onboarding, pet home with sprite player, interactions.  **Phase:** 2

### P2-07 Mobile pet client
- **Goal:** same as web with `react-native-svg` renderer.  **Phase:** 2

### P2-08 Docs: LIFE_ENGINE.md, PERSONALITY_ENGINE.md (outline)  **Phase:** 2
