# Roadmap

Stand / As of: 2026-12-17. Phasen nach MASTER_PROMPT 30. / Phases per MASTER_PROMPT 30.
Keine Termine: Reihenfolge und Abhängigkeiten zählen. / No dates: order and dependencies matter.
Querschnitt: testgetriebene Entwicklung nach MASTER_PROMPT 0.8; jede Phase beginnt mit den Tests ihrer Abnahmekriterien. / Cross-cutting: test-first per MASTER_PROMPT 0.8; every phase starts with the tests for its acceptance criteria.

| Phase   | DE                                                   | EN                                     | Hängt ab von / Depends on          | Status                    |
| ------- | ---------------------------------------------------- | -------------------------------------- | ---------------------------------- | ------------------------- |
| 0       | Research und Architektur                             | Research and architecture              | –                                  | übernommen (PR #1)        |
| 1       | SaaS Foundation                                      | SaaS foundation                        | 0                                  | übernommen (PR #2)        |
| 2       | Erstes lebendes Pet                                  | First living pet                       | 1                                  | übernommen (PR #7–#9)     |
| 3       | Desktop-Körper (Windows)                             | Desktop body (Windows)                 | 2                                  | übernommen (PR #10)       |
| 4       | Geräteübergreifende Präsenz                          | Cross-device presence                  | 2, 3, P4-00 (Test-Grundlage)       | als Nächstes              |
| 5       | KI-Begleiter                                         | AI companion                           | 2 (4 für proaktive Gerätehinweise) | geplant                   |
| 5b      | Personal Runner                                      | Personal runner                        | 5 (Managed-Pfad läuft)             | geplant                   |
| **MVP** | Phasen 0–5b                                          | phases 0–5b                            |                                    |                           |
| 6       | Mobile Systemintegration                             | Mobile system integration              | 2, 4                               | MVP-Ausbau                |
| 7       | Nützlicher Agent (Skills, MCP, max. 2 Integrationen) | Useful agent                           | 5                                  | MVP-Ausbau                |
| 8       | Evolution und Content                                | Evolution and content                  | 2                                  | später                    |
| 9       | Kommerzieller Start (Stripe, RevenueCat, Store)      | Commercial launch                      | 5b, 8                              | später, nur nach Freigabe |
| 10      | Soziales Ökosystem                                   | Social ecosystem                       | 9                                  | später                    |
| 11      | Abo-Integrationen und Pet Pods                       | Subscription integrations and pet pods | Anbieterfreigaben                  | später, nur nach Freigabe |

```mermaid
flowchart LR
  P0[0 Research] --> P1[1 Foundation] --> P2[2 Living Pet]
  P2 --> P3[3 Desktop] --> T[P4-00 Test foundation] --> P4[4 Presence]
  P2 --> P5[5 AI Companion] --> P5b[5b Runner]
  P4 --> P6[6 Mobile System]
  P5 --> P7[7 Useful Agent]
  P2 --> P8[8 Evolution]
  P5b --> P9[9 Launch]
  P8 --> P9 --> P10[10 Social]
  P9 --> P11[11 Subscriptions & Pods]
```

Detaillierte Aufgaben: `docs/issues/`. / Detailed tasks: `docs/issues/`.
