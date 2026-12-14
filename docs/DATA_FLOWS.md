# Data flows

What is sent where and when. Shown to users in simplified form in the privacy area.

| Flow       | From → To                                  | Data                                                | When                    | Phase |
| ---------- | ------------------------------------------ | --------------------------------------------------- | ----------------------- | ----- |
| Sign-in    | client → Supabase Auth                     | e-mail, OTP                                         | login                   | 1     |
| Profile    | client ↔ API ↔ Postgres                    | display name, locale, birth year                    | on change               | 1     |
| Export     | API → client                               | all own rows                                        | on request              | 1     |
| Pet state  | API/worker ↔ Postgres → Realtime → clients | state, version                                      | on change               | 2     |
| Presence   | client → API                               | heartbeat, foreground flag, abstract activity level | every 30 s while active | 4     |
| Chat       | client → API → worker → AI provider        | message, compact personality, selected memories     | on message              | 5     |
| Agent task | worker/runner → AI provider                | minimal task context                                | on task                 | 5/5b  |
| BYOK key   | client → API (once) → encrypted storage    | API key                                             | on setup                | 5     |
| Runner     | runner ↔ API                               | signed tasks/results, heartbeats                    | while paired            | 5b    |
| Sensors    | device → local filter → API                | only allowed, filtered events                       | per sensor consent      | 6/7   |

Never transmitted: passwords, access codes, 2FA codes, payment details, unapproved app content, raw keystrokes.

```mermaid
flowchart LR
  subgraph Device
    S[Sensors] --> F[Local privacy filter]
    UI[Client UI]
  end
  F -- allowed events --> API
  UI -- commands --> API
  API --> DB[(Postgres EU)]
  DB --> RT[Realtime] --> UI
  W[Worker EU] --> DB
  W -- minimal context --> AI[(AI provider)]
```
