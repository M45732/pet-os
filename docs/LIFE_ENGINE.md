# Life engine

Code: `packages/core/src/life` (`@pet-agent/core/life`). Schemas: `packages/protocol/src/pet.ts`. Decision: ADR 0014.

The life engine makes the pet feel alive without any AI call (MVP criterion 16). It is a pure, deterministic function; the server's result is authoritative, clients may run the same code to predict animations.

## State

| Field                    | Meaning                                                                                         |
| ------------------------ | ----------------------------------------------------------------------------------------------- |
| `rulesVersion`           | rule set the snapshot was written with (`RULES_V1`)                                             |
| `mode`                   | `egg`, `awake`, `asleep`                                                                        |
| `activity`               | `egg`, `idle`, `walk`, `sit`, `think`, `explore`, `snack`, `sleep`, `eat`, `play`               |
| `activitySince`          | start of the current activity                                                                   |
| `needs`                  | satisfaction 0–100 (100 = fully met): `satiety`, `energy`, `joy`, `curiosity`, `social`, `rest` |
| `simulatedUntil`         | the snapshot is valid up to this instant (always on the step grid)                              |
| `lastInteractionAt`      | last user action, drives the welcome-back greeting                                              |
| `cooldowns.feed / .play` | last feed / play, limits XP farming                                                             |

Derived, never stored: wellbeing ("Wohlbefinden", weighted mean of needs), mood (`happy`, `content`, `sleepy`, `hungry`, `tired`, `bored`, `lonely`) and the animation state (ADR 0007).

## `simulate(state, to, seed)`

- Time advances in 10-minute steps aligned to the Unix epoch. Each step draws randomness from its own generator seeded by `pet id + step index` (FNV-1a → mulberry32). Therefore `simulate(simulate(s, b), c) = simulate(s, c)`: the server can evaluate lazily at any moment and get the same result as one long run.
- Each step: needs drift (awake or asleep), the current activity adds its effect, every need is clamped to `[floor = 15, 100]`. Then the next mode and activity are chosen: sleep below 20 energy, wake at 95 (or early from 70 with 5 % per step), otherwise a weighted choice between `idle`, `walk`, `sit`, `think`, `explore` (when curious and rested) and `snack` (when hungry, up to satiety 45).
- Episodes of `sleep`, `explore`, `snack` and `think` are returned as activities with source `simulated` (at most 50 per call). The UI shows them as the pet's own life, never as real agent work (`agent_action`, phase 5).
- An egg does not change until it hatches.
- Absences longer than 7 days are fast-forwarded: the pet continues from a calm, awake baseline 7 days before `to`.

## Actions (`runAction`)

`runAction` simulates up to `now`, then applies the user's action. Refusals are expected results, not errors.

| Action  | Requires            | Effect                                                               | XP                                      |
| ------- | ------------------- | -------------------------------------------------------------------- | --------------------------------------- |
| `hatch` | egg                 | awake, all needs 80                                                  | 10                                      |
| `feed`  | awake, satiety < 95 | satiety +35, joy +5, social +5, activity `eat`                       | 5 if satiety was < 80 and 10 min passed |
| `play`  | awake, energy ≥ 20  | joy +25, social +20, curiosity +10, energy −10, rest −10, satiety −5 | 10 if 10 min passed since the last play |
| `sleep` | awake               | asleep                                                               | –                                       |
| `wake`  | asleep              | awake, idle                                                          | –                                       |

The first action after 12 hours away is a reunion: social +25, joy +15 and a `pet.greeted` event. The pet never dies and never gets permanently ill; needs have a floor and recover fast (docs/SAFETY_AND_WELLBEING.md: greeting instead of blame, no guilt).

Levels: level _n_ needs `25 · (n − 1)²` XP. XP is only ever granted by the server.

Events produced: `pet.hatched`, `pet.fed`, `pet.played`, `pet.slept`, `pet.woke`, `pet.greeted`, `pet.level.up`, `pet.mood.changed`.

## Tests

`packages/core/src/life/life.test.ts` uses fast-check: determinism, value ranges for any start state and up to 10 days, composition of windows, plausibility after 72 h, 96 h and 30 days without clients (MVP criterion 6) including fast recovery, plus unit tests for every action and refusal.

## Changing rules

Add `RULES_V2` next to `RULES_V1`, register it in `rulesFor`, point `CURRENT_RULES` to it. Existing snapshots keep their version; a migration to the new rules happens at the next write (the server may re-stamp the snapshot). Never edit a released rule set.

---

## Deutsch (Kurzfassung)

Die Life Engine simuliert das Leben des Pets ohne KI. `simulate()` ist eine reine Funktion in 10-Minuten-Schritten mit Zufall aus einem pro Schritt gesäten Generator (Pet-ID + Schrittindex), daher liefern Server und Clients dasselbe Ergebnis und die Auswertung kann jederzeit „lazy“ erfolgen. Bedürfnisse liegen zwischen 15 und 100: Das Pet stirbt nicht, wird nicht dauerhaft krank und erholt sich nach Abwesenheit schnell; die erste Interaktion nach 12 Stunden ist eine Begrüßung. Während der Abwesenheit entstehen Erlebnisse mit Quelle `simulated`. Füttern, Spielen, Schlafen und Aufwecken sind Aktionen mit klaren Ablehnungsgründen; Erfahrung vergibt nur der Server. Regeln sind versioniert (`rulesVersion`).
