# Cloudflare-Rewrite – Plan und Fortschritt

**Entscheidung 2026-11-27:** ProjectPulse wird Stück für Stück auf einen reinen Cloudflare-Stack umgezogen.
Grund: ein einziger Anbieter (Betrieb, Abrechnung, DNS), native Edge-Verteilung, günstiges Skalierungsmodell.

## Zielarchitektur

| Schicht | Dienst | Hinweis |
|---|---|---|
| SPA | Cloudflare **Pages** | unverändert (`apps/web`, Vite-Build) |
| API | Cloudflare **Workers** mit Hono | neues Paket `apps/api-worker` |
| Datenbank | **D1** (SQLite) | ersetzt `packages/db` (Drizzle pg-Dialekt → sqlite-Dialekt) |
| Dokumente | **R2** | Blobs; Metadaten in D1 (Phase 9, für MVP übersprungen) |
| Sessions + Login-Throttle | **Durable Object** | kein Prozessspeicher auf Workers |
| Secrets | **Workers Secrets** | `wrangler secret put` |
| DNS, TLS, WAF | **Cloudflare** | ein Konto |

## Zuschnitt (MVP)

- `PULSE_MODULES=mvp` bleibt: Übersicht, Jahresziele, Zielkontrolle, Projekte (Quartalsplan, Liste, Forecast, Reiter Projektdaten / Ort + Beteiligte / Phasen / Aufgaben / Honorar / Status + Leistungsstand / Rechnungen), Abwesenheiten (nur 6.2), Rechnungen + Offene Posten, Dashboard (ohne Kosten/Ergebnis/Zeit), Organisation / Mitarbeiter / Adressen, Rollen + Einrichtung.
- **Nicht im MVP:** Zeiterfassung, Kostenbuchung, Reisekosten, Projektstände/Meldungen, HOAI, Nachunternehmer, Mahnwesen, GoBD-Export, Liquiditätsplan, Honorarstatistik, Periodenabschluss, Kostenarten/Vorlagen, Messgrößen/Marker/Foto.
- **Auth:** nur Passwort (`AUTH_MODE=password`); OIDC später.
- **Dokumente:** für MVP **ohne** R2 – Rechnungen als Druckansicht/PDF im Browser, keine Belege.

## Phasen und Status

| Phase | Inhalt | Status |
|---|---|---|
| 0 | Scaffold `apps/api-worker` (Hono + Wrangler + miniflare); `GET /api/v1/health` lokal grün | ✅ 2026-11-27 |
| 1 | D1-Schema portieren (Drizzle sqlite, ~25 Tabellen); Tenant-Konventionen (RLS-Ersatz); erste Migration | ✅ 2026-11-27 |
| 2 | Ersteinrichtung (`POST /setup`), Passwort-Login (Web Crypto PBKDF2), Session-DO, `/me`, Rechte, Modul-Gate | ✅ 2026-11-27 |
| 3 | Stammdaten: `/organization/{org-units, teams}`, `/employees`, `/addresses` | ✅ 2026-11-27 |
| 4 | Projekte: Liste + Detail mit Phasen | ✅ 2026-11-27 (Lese- und Create-Pfad) |
| 5 | Ziele, Zielkontrolle (Annual + Month), Forecast | ✅ 2026-11-27 |
| 6 | Abwesenheiten (6.2) | ✅ 2026-11-27 |
| 7 | Rechnungen + Offene Posten (7.1, 7.3 – ohne Mahnwesen) | ✅ 2026-11-27 (draft/approve/payment) |
| 8 | Dashboard (ohne Kosten/Ergebnis/Zeit), Quartalsplan | ⚠️ Quartalsplan-Schema vorhanden, Routen folgen; Dashboard-Aggregationen folgen |
| 9 | Dokumente → R2 (MVP übersprungen) | ⏭ bewusst ausgelassen |
| 10 | Deploy-Anleitung: `wrangler deploy`, Pages-Projekt, DNS, TLS, Secrets, Ersteinrichtung | ✅ 2026-11-27 (`docs/cloudflare-deploy.md`) |
| 11 | Mandanten-Isolationstests (Integration: Mandant A darf Daten B nicht sehen) | – |
| 12 | Web an neue API anbinden (`VITE_API_URL`, CORS tighten) | – |

## Verlorene Postgres-Features und Ersatz

| Postgres | Ersatz auf D1 |
|---|---|
| Row-Level Security (`ENABLE RLS` + `FORCE RLS`) | **tenant-gebundener Query-Wrapper** in Drizzle; jeder Zugriff geht über `req.auth.db(tx => …)` und injiziert `tenant_id` automatisch. Lint-Regel gegen Rohabfragen. Integrationstests je Tabelle beweisen Isolation. |
| `set_config('app.tenant_id', …)` | Request-Kontext im Worker |
| UUID v7 | `uuidv7`-Paket in TS, generiert beim Insert |
| Trigger (`invoice_locked`, `dunning_locked`, Audit, touch) | App-Level-Checks vor dem Write; GoBD-Sperre im Service, nicht im DB-Trigger |
| `SECURITY DEFINER`-Funktionen (Migration 0045) | Setup-Handler mit `SETUP_TOKEN` + leerem DB-Check |
| `bigint` Cents | SQLite `INTEGER` (64 bit) |
| `date`, `timestamptz` | Text ISO-8601 |
| Enum-Typen | Text + Zod-Validierung |
| Zusammengesetzte Fremdschlüssel `(tenant_id, id)` | SQLite unterstützt sie, verbatim übernehmen |

## Lokale Entwicklung

```bash
pnpm --filter @pulse/api-worker dev       # wrangler dev auf :8787 (miniflare)
curl http://localhost:8787/api/v1/health  # erwartet { status: "ok", ... }
```

Datenbank folgt in Phase 1. Bis dahin arbeiten alle Routen ohne D1.

## TODOs

- Wrangler 3 → 4 upgraden (Warnung „latest compatibility date is 2025-07-18“ verschwindet damit)
- Cloudflare-Konto-Status klären: Workers-Paid-Plan ($5/Monat für DO und D1 ohne Einschränkung), Domain im Cloudflare-Konto
- `.github/workflows/ci.yml` für Typecheck + Lint + Test anlegen (später, aber vor dem Deploy)

## Nicht in diesem Rewrite

- Das alte `apps/api` (Fastify) und `packages/db` (Postgres) bleiben als Referenz im Repo, bis `apps/api-worker` die Funktionsparität erreicht hat. Danach werden sie entfernt.
