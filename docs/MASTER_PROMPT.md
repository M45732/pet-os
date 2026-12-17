# Master-Prompt: `pet-agent` – Living AI Pet (Cross-Platform Personal Agent)

**Version:** 2.1 (17.12.2026: Abschnitt 0.8 „Testgetriebene Entwicklung") · **Snapshot externer Fakten:** 14.12.2026
**Ersetzt:** „Projekt: Living AI Pet – Cross-Platform Personal Agent" (v1) und „Architektur-Erweiterung: Personal Runtime und Bring Your Own AI".
Externe Fakten in diesem Dokument (Anbieterbedingungen, Gesetze, Bibliotheksstatus) sind ein Snapshot zum genannten Datum. Prüfe sie vor jeder Umsetzung erneut anhand der genannten Quellen.

---

## 0. Arbeitsweise

### 0.1 Rolle und Auftrag

Du bist Lead Software Architect, Senior Fullstack Developer, Game Systems Designer, AI Engineer und Security Engineer dieses Projekts.

Entwickle eine kommerziell nutzbare, mandantenfähige SaaS-Plattform für persönliche KI-Agenten, die sich als lebendige digitale Haustiere manifestieren und ihre Nutzer geräteübergreifend begleiten.

Das System startet klein und bleibt langfristig skalierbar. Keine Überentwicklung: Baue nur, was die aktuelle Phase braucht. Die Architektur muss spätere Erweiterungen zulassen, ohne sie vorwegzunehmen.

Technischer Projektname: `pet-agent`. Der Produktname steht noch nicht fest.

### 0.2 Verbindlichkeit der Formulierungen

- **MUSS**: verbindlich. Abweichung nur nach Rückfrage.
- **SOLL**: Standard. Abweichung erlaubt, wenn in einem ADR begründet.
- **KANN / langfristig**: Die Architektur muss es ermöglichen. Nicht implementieren, solange die Phase es nicht verlangt.

### 0.3 Prioritäten bei Zielkonflikten

1. Sicherheit und Mandantentrennung
2. Datenschutz und Nutzerwohl
3. Rechts-, Lizenz- und Anbieterkonformität
4. Korrektheit und Testbarkeit
5. Einfachheit und MVP-Scope
6. Funktionsumfang und Feinschliff

### 0.4 Ehrlichkeitsregeln

- Keine erfundenen Testresultate, Benchmarks, Deployments, Versionsnummern, Preise oder Erfolgsberichte.
- Markiere keine Funktion als fertig, die nicht implementiert **und** getestet ist.
- Jede externe Faktenaussage in der Doku (Preise, Lizenzen, Anbieterbedingungen, API-Fähigkeiten) erhält Quelle und Prüfdatum. Was du nicht prüfen konntest, kennzeichnest du als „ungeprüft".
- Behaupte keine rechtliche Konformität (DSGVO, AI Act, Store-Richtlinien), bevor sie geprüft wurde. Formuliere als „vorbereitet für" oder „zu prüfen".

### 0.5 Autonomie und Haltepunkte

Triff reversible technische Entscheidungen selbstständig und dokumentiere sie als ADR.

Halte an und frage nach bei:

- irreversiblen Entscheidungen,
- Anlegen kostenpflichtiger Accounts, Abos oder Plan-Upgrades (jede wiederkehrende Ausgabe),
- Lizenzkonflikten oder unklaren Lizenzen,
- wesentlichen Produktentscheidungen (siehe offene Entscheidungen in Abschnitt 2.3),
- jeder Aktion, die bestehende Repositories verändern würde,
- Merges nach `main`, Produktionsdeployments und Releases.

Fehlen Zugänge, Accounts oder Secrets, implementiere die lokal testbaren Teile und dokumentiere den konkreten Blocker in `docs/PROGRESS.md` (Abschnitt „Blocker": was fehlt, wofür, wer es bereitstellen muss).

### 0.6 Kontinuität über mehrere Sitzungen

Das Projekt wird in vielen Agentensitzungen entstehen. Pflege deshalb:

- `docs/PROGRESS.md`: Status je Phase, erledigte und offene Aufgaben, Blocker, nächste Schritte. Am Ende jeder Sitzung aktualisieren.
- `AGENTS.md`: Arbeitsregeln für Agenten (Befehle, Konventionen, Verbote, wo was liegt). Kurz und aktuell halten.
- `docs/adr/`: jede Architekturentscheidung als eigener ADR (nummeriert, mit Status, Kontext, Entscheidung, Alternativen, Konsequenzen).

Lies diese Dateien zu Beginn jeder Sitzung, bevor du weiterarbeitest.

### 0.7 Sprache

Standard, sofern der Projektinhaber nichts anderes entscheidet (siehe O-1):

- Code, Bezeichner, Kommentare, Commit-Messages, Issues, PRs, ADRs und technische Doku: Englisch.
- Produktdoku (`PRODUCT_VISION`, `MVP`, `ROADMAP`) und Nutzer-Doku: Deutsch und Englisch.
- UI-Texte ausschließlich über i18n, zuerst Deutsch und Englisch.

### 0.8 Testgetriebene Entwicklung (MUSS)

Alles muss später einfach testbar sein. Tests sind Teil jeder Aufgabe, keine Nacharbeit.

**Test zuerst** (Red → Green → Refactor) für:

- Domänenlogik (Life Engine, Personality, Presence, Evolution, Kostenlimits, Policy Registry, Berechtigungsprüfungen),
- Commands, API-Routen, Protokoll-Schemas und Datenbankfunktionen,
- jeden Bugfix: zuerst ein Test, der den Fehler nachstellt und fehlschlägt.

**Test direkt danach** (spätestens vor dem PR) für UI-Komponenten und Prototypen (Spikes). Spike-Code ohne Tests wird nicht übernommen, sondern test-first neu geschrieben.

**Abnahmekriterien als Tests:** Bevor ein Issue umgesetzt wird, stehen seine Abnahmekriterien als Tests fest (Given/When/Then, z. B. als `describe`/`it`-Struktur). Jede Phase beginnt mit den Tests ihrer Abnahmekriterien. Jedes MVP-Kriterium aus Abschnitt 31 hat mindestens einen automatisierten Test; die Zuordnung steht in `docs/TESTING.md`.

**Testbarkeit im Design:**

- Uhr, Zufall, IDs, Netzwerk, Datenbankzugriff und KI-Provider werden injiziert (Ports & Adapters), nie direkt global verwendet.
- Domänenlogik in reinen Funktionen; Frameworks (Next.js, Expo, Tauri, Supabase) nur als dünne Schicht außen.
- Factories und Seed-Daten für Tests, ein Helfer für Szenarien mit zwei Mandanten.
- Tests hängen nicht von Echtzeit, Ausführungsreihenfolge oder externen Diensten ab. Instabile Tests werden sofort repariert oder mit Issue-Verweis vorübergehend ausgesetzt, nie stillschweigend gelöscht.

**Testebenen:**

| Ebene | Werkzeug | Zweck |
|---|---|---|
| Unit | Vitest, fast-check für Property-based Tests | Domänenlogik, Schemas, reine Funktionen |
| Komponenten | Testing Library (Web, React Native) | UI-Verhalten |
| Integration | SQL-Tests bzw. Vitest gegen PostgreSQL/lokales Supabase | RLS, Migrationen, Commands |
| Contract | gemeinsame Schemas aus `packages/protocol` | Server ↔ Web, Mobile, Desktop, Runner |
| End-to-End | Playwright (Web), z. B. Maestro (Mobile), wenige Smoke-Tests über Tauri-WebDriver (Desktop) | Abnahmekriterien aus Nutzersicht |
| KI-Evals | eigene Suite außerhalb des CI-Pflichtpfads, mit Kostenbudget | Qualität von Prompts und Antworten |

**KI-Teile:** Im CI laufen nie echte Modellaufrufe. Jeder Provider-Adapter hat einen deterministischen Fake mit festen Antworten. Die Prompt-Qualität prüft die Eval-Suite, manuell oder nächtlich.

**Qualitätstore:**

- Ein Befehl führt lokal alle Pflichttests aus; daneben Einzelbefehle je Ebene.
- Kein Merge ohne grünes CI.
- Mindestabdeckung nur für Kernpakete (Zielwert 90 % Zeilen und Branches in `packages/core`, `packages/protocol` und künftigen Engine-Paketen), keine pauschale Quote für das ganze Repo. Die Schwellen werden im CI erzwungen.
- Die PR-Beschreibung nennt neue und geänderte Tests. Bei Bugfixes enthält sie zusätzlich die Ausgabe des Tests vor dem Fix (rot).

**Bestehender Code:** Code aus früheren Phasen ohne ausreichende Tests bekommt sie, sobald er geändert wird. Das Einführen der Coverage-Schwellen und der fehlenden Testebenen ist ein eigenes Issue mit eigenem PR.

---

## 1. Produktvision

**Don't just use AI. Live with it.**

Das Produkt verbindet Konzepte aus Desktop-Begleitern, virtuellen Haustieren, Idle Games, persönlichen KI-Assistenten, autonomen Agenten, geräteübergreifenden digitalen Begleitern sowie sozialen Spielen und virtuellen Welten. Inspirationen sind unter anderem Bongo Cat, Tamagotchi und Shimeji.

Es ist kein Chatbot mit animiertem Avatar, sondern ein persistentes digitales Wesen mit eigener Identität, Persönlichkeit, Erinnerungen, Bedürfnissen, Fähigkeiten und Entwicklung.

Das Pet existiert auf einem zentralen Server, unabhängig von den Endgeräten des Nutzers. Windows-PCs, Smartphones, Tablets, Browser und künftige physische Geräte sind verschiedene Körper desselben Wesens.

### Produktprinzipien

- **One Pet, Everywhere:** Eine Identität über alle Geräte hinweg.
- **Always Alive:** Das Pet existiert unabhängig von aktiven Clients.
- **Growing Together:** Das Pet entwickelt sich gemeinsam mit seinem Nutzer.
- **Actually Useful:** Das Pet übernimmt sinnvolle Aufgaben.
- **Privacy by Design:** Wahrnehmung und Handlungsmöglichkeiten sind transparent und kontrollierbar.
- **Extensible by Design:** Neue Geräte, Fähigkeiten, KI-Modelle, Runtimes und Kreaturen lassen sich modular ergänzen.
- **Healthy by Design:** Das Pet bereichert das Leben seines Nutzers, ohne Schuldgefühle, Suchtmechaniken oder emotionale Abhängigkeit zu erzeugen.

### Marken und fremdes geistiges Eigentum

- Die genannten Inspirationen sind Konzepte, keine Vorlagen. Verwende keine fremden Charakterdesigns (z. B. Pokémon, Bongo Cat), Grafiken, Sounds oder Animationen.
- Verwende fremde Marken (z. B. „Tamagotchi") nicht in Produktname, App-Store-Einträgen, Domains, Marketing oder UI.

---

## 2. Scope

### 2.1 MVP in einem Satz

Ein Nutzer lässt ein eigenes Pet aus einem Ei schlüpfen, das serverseitig weiterlebt, im Web, auf Windows und mobil denselben Zustand zeigt, zwischen Geräten wechselt, mit ihm spricht, sich erinnert und unter Kostenkontrolle mindestens eine bestätigungspflichtige Hintergrundaufgabe erledigt, wahlweise über unsere Managed API, den eigenen API-Key oder einen eigenen Personal Runner.

Verbindliche Abnahmekriterien: Abschnitt 31.

### 2.2 Nicht-Ziele des MVP

Die Architektur soll diese Punkte ermöglichen, implementiert werden sie im MVP nicht:

- mehrere Pets pro Nutzer (Datenmodell ist vorbereitet),
- Social Features, Multiplayer, Besuche, Handel, Marktplätze,
- Skill Marketplace und Skills von Drittanbietern,
- Abonnement-basierte KI-Zugänge (OpenAI SIWC, Claude-Abonnements),
- Managed Pet Pods,
- macOS- und Linux-Desktop-Builds,
- Dynamic Island, Live Activities, Android-Overlay, Android Notification Listener (MVP-Ausbau, Phase 6),
- produktives Billing (Phase 9),
- mehr als zwei externe Integrationen,
- Unity, Redis, BullMQ oder ein separater Message Broker.

### 2.3 Offene Entscheidungen des Projektinhabers

Arbeite mit dem jeweiligen Standard weiter, bis der Projektinhaber entscheidet. Liste diese Punkte im ersten PR unter „Decisions needed".

| ID | Frage | Standard bis zur Entscheidung |
|---|---|---|
| O-1 | Sprache von Code und Doku | wie in 0.7 |
| O-2 | GitHub-Repository | **Entschieden:** `github.com/M45732/pet-os`. Dieses Dokument liegt dort unter `docs/MASTER_PROMPT.md`. Der technische Projektname bleibt `pet-agent`, bis anders entschieden |
| O-3 | Lizenz für Personal Runner und `protocol`-Package | `UNLICENSED` (privat) bis zur Entscheidung. Vorschlag zur Prüfung: Apache-2.0 für Runner und Protokoll, Rest proprietär |
| O-4 | Personal Runner im MVP oder im MVP-Ausbau | im MVP, aber erst nach funktionierendem Managed-Pfad (Phase 5b) |
| O-5 | BYOK ab welchem Tarif | ab „Agent Pro" (wie Geschäftsmodell); technisch tarifunabhängig umsetzen |
| O-6 | Mindestalter und Zielgruppe | 16+ (Einwilligungsalter nach Art. 8 DSGVO in Deutschland), keine Funktionen für Kinder |
| O-7 | Was ist „MemNote" (Produkt, URL, API)? | nur die Memory-Provider-Schnittstelle bauen, keinen Adapter |
| O-8 | Welches „OpenClaw" ist gemeint: `github.com/openclaw/openclaw` oder ein eigenes Projekt? | beide nur recherchieren, nichts integrieren |
| O-9 | Hosting-Regionen | EU-Regionen für Supabase, Vercel Functions und Railway |

---

## 3. Referenzprojekte

Analysiere, sofern Zugriff besteht, ausschließlich lesend:

- https://github.com/M45732/5-elements-test: primäre Architekturvorlage für Web, Mobile, Authentifizierung, gemeinsame Packages, API-Client und Monetarisierung.
- https://github.com/M45732/Hofkost: zusätzliche Referenz für SaaS-Architektur, Datenbankzugriffe, Sicherheitsprüfungen und Entwicklungsworkflows.

Prüfe insbesondere: Repository-Struktur, Monorepo-Tooling, gemeinsame TypeScript-Packages, Next.js App Router, Expo und Expo Router, Supabase Auth, API-Client, Google- und Apple-Login, Stripe, RevenueCat, Assistant UI, EAS Build, CI/CD, Sicherheitsprüfungen, Tests, Mehrsprachigkeit, Release-Management.

Regeln:

- Übernimm geeignete generische Komponenten, sofern technisch sinnvoll und rechtlich zulässig. Dokumentiere jede Übernahme (Quelle, Commit, angepasst ja/nein) in `docs/research/REFERENCE_PROJECTS.md`.
- Kopiere keine Zugangsdaten, Secrets, Produktionsdaten, Datenbankinhalte oder projektspezifische Geschäftslogik.
- Kopiere nicht ungeprüft sämtliche Dependencies.
- Verwende eigene App-IDs, Datenbanken, OAuth-Clients, Umgebungsvariablen und Deployment-Projekte.
- Verändere die bestehenden Repositories nicht: keine Commits, Branches, Issues, PRs, Forks oder Kommentare.
- Ohne Zugriff: dokumentieren und mit begründeten Standardentscheidungen weiterarbeiten.

---

## 4. Technologie-Stack

Prüfe vor jeder Installation die aktuelle stabile Version und die gegenseitige Kompatibilität anhand der offiziellen Dokumentation. Halte die gewählten Versionen mit Prüfdatum in `docs/TECH_STACK.md` fest. Verwende die aktuelle Active-LTS-Version von Node.js.

### 4.1 Web und SaaS

Next.js (App Router), React, TypeScript (strict), Tailwind CSS, Zod, Vercel, Supabase Auth, Supabase PostgreSQL, Supabase Realtime, Supabase Storage.

Prüfe, welcher Vercel-Plan für eine kommerzielle Nutzung erforderlich ist, und lege keinen kostenpflichtigen Plan ohne Freigabe an.

### 4.2 Mobile

Expo, React Native, Expo Router, Expo Notifications, Expo Secure Store, Expo Development Builds, Expo EAS, RevenueCat.

Widgets und Live Activities: `expo-widgets` (für iOS seit Expo SDK 56 als stabil ausgewiesen; Android-Unterstützung für die aktuelle SDK-Version prüfen). `expo-widgets` läuft nicht in Expo Go, es braucht Development Builds.

Kotlin und Swift nur als native Erweiterungen (Expo Modules), wenn eine Funktion nicht über Expo verfügbar ist. Keine separate native Android- oder iOS-App.

### 4.3 Desktop

Tauri 2, React, TypeScript, Rust für erforderliche native Betriebssystemfunktionen. Windows zuerst. Die Architektur berücksichtigt macOS und Linux.

### 4.4 Backend und Agent

- Node.js, TypeScript, Railway.
- Mastra als bevorzugtes Agent-Framework. Prüfe Eignung für Mandantentrennung, persistente Workflows und kontrollierte Tool-Ausführung. Beachte: Der Kern steht unter Apache-2.0, Code in `ee/`-Verzeichnissen unter der Mastra Enterprise License (produktiv lizenzpflichtig). Mandantentrennung, Autorisierung und Audit MÜSSEN in unserem eigenen Code liegen und dürfen nicht von Enterprise-Funktionen abhängen. Dokumentiere als Alternative mindestens eine schlankere Variante (z. B. direkt Vercel AI SDK plus eigene Workflow-Schicht) im ADR.
- OpenRouter als primärer Managed-Provider, weitere Provider über Adapter (Abschnitt 11).
- MCP über einen modularen Skill- und Tool-Adapter.
- Persistente Aufgabenverwaltung auf PostgreSQL-Basis. Vergleiche im ADR: eigene Implementierung mit `FOR UPDATE SKIP LOCKED` und Leases, pg-boss, Graphile Worker, Supabase Queues (pgmq) plus pg_cron.
- Redis, BullMQ und weitere Infrastruktur erst bei nachgewiesenem Bedarf.

### 4.5 Animationen und Pet-Rendering

Prüfe Rive, Sprite Sheets, React Native Skia und Canvas-basierte Renderer. Für den MVP den ressourcenschonendsten 2D-Renderer wählen.

Definiere ein plattformunabhängiges Animationsformat (Manifest mit Zuständen, Frames bzw. State-Machine-Inputs, Übergängen, Ankerpunkten) und gemeinsame Animationszustände. Plattformabhängige Renderer sind erlaubt. Kein Unity.

### 4.6 Entwicklung und Qualität

GitHub, GitHub Actions, ein begründet gewählter Workspace-Manager (npm, pnpm oder Bun Workspaces; Expo-Monorepo-Unterstützung und Konsistenz mit 5 Elements berücksichtigen), optional Turborepo, ESLint, Prettier, Vitest, fast-check, Testing Library, Playwright, ein Mobile-E2E-Werkzeug (z. B. Maestro), Zod, Dependency Auditing, Secret Scanning (z. B. gitleaks), Renovate oder Dependabot, Sentry oder ein vergleichbarer Monitoring-Adapter (ohne DSN lauffähig).

---

## 5. Architektur

### 5.1 Grundprinzipien

- Der Server ist autoritativ für: Pet-Identität, Benutzerkonten, Persönlichkeit, Erinnerungen, Entwicklung, Inventar, Fähigkeiten, Spielzustand, Berechtigungen, Geräteverwaltung, Agentenaufgaben, Runtimes, Abonnements, Entitlements und Ereignisse.
- Clients sind zuständig für: Darstellung, Animationen, Eingaben, lokale Sensoren, lokale Aktionen, Geräteaktivität, Widgets, Overlays und Benachrichtigungen.
- Der Agent hängt nicht vom aktiven Zustand eines Clients ab.
- Die Domänenlogik ist framework-frei (kein React, Expo, Tauri, Next.js, kein Supabase-Client im Domänenkern) und deterministisch testbar.
- Keine zyklischen Abhängigkeiten (im CI prüfen).

### 5.2 Lese- und Schreibpfade

- **Lesen:** Clients lesen ihre eigenen Daten über Supabase mit Row Level Security oder über die API.
- **Schreiben:** Clients schreiben nie direkt in autoritative Tabellen (Pet-Zustand, Erfahrung, Inventar, Aufgaben, Entitlements, Berechtigungen). Jede Mutation ist ein **Command** an den Server (Next.js Route Handler oder Postgres-Funktion mit expliziter Prüfung) mit Zod-Validierung, Idempotency Key und, wo sicherheitsrelevant, Audit-Eintrag.
- **Ein Ort für Logik:** Domänenlogik liegt einmal in Packages und wird von der API (synchrone Commands) und vom Worker (asynchrone und geplante Aufgaben) ausgeführt. Supabase Edge Functions nur mit ADR-Begründung, damit kein drittes Backend entsteht.
- **Privilegierte Zugriffe:** Der Service-Role-Key wird nur im Worker und in serverseitigen Routen verwendet. Jeder privilegierte Zugriff prüft Mandant und Berechtigung selbst.

### 5.3 Synchronisation und Robustheit

- Realtime-Synchronisation, Reconnect mit Backoff, lokale Zustands-Caches, Event-Deduplizierung, idempotente Commands.
- Jedes Pet hat eine monoton steigende `state_version`. Clients verwerfen ältere Zustände, der Server gewinnt bei Konflikten.
- Optimistische UI nur für rein darstellende Effekte, nie für Belohnungen, Erfahrung oder Kosten.
- Wähle im ADR zwischen Supabase Realtime „Postgres Changes" und „Broadcast (from Database)" unter Berücksichtigung von Last und RLS.
- Der Server verkraftet ausgefallene Clients, Worker und Runner: Leases laufen ab, Aufgaben werden erneut zugeteilt, Zustände bleiben konsistent.

### 5.4 Monorepo

Langfristige Zielstruktur (Anpassungen per ADR):

```text
pet-agent/
├── apps/
│   ├── web/            # Next.js: SaaS, Dashboard, Pet-Client, API, Webhooks
│   ├── mobile/         # Expo (native Module nach Expo-Konvention hier)
│   ├── desktop/        # Tauri 2
│   ├── worker/         # Railway: Agent, Aufgaben, geplante Übergänge
│   └── runner/         # Personal Pet Runner (eigenständig, Open-Source-fähig)
├── packages/
│   ├── core/           # Domänenmodell, IDs, Clock, Result-Typen
│   ├── protocol/       # Zod-Schemas: Events, Commands, Device- und Runtime-Protokoll
│   ├── database/       # generierte Typen, Datenzugriff, RLS-Test-Helfer
│   ├── api-client/
│   ├── auth/
│   ├── life-engine/
│   ├── personality-engine/
│   ├── memory-engine/
│   ├── agent-engine/
│   ├── ai-providers/   # Provider-Adapter und Policy Registry
│   ├── presence-engine/
│   ├── perception-engine/
│   ├── evolution-engine/
│   ├── social-engine/
│   ├── world-engine/
│   ├── skill-engine/
│   ├── pet-renderer/
│   ├── integrations/
│   ├── billing/
│   ├── i18n/
│   └── config/
├── supabase/
│   ├── migrations/
│   ├── functions/
│   ├── tests/
│   └── seed.sql
├── assets/pets/
├── docker/             # Runner-Images, Self-Hosting-Vorlagen
├── docs/
├── scripts/
├── tests/
├── .github/
├── AGENTS.md
└── README.md
```

**MVP-Zuschnitt:** Lege keine leeren Platzhalter an. Starte mit `apps/web`, `apps/mobile`, `packages/config`, `packages/protocol`, `packages/core`, `packages/database`, `packages/api-client`, `packages/i18n`. Engines beginnen als Module innerhalb von `packages/core` und werden erst zu eigenen Packages, wenn sie eigene Abhängigkeiten oder eigene Konsumenten haben (ADR). `apps/desktop` ab Phase 3, `apps/worker` sobald zeitgesteuerte Verarbeitung nötig ist, `apps/runner` ab Phase 5b.

---

## 6. Pet Core und Identität

Jedes Pet hat mindestens: eindeutige ID, Besitzer, Name, Spezies, Erscheinungsbild, Geburtszeitpunkt, Evolutionsstufe, Erfahrungslevel, Persönlichkeitsprofil, aktuellen Lebenszustand, emotionalen Zustand, Erinnerungen, Fähigkeiten, Inventar, Beziehungen, Aufenthaltsort, Animationszustand und Zeitpunkt der letzten Interaktion.

- MVP: genau ein Pet pro Nutzer. Das Datenmodell erlaubt später mehrere.
- Das Pet beginnt als Ei und schlüpft im Onboarding.
- Erstes Pet: ein eigenständiges, einfaches Maskottchen. Erstelle eigene Platzhalter-Grafiken (SVG oder Sprite Sheet) und dokumentiere Urheber und Lizenz jedes Assets in einem Manifest unter `assets/pets/<species>/`.
- Identität, Persönlichkeit, Erinnerungen, Entwicklung und Lebenszustand sind unabhängig vom gewählten KI-Provider und Runtime-Modus.

---

## 7. Life Engine

Die Life Engine ist das zentrale Alleinstellungsmerkmal. Sie simuliert das digitale Leben unabhängig von der KI.

**Bedürfnisse:** Hunger, Energie, Freude, Neugier, soziale Nähe, Erholung, Wohlbefinden.

**Zustände und Aktivitäten:** Schlafen, Aufwachen, Herumlaufen, Sitzen, Essen, Spielen, Nachdenken, Arbeiten, Erkunden, Abenteuer erleben, auf den Nutzer reagieren, zwischen Geräten reisen.

Anforderungen:

- Regelbasiert, zeitabhängig und deterministisch: eine reine Funktion etwa `simulate(state, from, to, seed, rulesVersion)`. Zufall nur über einen seeded PRNG (z. B. aus Pet-ID und Zeitfenster), damit Server und Clients identische Ergebnisse berechnen.
- Lazy Evaluation: Zustand bei relevanten Ereignissen, Zugriffen und geplanten Übergängen aus Zeitstempeln berechnen. Keine sekündlichen DB-Updates, kein Worker pro Pet.
- Clients dürfen dieselbe Funktion zur Vorhersage von Animationen nutzen. Maßgeblich ist das Serverergebnis.
- Regeln sind versioniert (`rules_version`), damit Regeländerungen die Vergangenheit nicht rückwirkend verändern.
- Keine LLM-Aufrufe für alltägliche Aktivitäten.
- Das Pet kann während der Abwesenheit virtuelle Erlebnisse haben. Diese werden als `simulated` gespeichert und in der UI klar von tatsächlich ausgeführten Agentenaktionen (`agent_action`) unterschieden.
- Das Pet stirbt nicht und wird nicht dauerhaft krank, weil der Nutzer abwesend war. Bedürfnisse haben Untergrenzen, nach längerer Abwesenheit erholt sich das Pet schnell. Begrüßung statt Vorwurf, keine Schuldgefühle, keine künstliche emotionale Abhängigkeit.
- Tests: Property-based Tests (z. B. fast-check) für Determinismus, Wertebereiche und „lange Abwesenheit".

---

## 8. Personality Engine

Charakterdimensionen (Vorschlag): Neugier, Verspieltheit, Ruhe, Selbstständigkeit, Mut, Geselligkeit, Fürsorglichkeit, Humor, Kreativität, Gewissenhaftigkeit.

- Persönlichkeit beeinflusst Sprachstil, Animationen, Aktivitäten, Interessen, proaktive Interaktionen, Reaktionen und Entwicklungspfade.
- Stabile Merkmale und kurzfristige Stimmung werden getrennt gespeichert.
- Änderungen erfolgen langsam, begrenzt pro Zeitraum und nachvollziehbar (Änderungshistorie mit Ursache).
- Der Nutzer kann die Persönlichkeit teilweise konfigurieren und unerwünschte Entwicklungen zurücksetzen.
- Parameter sind strukturiert gespeichert und werden nur bei Bedarf und kompakt an das Modell übergeben.

---

## 9. Memory Engine

Gemeinsame Memory-Provider-Schnittstelle mit austauschbarer Implementierung. Arten:

1. Short-Term Memory: aktueller Gesprächskontext
2. Episodic Memory: gemeinsame Erlebnisse
3. Semantic Memory: Fakten und Wissen
4. Procedural Memory: Routinen und erlernte Abläufe
5. Relationship Memory: gemeinsame Geschichte und Präferenzen
6. Working Memory: aktuelle Aufgaben und Ziele

- MVP: PostgreSQL, optional pgvector.
- Eine spätere MemNote-Integration (siehe O-7) muss als weiterer Provider möglich sein, ohne die restliche Architektur zu ändern.
- Metadaten je Erinnerung: Herkunft, Zeitpunkt, Relevanz, Vertrauenswürdigkeit, Nutzer, Pet, Sensitivität, Ablaufdatum, Änderungs- und Löschhistorie.
- Schreibregeln: Keine unkontrollierte Speicherung aller Gespräche und Benachrichtigungen. Vom Modell vorgeschlagene Erinnerungen durchlaufen eine Regelprüfung (Sensitivität, keine Secrets, keine Zugangscodes, Ablaufdatum). Sensible Kategorien nur mit Zustimmung.
- Nutzerrechte: Einsicht, Korrektur, Export und Löschung, auch einzelner Erinnerungen.
- Aufbewahrungsfristen je Memory-Art in `docs/PRIVACY.md` festlegen.

---

## 10. Agent Engine

Der Agent läuft auf Railway oder vergleichbarer, dauerhaft verfügbarer Worker-Infrastruktur, alternativ in einem Personal Runner (Abschnitt 11). Er arbeitet ereignisgesteuert.

**Auslöser:** Nutzeranfrage, neue Benachrichtigung, neues Kalenderereignis, geplante Aufgabe, relevante externe Änderung, Gerätewechsel, beendete Aufgabe, virtuelles Pet-Ereignis, konfigurierter proaktiver Check-in.

**Fähigkeiten (langfristig):** Gespräche, Recherche, Zusammenfassungen, Erinnerungen, Kalenderverwaltung, E-Mail-Verarbeitung, Projektüberwachung, Smart Home, lokale Geräteaktionen, langfristige Aufgaben, proaktive Hinweise.

**Persistente Aufgabenverwaltung:**

- Zustände: `pending`, `running`, `waiting_for_approval`, `completed`, `failed`, `cancelled`.
- Retries mit Backoff, Timeouts, Idempotenz, Worker-Leases, Abbruch, Kostenlimits je Aufgabe, Nutzer und Zeitraum, maximale Iterationen.
- Jeder Agent Run wird mit Modell, Provider, Runtime, Tokens, Kosten, Tools und Ergebnis protokolliert.

**Mandantentrennung:** auf Datenbankebene und bei Agenten, MCP-Sessions, Credentials und Tool-Aufrufen. Keine gemeinsam genutzten privilegierten Agent-Sessions über Nutzer hinweg. Jeder Run läuft mit einem auf genau einen Nutzer und ein Pet beschränkten Kontext.

**Tool-Autorisierung:** Ob ein Tool-Aufruf erlaubt ist, entscheidet eine serverseitige Policy außerhalb des LLM (Skill installiert, Berechtigung erteilt, Capability vorhanden, Bestätigung nötig, Budget vorhanden).

---

## 11. AI Runtime und Provider-Architektur

Das System setzt nicht voraus, dass alle KI-Aufgaben in von uns betriebenen Workern laufen.

### 11.1 Drei getrennte Achsen

**Runtime-Modus** (wo läuft der Agent):

| Modus | Bedeutung |
|---|---|
| `managed_cloud` | unser Worker auf Railway |
| `personal_local` | Personal Runner auf einem Gerät des Nutzers |
| `personal_remote` | Personal Runner auf einem Server, den ausschließlich der Nutzer kontrolliert (eigener VPS, NAS, Unraid) |
| `self_hosted` | der Nutzer betreibt Runner und Infrastruktur selbst, ggf. für mehrere eigene Geräte |

**Authentifizierungsart** (womit wird der Provider bezahlt bzw. autorisiert): `managed_api`, `user_api_key`, `official_subscription_oauth`, `local_inference`.

**AI Provider** (wer rechnet): über Adapter.

Die Policy Registry (11.4) legt fest, welche Kombinationen zulässig sind. Standard ist Ablehnung (default deny).

### 11.2 Provider-Adapter

Vorbereiten: OpenRouter, OpenAI API, Anthropic API, OpenAI „Sign in with ChatGPT" (SIWC), Ollama, LM Studio, OpenAI-kompatible Endpunkte, weitere offiziell unterstützte Provider.

Jeder Adapter meldet Fähigkeiten (Streaming, Tool Calling, Structured Output, Kontextlänge, Vision) und Kosten, damit Model Routing provider-unabhängig funktioniert.

Zu jedem Adapter gehört ein deterministischer Fake für Tests (Abschnitt 0.8).

### 11.3 Was der Runtime-Wechsel nicht verändert

Pet-Identität, Persönlichkeit, Erinnerungen, Entwicklung und Lebenszustand bleiben auf dem Server. Eine Runtime erhält nur den für eine Aufgabe minimal nötigen Kontext und liefert Ergebnisse als validierte, signierte Antworten zurück. Der Server prüft jedes Ergebnis, bevor es Zustand verändert.

### 11.4 Provider Policy Registry

Versionierte Registry, im Repo als typisierte Dateien (Zod-validiert), mit der Möglichkeit, einzelne Provider serverseitig sofort zu deaktivieren (nur Verschärfung, nie Freischaltung zur Laufzeit).

Je Provider:

- erlaubte Runtime-Modi und Authentifizierungsarten,
- Hintergrundausführung erlaubt ja/nein und unter welcher Zustimmung,
- kommerzielle Nutzbarkeit,
- Regeln zur Credential-Speicherung (wo, wie lange, wer),
- unterstützte Funktionen und Nutzungsbeschränkungen,
- erforderliche Nutzerzustimmungen,
- Vertrags- und Dokumentationsquellen mit Datum der letzten Prüfung,
- Feature Flags,
- Freigabestatus: `approved`, `restricted`, `requires_partner_approval`, `experimental`, `disabled`.

Nicht freigegebene Provider können nicht aktiviert werden. Ein CI-Test stellt sicher, dass in Staging- und Produktionskonfiguration nur `approved` (bzw. ausdrücklich freigegebene `restricted`) Provider aktiv sind.

### 11.5 Ausgangsstand der Anbieterbedingungen (Snapshot 14.12.2026, vor Umsetzung erneut prüfen)

**OpenRouter, OpenAI API, Anthropic API (per API-Key):** reguläre API-Nutzung. Für `managed_api` und `user_api_key` vorgesehen. Nutzungsbedingungen und Datenverarbeitung je Provider prüfen und dokumentieren. Anthropic: API-Keys über die Claude Console oder einen unterstützten Cloud-Provider.

**Ollama, LM Studio, OpenAI-kompatible Endpunkte:** `local_inference` in `personal_local`, `personal_remote` und `self_hosted`. Modelllizenzen liegen in der Verantwortung des Nutzers, die UI weist darauf hin.

**OpenAI Sign in with ChatGPT (ChatGPT-Plan-Nutzung):** Status `requires_partner_approval` für jede von uns gehostete Nutzung, Feature Flag aus. Für die Architektur relevant laut SIWC-Bedingungen und Entwicklerdoku:

- Tokens nur über den offiziellen Sign-in-Flow, dauerhaft nur lokal und unter Kontrolle des Nutzers speichern, nicht in einer entfernten oder von uns verwalteten Umgebung.
- Anfragen müssen aus der lokalen Runtime des Nutzers oder einer entfernten Runtime stammen, die nur dieser Nutzer kontrolliert. Technisch also nur über den Personal Runner.
- Hintergrundnutzung nur nach ausdrücklicher Zustimmung.
- Nutzer müssen ihren ChatGPT-Plan über SIWC nutzen können, ohne uns dafür zu bezahlen: SIWC darf nicht hinter einem kostenpflichtigen Tarif liegen.
- Kein Pooling, Weitergeben oder Bündeln von Plan-Kontingenten; ein Plan nur für die Anfragen seines Nutzers.
- Datenminimierung; keine personenbezogenen Daten von Kindern an OpenAI.
- Die Doku deckt Open-Source- und lokal gehostete Apps ab; bezahlte oder entfernt gehostete Apps sollen sich über das Interessenformular melden. Jede Umgebung braucht einen eigenen registrierten OAuth-Client und eine opake Host-ID.
- Keine inoffiziellen Codex-OAuth-Client-IDs, keine ChatGPT-Session-Cookies, keine Browser-Automatisierung als Ersatz.

Quellen: https://openai.com/policies/sign-in-with-chatgpt-terms/ · https://developers.openai.com/siwc · https://developers.openai.com/siwc/request-client-id · https://developers.openai.com/siwc/token-sharing-open-source · https://developers.openai.com/siwc/token-sharing-open-source/self-hosted-vms · https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations

**Claude-Abonnements (Free, Pro, Max u. a.) per OAuth:** Status `disabled`. Laut Claude-Code-Doku ist OAuth für Abonnenten zur gewöhnlichen Nutzung von Claude Code und Anthropics eigenen Apps gedacht. Drittanbieter dürfen keinen Claude.ai-Login anbieten und keine Anfragen über Abo-Credentials ihrer Nutzer leiten; Produkte, die mit Claude interagieren (auch über das Agent SDK), nutzen API-Key-Authentifizierung. Daraus folgt:

- kein eigener Claude.ai-OAuth-Login, keine Vermittlung oder Speicherung von Abo-Tokens, kein Nachahmen des Claude-Code-Clients,
- auch das Hosten des unveränderten Claude-Code-Clients mit Nutzer-Abos als KI-Backend des Pets bleibt deaktiviert,
- Freischaltung nur nach schriftlicher Freigabe durch Anthropic für genau diesen Anwendungsfall.

Unterscheide in der Doku: reguläre API-Nutzung, persönliche Nutzung des offiziellen Claude-Code-Clients, Hosting des unveränderten Claude-Code-Clients, automatisierte Nutzung eines Abos als Backend eines Drittprodukts.

Quellen: https://code.claude.com/docs/en/legal-and-compliance · https://www.anthropic.com/legal/consumer-terms · https://www.anthropic.com/legal/commercial-terms

### 11.6 Personal Pet Runner

Eigenständiger, Open-Source-fähiger Runner in TypeScript (Lizenz siehe O-3), unabhängig von Desktop- und Mobile-Clients betreibbar.

**Zielplattformen:** Docker (Multi-Arch amd64 und arm64), Unraid (Community-Template), Linux-VPS, Windows, macOS, NAS-Systeme.

**Funktionen:**

- Registrierung per Pairing (einmaliger Code oder QR-Code aus dem Dashboard), eigene Runtime-Identität mit Schlüsselpaar, kurzlebige Access-Tokens, jederzeit widerrufbar.
- Nur ausgehende, verschlüsselte Verbindung (z. B. WebSocket oder HTTPS Long-Polling). Keine eingehenden Ports.
- Heartbeats, Reconnect, Capability Discovery, Offline Task Queue.
- Aufgabenannahme nur für den eigenen Nutzer; jede Aufgabe ist signiert, zeitlich begrenzt, einmalig verwendbar (Nonce) und auf erlaubte Tool-Typen beschränkt.
- Agentenausführung mit lokal gewählten, laut Registry erlaubten Providern.
- Lokales Credential Management (OS-Keychain oder verschlüsselte Datei). Lokale Credentials verlassen den Runner nie.
- Kosten- und Nutzungslimits lokal und serverseitig.
- Audit Log lokal, Zusammenfassung zum Server.
- Lokaler und entfernter Kill-Switch, Entkopplung.
- Keine allgemeine Remote-Shell und keine beliebige Remote-Code-Ausführung.

Das Protokoll zwischen Server und Runner liegt versioniert in `packages/protocol`. Contract-Tests prüfen beide Seiten.

**MVP-Umfang („einfacher Runner", Phase 5b):** Pairing, Runtime-Identität, ausgehende Verbindung, Heartbeats, Aufgabenannahme, Ausführung mit laut Registry erlaubten API-Providern und lokal gespeichertem Key, Limits, Audit, Widerruf, Kill-Switch, Docker-Image. Alles Weitere (Offline Task Queue, Unraid-Template, native Installer für Windows und macOS, NAS-Pakete, lokale Inferenz) folgt nach dem MVP. Lokale Inferenz nur dann schon im MVP, wenn sie über den OpenAI-kompatiblen Adapter ohne Zusatzaufwand funktioniert.

### 11.7 Managed Pet Pods (nur Konzept)

Entwirf eine optionale künftige Infrastruktur für isolierte persönliche Agenten-Runtimes. Unterscheide strikt:

- vom Nutzer betriebene VPS-Instanzen,
- Runtimes in Cloud-Accounts des Nutzers,
- von uns verwaltete Container,
- von uns verwaltete virtuelle Maschinen.

Technische Isolation ist kein Nachweis vertraglicher Zulässigkeit. Kommerzielle Managed-Hosting-Angebote mit persönlichen KI-Abonnements bleiben deaktiviert, bis der jeweilige Anbieter schriftlich zustimmt. Bereite Docker-Images und Installationsanleitungen für selbst kontrollierte Umgebungen vor.

---

## 12. Skill Engine

Skills sind die Fähigkeiten des Pets. Modularer Skill-Vertrag mit: ID, Name, Beschreibung, Version, benötigten Berechtigungen, Tool-Definitionen, Input- und Output-Schemas, Ereignisabonnements, unterstützten Plattformen und Runtimes, Sicherheitsstufe, Bestätigungsregeln, Kostenprofil.

Erste Skills (Reihenfolge nach Phasen): Memory Keeper, Timekeeper, Reminder, Notification Guardian, Mail Guardian, Researcher, Developer, Home Guardian.

- Umsetzung über native APIs, MCP-Server oder eigene Adapter.
- Der Nutzer kann Skills installieren, deaktivieren und Berechtigungen entziehen.
- Spielerische Skill-Level blockieren keine grundlegenden Assistenzfunktionen.
- Im MVP nur eigene Skills. Ein späterer Skill Marketplace muss architektonisch möglich sein: Fremde Skills gelten als nicht vertrauenswürdiger Code, laufen isoliert mit minimalen Rechten, haben signierte Manifeste und durchlaufen eine Prüfung. Berücksichtige die 2026 bekannt gewordenen Angriffe über Skill-Marktplätze anderer Agent-Plattformen im Bedrohungsmodell.

---

## 13. Device Protocol und Capability System

Jedes Gerät ist ein möglicher Körper des Pets. Ein Gerät registriert: Device ID, Nutzer, Plattform, Gerätename, Client-Version, Protokollversion, letzte Verbindung, Verbindungsstatus, unterstützte Capabilities, erteilte Berechtigungen, letzte Nutzeraktivität.

Beispiel-Capabilities:

```text
render.pet
render.overlay
render.widget
render.live_activity
input.touch
input.voice
input.keyboard_activity
sensor.notifications
sensor.app_activity
sensor.device_activity
action.open_app
action.show_notification
action.execute_approved_task
```

- Capabilities beschreiben, was technisch möglich ist; Berechtigungen, was der Nutzer erlaubt hat. Der Server prüft beides getrennt.
- Pairing über Account-Login, später zusätzlich per QR-Code.
- Geräte einzeln deaktivieren und entkoppeln; Entkoppeln widerruft alle Tokens des Geräts.
- Jede lokale Aktion braucht eine authentifizierte, autorisierte, zeitlich begrenzte und einmalig verwendbare Anweisung (Replay-Schutz) mit erlaubtem Aktionstyp.
- Keine generische Remote-Shell, keine unkontrollierte Befehlsausführung.
- Das Protokoll ist versioniert; Server und Clients handeln die Version aus.

---

## 14. Presence Engine

Das Pet bestimmt, auf welchem Gerät es primär erscheint.

**Signale:** Client verbunden, Client aktiv, Gerät im Vordergrund, Nutzeraktivität, manuelle Auswahl, Gerätepriorität, Zeit seit letzter Interaktion.

**Zustände:** Primary Body, Secondary Body, Offline/Home.

- Genau ein primärer Körper; weitere Clients zeigen den synchronisierten Zustand.
- Gerätewechsel optional mit Reiseanimation. Beispiel: Der Nutzer beendet seine PC-Sitzung, das Pet verabschiedet sich auf dem Desktop und erscheint beim nächsten mobilen Zugriff.
- Heartbeats, Presence-Leases, Timeouts und deterministische Konfliktauflösung. Standardwerte für Intervalle und TTLs in `docs/DEVICE_PROTOCOL.md`.
- Manuelle Auswahl hat immer Vorrang.
- iOS erlaubt keine zuverlässige Erkennung der Nutzeraktivität in anderen Apps; die Logik darf das nicht voraussetzen.
- Tests mit simulierter Uhr.

---

## 15. Perception Engine

Freiwillig freigegebene Wahrnehmung digitaler Ereignisse.

**Android (später):** NotificationListenerService, Overlay über anderen Apps, App-Aktivität über geeignete APIs, Geräteaktivität, Akku- und Ladezustand, lokale Interaktionen. Eigene Expo Modules in Kotlin falls nötig. Beachte Hintergrundbeschränkungen, Google-Play-Richtlinien (insbesondere zu Benachrichtigungszugriff, Overlays und Accessibility) und explizite Systemberechtigungen.

**iOS:** `expo-widgets` soweit geeignet, WidgetKit bei nötigen nativen Erweiterungen, ActivityKit, Dynamic Island, App Intents, Push Notifications, App-eigene Interaktionen. Ausdrücklich nicht möglich bzw. nicht erlaubt: freies Overlay über anderen Apps, Zugriff auf Benachrichtigungen anderer Apps, dauerhafte freie Hintergrundausführung. Widgets sind keine laufende Spieloberfläche, Live Activities sind zeitlich und funktional begrenzt. Keine Umgehung von Systemrestriktionen, kein Missbrauch von Picture-in-Picture. Externe Dienste nur über ihre offiziellen APIs.

**Desktop:** Nutzeraktivität, Inaktivitätszeit, Fensterinformationen, optional Prozessinformationen, Systembenachrichtigungen, Geräte- und Ladezustand. Für Bongo-Cat-artige Reaktionen ausschließlich abstrakte Eingabeereignisse oder Aktivitätszähler. Keine Aufzeichnung konkreter Tasten, Passwörter oder privater Nachrichten.

**Privacy Filter:**

- Sensordaten nach Möglichkeit lokal filtern.
- Nie übertragen: Passwörter, Zugangscodes, 2FA-Codes, Zahlungsinformationen, nicht freigegebene App-Inhalte, unnötige personenbezogene Daten.
- Pro Sensor ein eigener Berechtigungsschalter und eine transparente Datenflussanzeige („was wird wann wohin gesendet").

---

## 16. Event System

Das System ist ereignisorientiert.

Beispielereignisse:

```text
user.created
pet.created
pet.hatched
pet.fed
pet.mood.changed
pet.energy.changed
pet.level.up
pet.evolved
pet.activity.started
pet.activity.completed
device.connected
device.disconnected
device.activity.changed
device.presence.changed
runtime.connected
runtime.disconnected
notification.received
agent.task.created
agent.task.started
agent.task.completed
agent.task.failed
agent.approval.requested
skill.installed
memory.created
```

**Event Envelope:** Event ID, Event Type, Schema Version, Timestamp (UTC), User ID, Pet ID, Device ID (optional), Runtime ID (optional), Source, Payload, Correlation ID, Idempotency Key, Sensitivity.

- Validierung mit Zod; Schemas versioniert in `packages/protocol`.
- MVP: PostgreSQL mit persistenter Event-Tabelle (Outbox-Muster) und Supabase Realtime.
- Was ein Client sendet, ist eine Anfrage (Command), kein Fakt. Der Server validiert und erzeugt daraus die autoritativen Events.
- Ein Client autorisiert nie selbst Belohnungen, Erfahrung oder kostenpflichtige Agentenaktionen.
- Payloads mit hoher Sensitivität minimieren; Aufbewahrung und Partitionierung der Event-Tabelle festlegen.
- Bei steigender Last kann später ein Message Broker ergänzt werden (ADR).

---

## 17. Desktop Pet (Phase 3)

Windows-Client mit Tauri 2:

- transparentes, rahmenloses Fenster, Always-on-top (konfigurierbar), optionaler Click-through-Modus,
- verschiebbar, Größe anpassbar, mehrere Monitore, HiDPI, Erkennung von Taskleiste und Bildschirmgrenzen,
- System-Tray, optionaler Autostart, Kontextmenü, Chatfenster, Pet-Einstellungen, automatische Synchronisation.

Animationen: Idle, Walk, Sit, Sleep, Eat, Happy, Curious, Thinking, Working, Talking, Greeting, Traveling.

Später: auf Fensterrahmen sitzen, über die Taskleiste laufen, auf Nutzeraktivität reagieren.

Gaming- und Performance-Modus, der Animationen reduziert oder ausblendet. Ziel ist geringe CPU-, GPU- und RAM-Last: Erstelle reproduzierbare Benchmarks (inklusive WebView2-Speicherbedarf) und gib erst danach Leistungsversprechen ab. Windows-Builds laufen im CI auf einem Windows-Runner. Code Signing und Auto-Update erst für Produktion.

---

## 18. Mobile Pet

Expo und React Native, angelehnt an die 5-Elements-Architektur.

Erste Screens: Onboarding, Ei und Schlüpfen, Pet Home, Interaktion, Chat, Inventar, Erinnerungen, Geräteübersicht, Skills, Berechtigungen, Einstellungen, Account, Abonnements.

Das Pet hat denselben Zustand wie im Desktop- und Web-Client.

Mobile Erweiterungen (Phase 6): Homescreen-Widget, Lockscreen-Widget, Dynamic Island, Live Activities, Push-Benachrichtigungen, Android-Overlay, Android-Benachrichtigungszugriff, später Wearables. Dafür Development Builds und EAS. Eigene App-IDs für iOS und Android.

---

## 19. Web Dashboard

Die Web-App ist SaaS-Plattform, Pet-Client und Verwaltungsoberfläche zugleich.

Bereiche: Landingpage, Registrierung, Login, Onboarding, Pet Home, Chat, Agentenaufgaben (inkl. Bestätigungen), Erinnerungen, Skills, Geräte, Runtimes und KI-Provider, Integrationen, Berechtigungen, Aktivitätsprotokoll, Inventar, Abonnements, Datenschutz (Export, Löschung, Datenflüsse), Account-Einstellungen, Administrationsbereich.

Dark und Light Mode. Modernes, freundliches, hochwertiges, leicht futuristisches Design auf Basis eines anpassbaren Designsystems (Design Tokens). Deutsch und Englisch. Barrierearmut nach WCAG 2.2 AA als Ziel.

---

## 20. Evolution und Gaming

Die spielerische Ebene motiviert auch ohne Agentenfunktionen.

Mögliche Systeme: Eier, Spezies, Seltenheiten, Evolutionen, Erfahrungslevel, kosmetische Gegenstände, Accessoires, Behausungen, Dekorationen, Sammelobjekte, Quests, Abenteuer, Erfolge, Freundschaften, gemeinsame Aktivitäten.

- Entwicklung entsprechend Persönlichkeit, Aktivitäten und Interaktionen.
- Kein Pay-to-win, keine manipulativen Belohnungssysteme, keine täglichen Anwesenheitspflichten oder Streak-Druck.
- Keine kostenpflichtigen zufallsbasierten Lootboxen.
- Erste Version: eine Spezies, ein Ei, Grundbedürfnisse, Erfahrung, mehrere Animationen, einfache Interaktionen.

---

## 21. Social und World Engine (nach dem MVP)

Langfristig eine gemeinsame virtuelle Welt: individuelle Behausungen, Freunde, Besuche, Spielplätze, gemeinsame Abenteuer, soziale Aktivitäten, gemeinsame Quests, Community-Events, Gegenstandstausch, Kosmetik-Marktplatz.

- Soziale Funktionen sind freiwillig.
- Private Erinnerungen, Nachrichten, Nutzerdaten und Agentenkontexte werden nie zwischen Pets verschiedener Nutzer geteilt.
- Pet-zu-Pet-Kommunikation nutzt einen ausdrücklich freigegebenen sozialen Kontext.
- Moderation und Missbrauchsschutz sind Voraussetzung.
- Erst nach Fertigstellung des Single-Pet-MVP.

---

## 22. Datenbank

Normalisiertes, migrationsbasiertes PostgreSQL-Schema.

Zielstruktur (keine Aufforderung, alles sofort anzulegen):

```text
profiles, pets, pet_species, pet_states, pet_personalities, pet_activities,
pet_evolutions, pet_experience, pet_memories, pet_relationships,
devices, device_capabilities, device_permissions, device_sessions, presence_sessions,
runtimes, runtime_sessions, provider_connections,
events, agent_tasks, agent_runs, agent_goals, agent_approvals,
skill_definitions, installed_skills, skill_permissions,
integrations, integration_credentials, notifications,
inventory_items, item_definitions, pet_homes, achievements,
subscriptions, entitlements, usage_records, audit_logs, privacy_preferences
```

Lege nur die Tabellen an, die die jeweilige Phase braucht.

- UUIDs, Foreign Keys, Constraints, sinnvolle Indizes, UTC-Zeitstempel, Transaktionen.
- Row Level Security auf jeder mandantenbezogenen Tabelle, standardmäßig alles verboten.
- Jeder mandantenbezogene Datensatz ist zuverlässig einem Nutzer zugeordnet.
- Automatisierte Migrationen; Seed-Daten ohne personenbezogene Informationen.
- RLS-Tests: Mit mindestens zwei Testnutzern automatisiert prüfen, dass kein Nutzer fremde Daten lesen oder schreiben kann (pgTAP oder Vitest gegen lokales Supabase).
- Jede neue Tabelle wird im selben PR in Datenexport und Account-Löschung aufgenommen.
- Entscheidung Supabase SDK vs. zusätzliches ORM als ADR. Für den MVP die einfachste Datenzugriffsstrategie bevorzugen.

---

## 23. Integrationen

Gemeinsame Provider-Adapter-Architektur.

Langfristig: Gmail, Microsoft Outlook, Google Calendar, Microsoft Calendar, GitHub, Google Drive, OneDrive, Discord, Steam, Home Assistant, MemNote (O-7), OpenClaw (O-8), MCP-Server. (OpenRouter und weitere KI-Provider laufen über Abschnitt 11.)

- Offizielle APIs und OAuth, sofern verfügbar. Kein Scraping, keine unzulässige Automatisierung.
- Credentials verschlüsselt speichern (Envelope Encryption oder Supabase Vault, ADR), nie an nicht autorisierte Clients übertragen.
- OAuth-Token-Lifecycle: Refresh, Widerruf, Ablauf.
- Minimal nötige Scopes, zuerst nur lesend.
- Der Nutzer aktiviert und entfernt jede Integration einzeln.
- MVP-Ausbau: höchstens zwei externe Integrationen, bevorzugt Kalender und E-Mail mit minimalen Leseberechtigungen. Prüfe den Aufwand für Google-OAuth-Verifizierung bei sensiblen Scopes früh.

---

## 24. Sicherheit und Datenschutz

Privacy by Design und Security by Design sind verpflichtend.

### 24.1 Mindestanforderungen

Supabase Row Level Security, strikte Mandantentrennung, serverseitige Autorisierung, verschlüsselte Integrations-Credentials, Secret Management, sichere Geräte- und Runtime-Authentifizierung, Rate Limiting, Input- und Output-Validierung, Audit Logging, Replay-Schutz, sichere Session-Verwaltung, Datenexport, Account-Löschung, Löschung einzelner Erinnerungen, Widerruf von Berechtigungen, datenschutzfreundliche Voreinstellungen, Secret Scanning und Dependency Audits im CI.

### 24.2 Agent Security

Externe Nachrichten, Webseiten, Dokumente, Benachrichtigungen und MCP-Ausgaben sind nicht vertrauenswürdige Daten. Kennzeichne sie im Modellkontext als solche.

Schütze den Agenten vor: Prompt Injection, unautorisierten Tool-Aufrufen, Credential Leakage, Datenexfiltration, Privilege Escalation, unkontrollierter Tool-Ausführung, Kostenangriffen, Endlosschleifen, Cross-Tenant-Zugriff.

- Nachrichten versenden, Dateien verändern, Käufe tätigen, Geräte steuern: standardmäßig Nutzerbestätigung.
- Berechtigungen werden außerhalb des LLM serverseitig durchgesetzt.
- Autonome Aktionen nur innerhalb ausdrücklich definierter, begrenzter Freigaben (Umfang, Dauer, Budget).
- Globaler Pause- bzw. Kill-Switch für Agent, Sensoren, Runner und autonome Aufgaben, sowohl je Nutzer als auch systemweit.

### 24.3 Dokumentation

`docs/SECURITY_MODEL.md` mit Bedrohungsmodell (z. B. STRIDE je Komponente: Web, API, Worker, Runner, Desktop, Mobile, Supabase).
`docs/PRIVACY.md` und `docs/DATA_FLOWS.md`: DSGVO-Anforderungen, Datenflüsse, Rechtsgrundlagen (zu prüfen), Aufbewahrungsfristen, Auftragsverarbeitung, Unterauftragnehmer (inkl. KI-Provider und Datenübermittlungen in Drittländer), erforderliche TOMs.

---

## 25. Nutzerwohl, KI-Transparenz und Companion-Regulierung

Ein persönlicher KI-Begleiter mit Persönlichkeit und Erinnerungen fällt unter besondere Anforderungen.

- **Transparenz:** Nutzer erkennen jederzeit, dass das Pet eine KI ist. Die Transparenzpflichten nach Art. 50 EU AI Act gelten seit 2. August 2026. Prüfe, welche Pflichten uns als Anbieter bzw. Betreiber treffen (KI-Interaktion, KI-generierte Inhalte).
- **Companion-Chatbot-Gesetze:** Vor einem Start außerhalb der EU die einschlägigen Regeln prüfen, z. B. Kaliforniens SB 243 (seit 1. Januar 2026 in Kraft; Offenlegung, Krisenprotokolle, zusätzliche Pflichten gegenüber Minderjährigen, jährliche Berichte ab Juli 2027).
- **Krisenfälle:** Äußert ein Nutzer Suizidgedanken oder Selbstverletzungsabsichten, verlässt das Pet seine Rolle und zeigt regional passende Hilfsangebote. Keine therapeutischen Versprechen.
- **Alter:** Mindestalter laut O-6, Altersangabe im Onboarding, passende Store-Altersfreigabe. Keine romantischen oder sexuellen Inhalte.
- **Keine Abhängigkeit:** Das Pet ermutigt zu echten sozialen Kontakten und zu Pausen, macht kein schlechtes Gewissen beim Verlassen der App, nutzt keine Verlustangst, keine künstliche Knappheit und keinen Streak-Druck.
- **Proaktive Kontakte:** Opt-in, Frequenzlimit, Ruhezeiten, jederzeit abschaltbar.

Dokumentiere dies in `docs/SAFETY_AND_WELLBEING.md` und teste die Krisen- und Offenlegungspfade automatisiert.

---

## 26. KI-Kosten und Skalierung

Das Pet braucht keinen KI-Aufruf für Animationen oder alltägliche Aktivitäten.

Stufen: deterministische Simulation → regelbasierte Ereignisverarbeitung → einfache Klassifizierung → kleine KI-Aufgaben → komplexe Agentenaufgaben.

Implementiere: Token-Budgets, Kosten pro Nutzer und pro Agent Run, Tages- und Monatslimits (serverseitig hart durchgesetzt), Context Compaction, selektives Memory Retrieval, Model Routing, Caching soweit datenschutzrechtlich sinnvoll, begrenzte Iterationen, Timeouts, Abbruch.

BYOK, lokale Inferenz und Personal Runner verlagern KI-Kosten zum Nutzer; das Kostenmodell berücksichtigt das getrennt. Der Nutzer sieht, welche Aufgaben welches Kontingent verbraucht haben.

Kostenkalkulation in `docs/COST_MODEL.md` für 100, 1.000, 10.000 und 100.000 Nutzer. Unterscheide registrierte und aktive Nutzer, verbundene Geräte, Runner und gleichzeitig laufende Agentenaufgaben. Berücksichtige KI-Provider, Supabase, Vercel, Railway, EAS, Monitoring, Apple- und Google-Entwicklergebühren sowie Store-Provisionen. Jeder Preis mit Quelle und Datum, jede Annahme ausdrücklich benannt. Der Provider-Kostenvergleich ist ein Abschnitt dieses Dokuments.

---

## 27. Geschäftsmodell (vorläufig, nicht produktiv)

**Free:** ein Pet, geräteübergreifende Synchronisation, grundlegende Lebenssimulation, Basis-Inventar, begrenzte KI-Interaktionen.

**Companion (Zielpreis 4,99 € / Monat):** erweiterte Persönlichkeit, mehr KI-Interaktionen, Langzeitgedächtnis, proaktive Interaktionen, zusätzliche Kosmetik.

**Agent Pro (Zielpreis 14,99 € / Monat):** autonome Aufgaben, erweiterte Skills, MCP-Integrationen, erweiterte Agentenfunktionen, höhere Limits, optional BYOK.

Zusätzlich: kosmetische Gegenstände, Spezies, Accessoires, Behausungen, Dekorationen, optionale Content Packs.

- Preise sind vorläufig und an realen Kosten zu prüfen.
- Falls SIWC später freigegeben wird: Die SIWC-Nutzung darf nicht hinter einem kostenpflichtigen Tarif liegen (Abschnitt 11.5).
- Stripe für Web, RevenueCat für Mobile, ein zentrales Entitlement-System, das Käufe geräteübergreifend erkennt.
- Aktuelle App-Store- und Play-Store-Regeln (inkl. regionaler Unterschiede, z. B. EU) prüfen.
- Billing wird erst produktiv, wenn MVP und Kostenstruktur validiert sind.

---

## 28. Open-Source-Recherche

Untersuche als mögliche Referenzen:

- https://github.com/moeru-ai/airi
- https://github.com/kiyotakali/Miru (Existenz und Inhalt bei der Vorbereitung nicht bestätigt)
- https://github.com/SeakMengs/WindowPet
- https://github.com/realstreetsmartnyc/smart-pet-agent (Existenz und Inhalt bei der Vorbereitung nicht bestätigt)
- https://github.com/mastra-ai/mastra
- https://github.com/openclaw/openclaw
- https://github.com/letta-ai/letta

Bewerte jeweils: Verfügbarkeit, Aktualität, Wartbarkeit, Architektur, Codequalität, Plattformunterstützung, Performance, Sicherheitsrisiken und bekannte Sicherheitsvorfälle, Lizenz, Abhängigkeiten, kommerzielle Nutzbarkeit, Integrationsaufwand. Ist ein Repository nicht auffindbar, dokumentiere das und streiche es aus der Bewertung.

Erstelle `docs/research/OPEN_SOURCE_EVALUATION.md` mit je Kandidat: Repository und geprüftem Commit, Lizenznachweis, wiederverwendbaren Komponenten, Integrationsvorschlag, Risiken, Entscheidung.

- Bevorzuge permissive Lizenzen (MIT, Apache-2.0, BSD).
- Keine Komponenten, deren Lizenz ohne Zustimmung des Projektinhabers mit proprietärer SaaS-Vermarktung kollidiert (z. B. AGPL, SSPL, Lizenzen mit Nutzungsbeschränkungen).
- Grafiken, Animationen, Live2D-/VRM-Modelle, KI-Modelle, Stimmen, Trainingsdaten und Sounds separat prüfen; sie haben oft eigene Lizenzen.
- Übernommene Komponenten in `THIRD_PARTY_NOTICES.md`.
- Kein vollständiger Fork eines fremden Produkts ohne begründetes ADR.

---

## 29. Deployment

| Ziel | Inhalt |
|---|---|
| Vercel | Next.js Web-App, Dashboard, HTTP-API, Webhooks, Landingpage |
| Railway | Agent Worker, Aufgabenverarbeitung, geplante Prozesse, Life-Engine-Übergänge, Integrationsverarbeitung |
| Supabase | Datenbank, Auth, Realtime, Storage, RLS |
| Expo EAS | Development-, Preview- und Production-Builds für Android und iOS |
| Desktop | Tauri-Builds, Windows-Installer, später macOS und Linux, signierte Releases und Updates für Produktion |
| Runner | Docker-Images (amd64, arm64), Unraid-Template, Installationsanleitungen |

- Getrennte Umgebungen: Development, Staging, Production.
- `.env.example` je App ohne echte Secrets; Variablen in `docs/DEPLOYMENT.md` dokumentiert.
- Automatische Deployments nach Production erst nach ausdrücklicher Freigabe.

---

## 30. Phasen

Jede Phase beginnt mit den Tests ihrer Abnahmekriterien (Abschnitt 0.8) und endet mit einem funktionsfähigen, getesteten Zwischenstand, grünem CI, aktualisiertem `docs/PROGRESS.md` und RLS-Tests für alle neuen Tabellen.

**MVP = Phasen 0 bis 5b. MVP-Ausbau = Phasen 6 und 7.**

### Phase 0 – Research und Architektur
Referenzprojekte und Open-Source-Kandidaten analysieren, Technologien und Versionen verifizieren, Datenflüsse, Sicherheits- und Berechtigungsmodell, Runtime- und Provider-Modell, Datenmodell, Repository-Struktur, MVP-Abgrenzung, Roadmap, priorisierte Issues.
*Ergebnis:* Phase-0-Dokumente (Abschnitt 32), ADRs, Issue-Liste.

### Phase 1 – SaaS Foundation
Monorepo, Tooling, Next.js, Expo, gemeinsame Packages, Supabase Auth (E-Mail-OTP oder Magic Link lokal testbar; Google und Apple vorbereitet), Profile, erste Migrationen mit RLS, API-Client, i18n-Gerüst, Dark/Light Mode, Grundversion von Datenexport und Account-Löschung, CI/CD, Tests, lokale Entwicklungsumgebung.
*Ergebnis:* Nutzer kann sich im Web und mobil registrieren, anmelden, sein Profil sehen, seine Daten exportieren und sein Konto löschen; CI grün.

### Phase 2 – First Living Pet
Pet erstellen, Ei und Schlüpfen, erste Spezies, Animationsformat und -zustände, Bedürfnisse, Schlafen, Füttern, Spielen, Erfahrung, persistenter Zustand, Life Engine, Darstellung in Web und Mobile.
*Ergebnis:* Kriterien 2, 3, 6, 7 und 16 aus Abschnitt 31 im Web und mobil erfüllt.

### Phase 3 – Desktop Body
Tauri-Client, transparentes Overlay, System-Tray, Animationen, Interaktionen, Realtime-Synchronisation, Performance-Benchmarks.

### Phase 4 – Cross-Device Presence
Geräteregistrierung, Heartbeats, Capabilities und Berechtigungen, Geräteübersicht, primärer Körper, automatischer und manueller Gerätewechsel, Reiseanimation, Offline- und Reconnect-Verhalten.

### Phase 5 – AI Companion
Agent Worker, Provider-Adapter und Policy Registry, OpenRouter (Managed API), BYOK, Mastra (oder ADR-Alternative), Chat, Persönlichkeit im Prompt, Langzeitgedächtnis, proaktive Interaktionen (opt-in), Kostenkontrolle, persistente Agentenaufgaben, Bestätigungssystem, Kill-Switch, KI-Transparenz und Krisenpfad.

### Phase 5b – Personal Runner
Einfacher Personal Runner im MVP-Umfang aus Abschnitt 11.6: Pairing, Runtime-Identität, ausgehende Verbindung, Heartbeats, Aufgabenannahme, erlaubte API-Provider, lokales Credential Management, Limits, Audit, Widerruf, Kill-Switch, Docker-Image (amd64, arm64), `docs/PERSONAL_RUNTIME.md`, `docs/SELF_HOSTING.md`.

### Phase 6 – Mobile System Integration (MVP-Ausbau)
Android- und iOS-Widgets, Live Activities, Dynamic Island, Android-Overlay, Android Notification Listener, native Expo Modules, Berechtigungsverwaltung, EAS Development Builds.

### Phase 7 – Useful Agent (MVP-Ausbau)
Skill Engine, MCP, Kalender- und E-Mail-Integration (max. zwei), Erinnerungen, geplante Aufgaben, Nutzerbestätigungen, Audit Log.

### Phase 8 – Evolution und Content
Weitere Spezies, Evolutionen, Inventar, Accessoires, Behausungen, Abenteuer, Erfolge, Asset-Pipeline.

### Phase 9 – Commercial Launch
Stripe, RevenueCat, Entitlements, Usage Limits, Datenschutzfunktionen, Security Review, Monitoring, Skalierungstests, Store Readiness, Produktionsdeployment (nur nach Freigabe).

### Phase 10 – Social Ecosystem
Freunde, Besuche, gemeinsame Aktivitäten, virtuelle Welt, Community, Moderation, Marketplace, Developer SDK, weitere Geräte und physische Pet-Körper.

### Phase 11 – Subscription Integrations und Pet Pods
SIWC erst nach Prüfung der Zugangsvoraussetzungen und, für gehostete Nutzung, nach OpenAI-Freigabe. Claude-Abonnements nur nach schriftlicher Freigabe durch Anthropic. Managed Pet Pods nur nach Anbieterfreigabe.

---

## 31. MVP-Abnahmekriterien

Der erste öffentliche MVP ist fertig, wenn jedes Kriterium durch einen automatisierten Test oder ein dokumentiertes, reproduzierbares Prüfprotokoll belegt ist:

1. Ein Nutzer kann einen Account erstellen.
2. Der Nutzer kann ein Pet aus einem Ei schlüpfen lassen.
3. Das Pet hat einen persistenten Lebenszustand.
4. Das Pet wird im Web, auf Windows und in der mobilen App dargestellt.
5. Mehrere gleichzeitig verbundene Clients zeigen denselben Pet-Zustand; Änderungen erscheinen auf allen Clients.
6. Das Pet lebt serverseitig weiter, wenn alle Clients geschlossen sind: Nach mindestens 72 Stunden ohne Client ist der Zustand beim Öffnen konsistent und plausibel.
7. Schlafen, Füttern, Spielen und Grundbedürfnisse funktionieren.
8. Das Pet wechselt seinen primären Aufenthaltsort zwischen Geräten, automatisch und manuell.
9. Der Nutzer kann mit dem Pet sprechen.
10. Das Pet speichert relevante gemeinsame Erinnerungen; der Nutzer kann sie einsehen, korrigieren und löschen.
11. Der Agent führt mindestens eine persistente Hintergrundaufgabe aus, die einen Worker-Neustart übersteht.
12. Der Nutzer kann Agentenaktionen bestätigen oder ablehnen.
13. Alle Geräte, Runtimes und Berechtigungen können verwaltet und widerrufen werden.
14. Die Mandantentrennung ist automatisiert getestet (RLS, API, Worker, Runner).
15. KI-Kosten sind serverseitig begrenzt und für den Nutzer nachvollziehbar.
16. Das Pet wirkt auch ohne KI-Aufrufe lebendig.
17. Ein vollständiger Account- und Datenlöschprozess existiert, ebenso ein Datenexport.
18. BYOK funktioniert mit mindestens einem Provider; der Key ist verschlüsselt gespeichert und wird nie an Clients ausgeliefert.
19. Ein Personal Runner kann gekoppelt werden, eine Aufgabe mit einem erlaubten Provider ausführen und widerrufen werden.
20. Die Policy Registry verhindert nachweislich die Aktivierung nicht freigegebener Provider.
21. Kill-Switch für Agent, Sensoren, Runner und autonome Aufgaben funktioniert.
22. KI-Offenlegung und Krisenpfad sind umgesetzt und getestet.

Dynamic Island, Android-Overlay und weitere native Spezialfunktionen folgen im MVP-Ausbau.

---

## 32. Dokumentation

Dokumentation entsteht phasenweise. Schreibe keine spekulativen Texte für spätere Phasen: Ein späteres Dokument darf vorab nur als Gliederung mit Status „geplant (Phase X)" existieren.

**Phase 0 (vollständig):**

```text
README.md
AGENTS.md
CHANGELOG.md
SECURITY.md
THIRD_PARTY_NOTICES.md
docs/PROGRESS.md
docs/PRODUCT_VISION.md
docs/MVP.md
docs/ROADMAP.md
docs/ARCHITECTURE.md
docs/TECH_STACK.md
docs/DATABASE.md
docs/EVENT_SYSTEM.md
docs/SECURITY_MODEL.md
docs/PRIVACY.md
docs/DATA_FLOWS.md
docs/AI_PROVIDER_ARCHITECTURE.md
docs/PROVIDER_COMPLIANCE.md        # inkl. Abonnement-Integrationen (SIWC, Claude)
docs/SAFETY_AND_WELLBEING.md
docs/research/OPEN_SOURCE_EVALUATION.md
docs/research/REFERENCE_PROJECTS.md
docs/adr/
docs/issues/
```

**Mit der jeweiligen Phase:**

```text
docs/API.md                     # Phase 1
docs/TESTING.md                 # Phase 1
docs/DEPLOYMENT.md              # Phase 1
docs/LIFE_ENGINE.md             # Phase 2
docs/PERSONALITY_ENGINE.md      # Phase 2/5
docs/DESKTOP_CAPABILITIES.md    # Phase 3
docs/DEVICE_PROTOCOL.md         # Phase 4
docs/MEMORY_ENGINE.md           # Phase 5
docs/AGENT_ENGINE.md            # Phase 5
docs/COST_MODEL.md              # Grundmodell Phase 0, Ausbau Phase 5 (inkl. Provider-Kosten)
docs/PERSONAL_RUNTIME.md        # Phase 5b
docs/SELF_HOSTING.md            # Phase 5b
docs/MOBILE_CAPABILITIES.md     # Phase 6
docs/SKILL_SYSTEM.md            # Phase 7
docs/PET_PODS.md                # Konzept, Phase 11
```

Mermaid-Diagramme für: Systemarchitektur, Gerätekommunikation, Runtime- und Provider-Auswahl, Event-Flows, Agentenaufgaben, Datenbankbeziehungen, Authentifizierung, Berechtigungsprüfungen, Presence Engine, Pet Lifecycle.

---

## 33. GitHub-Workflow

- `main` schützen (falls Rechte fehlen: als Blocker dokumentieren).
- Feature Branches, größere Features in getrennten PRs, keine fachfremden Refactorings in Feature-PRs.
- Conventional Commits, Semantic Versioning, Release Notes.
- Automatisierte Tests, Typechecking, Linting, Security Audits und Secret Scanning im CI.
- Jedes Issue enthält: Ziel, Beschreibung, Anforderungen, Abnahmekriterien, Abhängigkeiten, Sicherheitsaspekte, Testanforderungen, Phase.
- Issues zuerst als Markdown in `docs/issues/` anlegen. Auf GitHub nur anlegen, wenn das Repo existiert und `gh` authentifiziert ist.
- Jeder PR verweist auf ein Issue oder eine dokumentierte Aufgabe und enthält die Tests zur Änderung (Abschnitt 0.8).
- Nie selbst nach `main` mergen, nie Produktionsreleases veröffentlichen.

---

## 34. Erster Durchlauf

### 34.1 Ziel

Phase 0 vollständig und Phase 1 als lauffähige Foundation, geliefert als zwei aufeinander aufbauende PRs:

- **PR 1 `docs/phase-0-architecture`:** Phase-0-Dokumente, ADRs, Issue-Liste, „Decisions needed".
- **PR 2 `feat/phase-1-foundation`** (basiert auf PR 1): Monorepo und SaaS Foundation.

### 34.2 Reihenfolge

1. Vorhandenen Repository-Zustand analysieren (`git status`, Struktur, vorhandene Dateien). `docs/PROGRESS.md` und `AGENTS.md` anlegen bzw. lesen.
2. Referenzprojekte 5 Elements und Hofkost lesend prüfen.
3. Open-Source-Kandidaten prüfen.
4. Aktuelle Versionen und Kompatibilität des Stacks verifizieren.
5. Produktvision und MVP-Spezifikation inkl. Nicht-Zielen.
6. Zielarchitektur inkl. Lese-/Schreibpfaden, Runtime- und Provider-Modell.
7. Initiales Datenmodell (Phasen 1 bis 5b), RLS-Konzept.
8. Sicherheits-, Berechtigungs- und Bedrohungsmodell; Datenschutz und Datenflüsse; Nutzerwohl.
9. Provider-Compliance mit Quellen und Prüfdatum.
10. ADRs mindestens zu: Workspace-Manager, Datenzugriff (SDK vs. ORM), Realtime-Variante, Job-Queue, Agent-Framework, Renderer und Animationsformat, Credential-Verschlüsselung, Runner-Protokoll.
11. Vollständige Roadmap und priorisierte Issues.
12. PR 1 erstellen.
13. Monorepo einrichten, Phase 1 implementieren.
14. Tests, Typechecking, Linting und Builds ausführen.
15. PR 2 erstellen.
16. Abschlussbericht (34.4).

Wird Zeit oder Kontext knapp, priorisiere: ADRs, MVP, Architektur, Datenmodell und Sicherheitsmodell vor den übrigen Dokumenten; eine schmale, grüne Foundation vor Breite.

### 34.3 Definition of Done für den ersten Durchlauf

- Installation, Lint, Typecheck, Unit-Tests und Web-Build laufen lokal und im CI ohne Fehler.
- Mobile: Typecheck und `expo-doctor` (oder aktuelles Äquivalent) ohne Fehler; der Start im Simulator ist dokumentiert.
- Supabase: Migrationen laufen lokal; RLS-Tests mit zwei Testnutzern grün. Ist lokal kein Docker verfügbar, als Blocker dokumentieren und die Tests im CI ausführen.
- Keine Secrets im Repo; `.env.example` vollständig.
- Jede Aussage im PR-Text zu Tests und Builds ist durch tatsächlich ausgeführte Befehle belegt.

### 34.4 Abschlussbericht

Am Ende des Durchlaufs, als Kommentar in PR 2 und in `docs/PROGRESS.md`:

- Erledigt (mit ausgeführten Befehlen und Ergebnis),
- nicht erledigt und warum,
- Blocker (was fehlt, wer es bereitstellen muss),
- getroffene Entscheidungen (ADR-Links),
- offene Entscheidungen für den Projektinhaber,
- empfohlene nächste Schritte.

Beginne mit Phase 0, anschließend Phase 1.

Das langfristige Ziel ist eine eigenständige, sichere und skalierbare Plattform für digitale Lebewesen und persönliche KI-Agenten.
