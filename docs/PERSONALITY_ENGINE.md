# Personality engine (outline)

Status: outline for phase 5 (plan section 8). Nothing of this is implemented in phase 2; the phase 2 pet has no personality data yet.

## Model

- Stable traits (0–100): curiosity, playfulness, calmness, independence, courage, sociability, caringness, humour, creativity, conscientiousness. Stored structured in `pet_personalities` (phase 5), never as free text.
- Short-term mood: derived from needs by the life engine today (`moodOf`); later blended with recent events.
- Traits and mood are stored separately.

## Change

- Slow and bounded: at most a few points per trait per week, each change with cause and source in a history table.
- The user can configure part of the personality and reset unwanted developments.

## Influence (planned)

- Life engine: trait-dependent weights for autonomous activities (e.g. curiosity raises `explore`), introduced as a new rules version.
- Animations and reactions: trait-dependent variants of the same animation state.
- Language: a compact trait summary in the prompt (phase 5), only when needed.

## Open questions

- Initial trait distribution per species vs. random per pet (seeded like the life engine).
- How visible the trait values are in the UI.

---

## Deutsch (Kurzfassung)

Gliederung für Phase 5: zehn stabile Charaktermerkmale (strukturiert gespeichert) und eine davon getrennte, kurzfristige Stimmung. Änderungen erfolgen langsam, begrenzt und mit Ursache nachvollziehbar; Nutzer können Teile konfigurieren und zurücksetzen. In Phase 2 hat das Pet noch keine Persönlichkeitsdaten.
