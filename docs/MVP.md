# MVP-Spezifikation / MVP Specification

Quelle: MASTER_PROMPT Abschnitte 2 und 31. / Source: MASTER_PROMPT sections 2 and 31.

## Deutsch

### Ein Satz

Ein Nutzer lässt ein eigenes Pet aus einem Ei schlüpfen, das serverseitig weiterlebt, im Web, auf Windows und mobil denselben Zustand zeigt, zwischen Geräten wechselt, mit ihm spricht, sich erinnert und unter Kostenkontrolle mindestens eine bestätigungspflichtige Hintergrundaufgabe erledigt, wahlweise über Managed API, eigenen API-Key oder eigenen Personal Runner.

### Umfang = Phasen 0 bis 5b

| Phase | Inhalt                                                                                                 | Abnahmekriterien (Abschnitt 31)     |
| ----- | ------------------------------------------------------------------------------------------------------ | ----------------------------------- |
| 0     | Research, Architektur, ADRs, Issues                                                                    | –                                   |
| 1     | SaaS Foundation: Monorepo, Auth, Profil, Export, Löschung, CI                                          | 1, 17 (Grundversion), 14 (RLS-Teil) |
| 2     | First Living Pet: Ei, Schlüpfen, Life Engine, Darstellung Web und Mobile                               | 2, 3, 6, 7, 16                      |
| 3     | Desktop Body (Tauri, Windows)                                                                          | 4                                   |
| 4     | Cross-Device Presence                                                                                  | 5, 8, 13 (Geräte)                   |
| 5     | AI Companion: Worker, Provider, Chat, Memory, Aufgaben, Bestätigungen, Kosten, Kill-Switch, Krisenpfad | 9, 10, 11, 12, 15, 18, 20, 21, 22   |
| 5b    | Personal Runner                                                                                        | 13 (Runtimes), 14 (Runner), 19      |

### Nicht-Ziele

Mehrere Pets pro Nutzer, Social/Multiplayer/Handel, Skill Marketplace, Abo-basierte KI-Zugänge (SIWC, Claude-Abos), Managed Pet Pods, macOS-/Linux-Desktop, Widgets/Live Activities/Android-Overlay/Notification Listener (Phase 6), produktives Billing (Phase 9), mehr als zwei Integrationen, Unity, Redis, BullMQ, Message Broker.

### Abnahme

Jedes Kriterium 1–22 ist durch einen automatisierten Test oder ein reproduzierbares Prüfprotokoll belegt. Die Zuordnung Kriterium → Test steht in `docs/TESTING.md` (ab Phase 1).

## English

### One sentence

A user hatches their own pet from an egg; it keeps living on the server, shows the same state on web, Windows and mobile, moves between devices, talks, remembers, and completes at least one approval-gated background task under cost control, via managed API, own API key or own Personal Runner.

### Scope = phases 0 to 5b

See the table above (phase → acceptance criteria from MASTER_PROMPT section 31).

### Non-goals

Multiple pets per user, social/multiplayer/trading, skill marketplace, subscription-based AI access (SIWC, Claude subscriptions), managed pet pods, macOS/Linux desktop, widgets/live activities/Android overlay/notification listener (phase 6), production billing (phase 9), more than two integrations, Unity, Redis, BullMQ, message broker.

### Acceptance

Each criterion 1–22 is backed by an automated test or a reproducible test protocol; the mapping lives in `docs/TESTING.md` (from phase 1).
