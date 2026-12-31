# Web-App auf Vercel einrichten

Anleitung für den Projektinhaber, geht komplett am Handy im Browser. (English summary: `docs/DEPLOYMENT.md`, "Web app (Vercel)".)

Voraussetzung: Das Supabase-Setup ist durchgelaufen (`docs/SUPABASE_SETUP.md`). Das Ergebnis ist eine **Testumgebung** (Staging), kein öffentlicher Start.

## 1. Geheimen Supabase-Schlüssel erstellen

Im Supabase-Projekt PetOS unter **Project Settings > API Keys** den **Secret key** kopieren. Er gehört nur in das Vercel-Formular aus Schritt 2, nie in einen Chat oder eine Datei.

## 2. Projekt importieren

Auf [vercel.com/new](https://vercel.com/new) das Repository `M45732/pet-os` importieren:

- Project Name: frei wählbar, aktuell `pet-os` (Adresse `https://pet-os-mu.vercel.app`)
- Root Directory: `apps/web`
- Framework, Build- und Install-Befehl: nicht ändern

Unter **Environment Variables** eintragen:

| Name                            | Wert                                             |
| ------------------------------- | ------------------------------------------------ |
| `NEXT_PUBLIC_SUPABASE_URL`      | `https://eobibysznagdsbvryzfg.supabase.co`       |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | `sb_publishable_KxFepgHHJNWYJV1I5Q7sTA_ly4ROcTj` |
| `DEPLOYMENT_ENV`                | `staging`                                        |
| `SUPABASE_SERVICE_ROLE_KEY`     | der Secret key aus Schritt 1, als „Sensitive“    |

Die ersten beiden Werte sind öffentlich und stehen später ohnehin im Browser. Der Secret key darf nie einen Namen mit `NEXT_PUBLIC_` bekommen.

Dann **Deploy**.

## 3. Adresse bei Supabase eintragen

Vercel zeigt nach dem Deploy die Adresse der Web-App. Den [Workflow „Supabase setup“](https://github.com/M45732/pet-os/actions/workflows/supabase-setup.yml) noch einmal starten: Project Ref `eobibysznagdsbvryzfg`, bei der Web-Adresse die Vercel-Adresse mit `https://` eintragen. Erst danach führen die Login-Mails zur Web-App zurück.

Zum Testen des Logins im Free-Plan die E-Mail-Adresse des eigenen Supabase-Kontos benutzen, andere Adressen bekommen keine Mail. Den Link in demselben Browser öffnen, in dem er angefordert wurde.

## Danach

Jeder Merge auf `main` aktualisiert die Web-App automatisch. Andere Branches werden nicht veröffentlicht (`apps/web/vercel.json`).
