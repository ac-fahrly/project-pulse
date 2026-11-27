# ProjectPulse auf Cloudflare deployen

**Ziel:** SPA (Pages), API (Workers), DB (D1), Sessions (Durable Object). Alles unter einer Cloudflare-Rechnung.

## 0 Voraussetzungen

- Cloudflare-Konto **mit Workers-Paid-Plan** (5 $/Monat, nötig für Durable Objects und D1-Produktionsgrenzen)
- Eine Domain im Cloudflare-Konto (z. B. `projectpulse.app`)
- Lokal: `node >= 22`, `pnpm 10`, `wrangler >= 4`
- Erste Anmeldung: `pnpm --filter @pulse/api-worker exec wrangler login`

## 1 D1-Datenbank anlegen

```bash
cd apps/api-worker
pnpm exec wrangler d1 create project-pulse
```

Ausgabe nennt `database_id`. Diesen Wert in `apps/api-worker/wrangler.toml` an **beiden** Stellen eintragen (`database_id` und `preview_database_id`).

Anschließend die Initial-Migration anwenden (lokal und remote):

```bash
# lokal (für Dev + Smoke-Test)
pnpm exec wrangler d1 execute project-pulse --local --file=../../packages/db-d1/migrations/0000_initial.sql

# remote (Produktion)
pnpm exec wrangler d1 execute project-pulse --remote --file=../../packages/db-d1/migrations/0000_initial.sql
```

Jede neue Migration in `packages/db-d1/migrations/` identisch anwenden (Phase 1b, später).

## 2 Secrets setzen

```bash
# starker zufälliger Session-Secret
openssl rand -base64 48 | pnpm exec wrangler secret put SESSION_SECRET

# Einrichtungscode (≥ 12 Zeichen, nach der Ersteinrichtung leeren)
echo "einmaliger-setup-token-aendern-$(openssl rand -hex 8)" | pnpm exec wrangler secret put SETUP_TOKEN
```

## 3 Worker deployen

```bash
cd apps/api-worker
pnpm exec wrangler deploy
```

Erzeugt die URL `https://project-pulse-api.<account>.workers.dev`. Für Produktion eine eigene Route in `wrangler.toml` ergänzen (Beispiel: `api.projectpulse.app/*`).

## 4 Ersteinrichtung im Browser oder per curl

```bash
curl -s -X POST https://<api-url>/api/v1/setup -H 'content-type: application/json' -d '{
  "token": "<SETUP_TOKEN>",
  "tenant": { "name": "Firmenname GmbH", "shortCode": "FN", "country": "DE" },
  "admin": {
    "shortcode": "MH",
    "firstName": "Max",
    "lastName": "Mustermann",
    "email": "mh@example.com",
    "password": "<Passwort ≥ 10 Zeichen>"
  }
}'
```

**Direkt danach den `SETUP_TOKEN` löschen:**

```bash
pnpm exec wrangler secret delete SETUP_TOKEN
```

## 5 Pages-Projekt für `apps/web`

```bash
# Build-Einstellung im Cloudflare-Dashboard → Pages → Create project → Connect to Git
# Framework preset: Vite
# Build command: pnpm --filter @pulse/web build
# Output directory: apps/web/dist
# Root directory: (leer)
# Environment-Variable: VITE_API_URL = https://<api-url>/api/v1
```

Nach dem ersten Build liegt die SPA unter `https://project-pulse.pages.dev`. Danach Custom-Domain hinzufügen (`app.projectpulse.app`).

## 6 CORS-Allowlist

In `apps/api-worker/src/index.ts` steht aktuell `origin: (origin) => origin` (jede Origin erlaubt, für MVP OK). Vor produktiver Freigabe eng ziehen auf `['https://app.projectpulse.app']`.

## 7 Lokal entwickeln

```bash
pnpm --filter @pulse/db-d1 exec drizzle-kit generate  # Migration neu schreiben
pnpm --filter @pulse/api-worker exec wrangler d1 execute project-pulse --local --file=../../packages/db-d1/migrations/<datei>.sql
cd apps/api-worker && ./node_modules/.bin/wrangler dev --port 8787 --local
```

`.dev.vars` (nicht eingecheckt) enthält Dev-Secrets (`SETUP_TOKEN`, `SESSION_SECRET`).

## Was im MVP enthalten ist

- `/setup`, `/auth/login`, `/auth/logout`
- `/me`
- `/employees`, `/addresses`, `/organization/{org-units, teams}`
- `/projects` (Liste + Detail mit Phasen)
- `/absences` (6.2)
- `/invoices-out` (Entwurf, Freigabe mit fortlaufender Nummer, Zahlung)
- `/targets/{annual, month, forecast}`

Das deckt den `PULSE_MODULES=mvp`-Zuschnitt (CLAUDE.md) ab.

## Was nicht enthalten ist

Bewusst für spätere Phasen aufgespart (MVP-Zuschnitt):

- HOAI-Honorarmodul, Angebotsbelege, Nachunternehmer
- Mahnwesen, Offene-Posten-Rechnung mit Zinsen
- GoBD-Export, Verfahrensdokumentation
- Reisekosten, Kostenbuchung, Zeiterfassung
- Projektstände / Meldungen / Projektcontrolling
- Dokumenten-Anhänge (R2)
- Quartalsplan (Modell im Schema vorhanden, Routen folgen)
- Dashboard-Berechnungen (Modell vorhanden, Aggregationen folgen)

## Wichtige Hinweise

- **Mandanten-Isolation ohne RLS:** Auf D1 gibt es keine RLS. Jede Abfrage einer Tabelle mit `tenant_id` muss `eq(table.tenantId, ctx.tenantId)` in `where()` tragen. Jede Insert setzt `tenantId: ctx.tenantId`. Fehlende Filter sind die einzige Quelle für Datenlecks – Integrationstests folgen in Phase 11.
- **Tenant-Tabellen-Katalog:** in `packages/db-d1/src/tenant-db.ts` (`TENANT_TABLES`). Beim Hinzufügen neuer Tabellen mit `tenant_id` **unbedingt** dort eintragen.
- **Session-Durable-Object:** eine einzige Instanz namens `main` (reicht für MVP). Bei globaler Skalierung später auf Instanz-pro-Tenant umstellen.
- **Login-Throttle:** 5 Fehlversuche je Kennung, 20 je IP in 15 Minuten. Zählt im Durable Object, überlebt Worker-Restarts.
- **Passwort-Hash:** PBKDF2-SHA-256 mit 310 000 Iterationen (OWASP 2025), Web Crypto only – kein `node:crypto`.
- **Hyperdrive:** nicht nötig, solange D1 verwendet wird (D1 hat sein eigenes Edge-Caching).
