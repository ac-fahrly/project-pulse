# ProjectPulse betreiben (ohne Demodaten)

Stand 26.11.2026. Architektur nach 11.4: Browser-Oberfläche, ein Server (API + Oberfläche auf einem Port),
PostgreSQL mit Mandantentrennung (1.5.1). Die App verbindet sich als `pulse_app` (ohne `BYPASSRLS`),
Migrationen laufen als `pulse_owner`.

## Einstellungen

| Variable | Bedeutung |
| --- | --- |
| `NODE_ENV=production` | Betrieb: Dev-Login, Demo-Seed und `db:reset` sind gesperrt, Cookies nur über HTTPS |
| `DATABASE_URL` / `DATABASE_OWNER_URL` | Verbindung als `pulse_app` bzw. `pulse_owner` |
| `HOST`, `API_PORT` | Adresse und Port des Servers (Docker: `0.0.0.0`, `3000`) |
| `WEB_DIST` | gebaute Oberfläche (`pnpm build` → `apps/web/dist`), relativ zu `apps/api` oder absolut |
| `SESSION_SECRET` | Zufallsgeheimnis (≥ 32 Zeichen, z. B. `openssl rand -base64 48`) |
| `AUTH_MODE` | `password` (Kürzel oder E-Mail + Passwort) oder `oidc` (zentraler Login-Dienst, 1.5.2) |
| `SETUP_TOKEN` | Einrichtungscode für die Ersteinrichtung im Browser (≥ 12 Zeichen); danach leeren |
| `PULSE_MODULES` | `mvp` (Kern), `all` oder Liste von Modulen (siehe `packages/domain/src/modules`) |

## Lokal auf dem Mac (ohne Docker)

Voraussetzung: lokales PostgreSQL 18 mit den Rollen aus `infra/postgres-init.sql` und einer leeren Datenbank
`pulse_mvp_live` (Eigentümerin `pulse_owner`). Die Datei `.env.live` (nicht eingecheckt) enthält die Einstellungen,
Vorlage `.env.production.example`.

```bash
pnpm build          # Oberfläche bauen
pnpm live:migrate   # Schema und zentrale Vorlagen, keine Demodaten
pnpm live:start     # http://localhost:3300
```

In der Preview: Konfiguration `live` in `.claude/launch.json`.

## Auf einem Server mit Docker

Im Ordner `deploy/` liegen `docker-compose.yml` (PostgreSQL 18, App, Caddy für HTTPS), `Caddyfile`,
`postgres-init.sh` und `.env.example`. Die Domain muss per DNS auf den Server zeigen (Ports 80/443 offen).

```bash
cd deploy
cp .env.example .env      # DOMAIN, Passwörter, SESSION_SECRET, SETUP_TOKEN setzen
docker compose up -d --build
```

Der App-Container führt beim Start die Migrationen aus und startet dann den Server.
Hinweis: Die Docker-Dateien sind noch nicht auf einem Server erprobt (auf dem Entwicklungs-Mac fehlt Docker).

## Ersteinrichtung

1. Adresse im Browser öffnen: Eine leere Installation zeigt „Ersteinrichtung“.
2. Firma (Name, Anschrift, Bundesland für Feiertage, erstes Wirtschaftsjahr) und ersten Zugang
   (Name, Kürzel, E-Mail, Passwort ≥ 10 Zeichen) eingeben, Einrichtungscode (`SETUP_TOKEN`) eintragen.
3. Der erste Zugang erhält die Rolle Geschäftsführung (Mandant) und ist angemeldet.
4. `SETUP_TOKEN` danach leeren und den Server neu starten (die Einrichtung ist ohnehin gesperrt, sobald es Daten gibt).

Danach: Stammdaten → Organisation (Niederlassungen, Teams, Teamleiter), Stammdaten → Mitarbeiter
(Beschäftigung, Team, Login mit Startpasswort), Einstellungen → Rollen und Rechte (z. B. Verwaltung zuweisen),
Ziele → Jahresziele.

## Zugänge und Passwörter

- Anmeldung mit Kürzel oder E-Mail und Passwort; nach 5 Fehlversuchen je Kennung (20 je Adresse) 15 Minuten Sperre.
- Eigenes Passwort: Kontomenü (oben links) → Passwort ändern.
- Passwort vergessen: Verwaltung der Zugänge (Recht „Nutzer, Rollen und Rechte verwalten“) unter
  Stammdaten → Mitarbeiter → Login → Passwort neu setzen.
- Rollen: Einstellungen → Rollen und Rechte → Zuweisen / Beenden („gültig ab/bis“). Die letzte unbefristete
  Zuweisung mit Zugangsverwaltung lässt sich nicht beenden.

## Datensicherung und Updates

```bash
# Sicherung (täglich per cron empfohlen), landet in deploy/backups/
docker compose exec db sh -c 'pg_dump -U postgres -Fc pulse > /backups/pulse-$(date +%F).dump'

# Wiederherstellung in eine leere Datenbank
docker compose exec db pg_restore -U postgres -d pulse --clean --if-exists /backups/pulse-JJJJ-MM-TT.dump

# Update: neuen Programmstand holen und neu bauen; Migrationen laufen beim Start
git pull && docker compose up -d --build
```
