# ADR 0021: Evolution, inventory, adventures and achievements

Status: Accepted (phase 8)

Date: 2026-12-20

## Context

Phase 8 of the plan adds more species, evolutions, inventory, accessories, homes, adventures, achievements and an asset pipeline. Plan 20 forbids pay-to-win, manipulative rewards, streak or daily-attendance pressure and paid random loot boxes; plan 25 forbids guilt and dependency mechanics. Writes stay commands (ADR 0010), every new table needs RLS, a two-user SQL test, export and deletion.

## Decision

1. **Stages** `egg → baby → child → adult`. A step is possible once the pet has the level **and** the age since hatching (baby→child: level 4, 2 days; child→adult: level 8, 7 days). The user triggers it with the pet command `pet.evolve`; nothing happens on a timer and there is no deadline. A step gives a little XP (20 / 40).
2. **Adult form** (`bright` or `wild`) is chosen at the step to adult from the personality (phase 5): outgoing traits (playfulness, sociability, humour, creativity) against explorer traits (curiosity, courage, independence, calmness); ties go to `bright`. The collection page shows which form the personality points to now, so nothing is hidden.
3. **Items** are a fixed catalogue (16 items: head and neck accessories, homes, decorations) in `@pet-agent/protocol` and in the table `item_definitions` (tests keep both in sync). Items are **earned only**: achievement rewards and adventure finds. There is no shop, no currency and no purchase path.
4. **Inventory** is a collection: one row per (pet, item), so a pet owns each item at most once. A row has an optional slot: `head`, `neck`, `home` or `deco_1…deco_6`. Wearing is denormalised into `pets.appearance` (`{head, neck, home}`) so every client renders the look from the pet view alone. Command `item.equip`.
5. **Adventures** (`adventure.start`, `adventure.claim`): the pet leaves for 30 min to 8 h; one open adventure per pet (partial unique index). The outcome (XP, story, optional find) is computed by the server **at the start** from a seeded PRNG (`adventure:<pet>:<lifetime started adventures (pets.adventures_started)>:<adventure>`), stored, and hidden until `ends_at`: clients have no column grant on `adventures.outcome` and read through the view `adventures_visible`, which returns it only once `ends_at` has passed. An item the pet already owns becomes +10 XP. While the pet is out, life actions and growing up are refused (`on_adventure`). The pet waits after returning; there is no penalty for collecting late.
6. **Achievements** are computed from server facts only (feeds and plays from `pet_activities` with source `user`, level, stage, adventures, items, placed decorations) and unlocked idempotently by `app_unlock_achievements` after each command and on `GET /progress` (self-healing). Rewards are fixed items, not random.
7. Refusals from SQL use errcode `P0422` with the refusal code as message and map to HTTP 409 with that code.

## Alternatives

- Automatic evolution on a timer: simpler, but takes the moment away from the user and creates "missed it" pressure.
- Random or purchasable item drops: forbidden by plan 20.
- Inventory with stack counts: not needed while every item is unique; duplicates turn into XP instead.
- Computing the adventure outcome at claim time: would let a client retry claims until it likes the result; fixing it at the start makes it deterministic and testable.

## Consequences

- Content numbers live in `packages/core/src/evolution/catalogue.ts`; changing them never rewrites what a pet already earned.
- Clients render accessories and homes from generated assets (ADR 0022).
- Adventure rows older than 12 months are deleted when a new adventure starts or one is claimed (retention, `docs/PRIVACY.md`).
- Export format 7 adds `progress` (inventory, adventures, achievements).
