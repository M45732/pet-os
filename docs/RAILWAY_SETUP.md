# Hintergrunddienst auf Railway einrichten

Anleitung für den Projektinhaber. (English summary: `docs/DEPLOYMENT.md`, "Worker".)

Der Dienst (`apps/worker`) liefert Erinnerungen und den Tagesüberblick aus, auch bei ausgeschaltetem PC. Er läuft dauerhaft und kostet deshalb laufend Geld, geschätzt 1 bis 2 USD im Monat (`docs/COST_MODEL.md`).

## Einstellungen des Dienstes

| Einstellung       | Wert                                                      |
| ----------------- | --------------------------------------------------------- |
| Projekt, Umgebung | `PetOS`, `staging`                                        |
| Quelle            | Repository `M45732/pet-os`, Branch `main`                 |
| Dockerfile        | `apps/worker/Dockerfile`, gebaut aus dem Hauptverzeichnis |
| Region            | EU West (`europe-west4-drams3a`), eine Instanz            |
| Neustart          | immer                                                     |
| Adresse           | keine, der Dienst ist von außen nicht erreichbar          |

## Variablen

| Name                        | Wert                                       |
| --------------------------- | ------------------------------------------ |
| `SUPABASE_URL`              | `https://eobibysznagdsbvryzfg.supabase.co` |
| `DEPLOYMENT_ENV`            | `staging`                                  |
| `AI_MANAGED_PROVIDER`       | `openrouter`                               |
| `WORKER_POLL_MS`            | `5000`                                     |
| `WORKER_CONCURRENCY`        | `1`                                        |
| `SUPABASE_SERVICE_ROLE_KEY` | der Secret key aus Supabase                |

Den Secret key trägt nur der Projektinhaber ein, nie in einen Chat oder eine Datei: Supabase, Projekt PetOS, **Project Settings > API Keys**, dann in Railway beim Dienst unter **Variables**.

`OPENROUTER_API_KEY` bleibt weg. Ohne ihn ruft der Dienst keine KI auf und es entstehen keine KI-Kosten. Erinnerungen und Tagesüberblick brauchen keine KI.

## Reihenfolge

**Achtung:** Ohne `OPENROUTER_API_KEY` schließt der Dienst jede offene Chat-Nachricht mit dem Hinweis ab, dass die KI-Stimme nicht verfügbar ist. Eine KI-Antwort darauf kommt dann nicht mehr. Das ChatGPT-Abo in der Windows-App ändert daran derzeit nichts: Es steuert nur den PC (ADR 0029) und beantwortet keine Chat-Nachrichten.

Wer offene Nachrichten behalten will, startet den Dienst erst, wenn Chat-Antworten über den PC eingebaut, in Supabase eingerichtet und in der App eingeschaltet sind.

## Prüfen und anhalten

- Im Log steht nach dem Start eine Zeile mit `"msg":"start"`. `loop error` bedeutet, dass die Verbindung zu Supabase nicht klappt, meist wegen des Schlüssels.
- Test: eine Erinnerung in zwei Minuten anlegen. Sie erscheint als Nachricht im Chat.
- Anhalten: in Railway das Deployment entfernen. Dann entstehen keine weiteren Kosten für den Dienst.
