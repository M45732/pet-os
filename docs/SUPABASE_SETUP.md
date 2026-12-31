# Supabase einrichten

Anleitung für den Projektinhaber, geht komplett am Handy im Browser. (English summary: `docs/DEPLOYMENT.md`, "Supabase (hosted)".)

## 1. Projekt anlegen

[Neues Projekt](https://supabase.com/dashboard/new) mit:

- Name: `PetOS` (der Name muss „pet“ enthalten, sonst bricht das Setup zum Schutz anderer Projekte ab)
- Region: **Central EU (Frankfurt)**, nicht die allgemeine Auswahl „Europe“ (London und Zürich liegen nicht in der EU)
- Datenbank-Passwort: erzeugen lassen und im Passwortmanager speichern. Das Setup braucht es nicht.

Die **Project Ref** sind die 20 Buchstaben in der Projekt-Adresse: `supabase.com/dashboard/project/<ref>`.

## 2. Zugangstoken erstellen

Unter [Access Tokens](https://supabase.com/dashboard/account/tokens) ein neues Token erstellen, nur für das Projekt PetOS, mit diesen Rechten:

| Recht                                                    | Stufe          |
| -------------------------------------------------------- | -------------- |
| Project settings, Database, Auth config, Realtime config | Read and write |
| Connection pooling, API keys, API key secrets            | Read only      |

## 3. Token bei GitHub eintragen

[Neues Repository-Secret](https://github.com/M45732/pet-os/settings/secrets/actions/new): Name `SUPABASE_ACCESS_TOKEN`, Wert = das Token. Das Token nie in einen Chat oder eine Datei kopieren.

## 4. Setup starten

[Workflow „Supabase setup“](https://github.com/M45732/pet-os/actions/workflows/supabase-setup.yml) öffnen, **Run workflow**, Project Ref eintragen, starten. Die Web-Adresse kann leer bleiben, bis es die Web-App gibt.

Der Lauf legt die Datenbank an, stellt Login und Realtime ein und testet alles mit zwei Testnutzern, die er danach löscht. Die Zusammenfassung zeigt das Ergebnis und die öffentlichen Werte für die Apps. Er kann beliebig oft wiederholt werden, zum Beispiel nach neuen Migrationen.

## 5. Login-Mails mit Code (vor dem Test auf Handy und PC)

Im Free-Plan verschickt Supabase nur Standard-Mails mit Link statt Code, und nur an Mitglieder des eigenen Supabase-Teams. Der Link reicht für den Login im Web. Handy- und Desktop-App brauchen einen Code. Den zeigt die Web-App nach der Anmeldung unter **Geräte** an. Sollen die Mails selbst den Code enthalten, gibt es zwei Wege:

- eigener Mailversand (SMTP): Secrets `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` und `SMTP_SENDER` (Absenderadresse) wie in Schritt 3 anlegen und den Workflow erneut starten, oder
- Supabase Pro: danach nur den Workflow erneut starten. Für Mails an andere Personen braucht es trotzdem SMTP.

## 6. Schlüssel für Web-App und Worker

Erst nötig, wenn Vercel und Railway eingerichtet werden. Unter „API Keys“ im Supabase-Projekt den **Secret key** kopieren und dort als `SUPABASE_SERVICE_ROLE_KEY` eintragen, niemals mit `NEXT_PUBLIC_` davor. Die öffentlichen Werte stehen in der Zusammenfassung aus Schritt 4.
