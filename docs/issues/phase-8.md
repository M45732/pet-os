# Phase 8 – Evolution and Content

## P8-01 Species and asset pipeline v2

- **Goal:** three original species with stage looks, rendered the same on all clients (ADR 0022).
- **Description:** generic generator, manifest v2 with stages, slot composition, egg choice at onboarding (web, mobile).
- **Acceptance:** `pnpm assets:check` green; species and items match protocol and SQL seed; every frame has crest/head/neck slots.
- **Tests:** `packages/pet-assets/src/pet-assets.test.ts`.
- **Status:** done.

## P8-02 Evolution

- **Goal:** the pet grows up from baby to child to adult; adult form from personality (ADR 0021).
- **Description:** `pet.evolve` command, level and age conditions, form choice, collection page shows what is missing.
- **Acceptance:** refused with `not_ready` before the conditions, with `on_adventure` while out; no timer, no deadline.
- **Tests:** `packages/core/src/evolution/evolution.test.ts`, `supabase/tests/90_phase8_progression.sql`.
- **Status:** done.

## P8-03 Inventory, accessories and homes

- **Goal:** collect, wear and place items; theme the home.
- **Description:** `item_definitions`, `inventory_items`, `item.equip`, `pets.appearance`, `/collection` page (web), wear/move-in on mobile.
- **Acceptance:** only owned items; slot must fit the item; worn items show on every client; no purchase path.
- **Security:** RLS select-own; writes only through `app_progress_command` (service role).
- **Tests:** SQL suite (two users), `progress-handlers.test.ts`, `progress-handlers.pg.test.ts`.
- **Status:** done.

## P8-04 Adventures

- **Goal:** the pet goes out alone and comes back with a story and maybe a find.
- **Description:** four adventures (30 min – 8 h), outcome fixed and hidden at start (seeded), claim grants XP and item, duplicates become XP; life actions wait while out.
- **Acceptance:** one open adventure per pet; `not_back_yet` before the end; level/stage/energy checks; replay-safe via idempotency keys.
- **Tests:** core, SQL and API (unit and real SQL) tests.
- **Status:** done.

## P8-05 Achievements

- **Goal:** gentle milestones with fixed item rewards (no streaks, no daily pressure).
- **Description:** 11 achievements measured on server facts, unlocked idempotently after commands and on read.
- **Tests:** core, SQL and API tests.
- **Status:** done.

## P8-06 Export, deletion, docs

- **Goal:** new tables in export (format 7) and deletion; retention of adventures 12 months.
- **Tests:** `protocol.test.ts`, `database` schema tests, SQL suite.
- **Status:** done.
