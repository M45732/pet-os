# Personality engine (phase 5)

Implemented in `packages/core/src/ai/personality.ts`, stored in `pet_personalities` (current traits, baseline, version) and `personality_changes` (history with cause and source).

## Model

- Ten stable traits, integers 0–100: curiosity, playfulness, calmness, independence, courage, sociability, caringness, humour, creativity, conscientiousness. Stored structured, never as free text.
- Initial values are seeded from the pet id (deterministic), each between 35 and 65; they are also the **baseline**.
- Mood stays separate: it is derived from needs by the life engine (`moodOf`).

## Change rules

| Rule                     | Value                                                                               |
| ------------------------ | ----------------------------------------------------------------------------------- |
| Weekly limit (automatic) | at most 6 points per trait per rolling 7 days                                       |
| Drift band               | always within baseline ± 25 (and 0–100), also for user changes                      |
| User adjustment          | ± 10 per change, ignores the weekly limit, still inside the drift band              |
| Reset                    | single traits or all traits back to baseline                                        |
| History                  | every change: trait, delta, cause, source (`user`, `experience`, `reset`, `system`) |
| Concurrency              | `expectedVersion` on every commit (`P0410` on conflict)                             |

Automatic changes from experiences use the same `applyTraitChanges` function; their sources (life events, long-term interaction patterns) are wired in Phase 8 (Evolution). In Phase 5 traits change only by user adjustment or reset.

## Influence

- Language: `personalitySummary` adds a short trait description (DE/EN) to the system prompt.
- Life engine and animations: planned as a new rules version (Phase 8).

## UI

`/ai` (web) shows all traits as meters with a reset button. Values are visible to the user (open question from Phase 0 resolved: visible).
