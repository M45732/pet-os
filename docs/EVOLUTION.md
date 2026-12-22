# Evolution and content (phase 8)

Decisions: ADR 0021 (rules), ADR 0022 (assets). Numbers: `packages/core/src/evolution/catalogue.ts`.

## Stages

| Step          | Needs                          | Reward |
| ------------- | ------------------------------ | ------ |
| egg → baby    | hatch (phase 2)                | 10 XP  |
| baby → child  | level 4 and 2 days since hatch | 20 XP  |
| child → adult | level 8 and 7 days since hatch | 40 XP  |

The user presses "Grow up" when the pet is ready. Adult form: `bright` (outgoing personality) or `wild` (explorer personality).

## Adventures

| Adventure   | Duration | From           | XP  | Possible finds                                |
| ----------- | -------- | -------------- | --- | --------------------------------------------- |
| meadow_walk | 30 min   | level 1, baby  | 15  | pot plant, ball, party hat                    |
| creek       | 2 h      | level 3, baby  | 35  | rug, scarf, beanie, lamp                      |
| hilltop     | 4 h      | level 5, child | 60  | flower crown, books, burrow, picture          |
| old_forest  | 8 h      | level 8, adult | 100 | bell collar, bow tie, treehouse, cloud castle |

Needs at least 25 energy and an awake pet. The outcome is fixed at the start and shown after return. A find the pet already owns becomes +10 XP.

## Achievements

first_steps (hatched → cosy nest), good_appetite (10 feeds → rug), playmate (10 plays → ball), growing_up (child → party hat), all_grown_up (adult → cloud castle), level_five (→ beanie), level_ten (→ picture), first_adventure (→ pot plant), seasoned_explorer (10 adventures → treehouse), collector (8 items → bow tie), home_maker (3 decorations placed → books).

## Fairness rules (plan 20, 25)

- Everything is earned by caring and adventures; nothing is sold; no currency.
- No streaks, no daily rewards, no decay of items, no penalty for collecting late.
- Random elements (adventure finds) are free, seeded per pet and never re-rollable.
