# ProjectPulse MVP – Controlling-Software für Planungsbüros

Eigenständiges MVP-Projekt, am 26.11.2026 aus der vollständigen Webapp `../01_Frontend_Controlling` (Stand Commit
b2351de, Phasen 0–8) kopiert. Das Original wird separat weiterentwickelt; dieses Projekt hat eigene Datenbanken
(`pulse_mvp`, `pulse_mvp_test`) und eigene Ports (API 3101, Web 5273, Demo-HTML 8865), damit beide parallel laufen.
Zuschnitt siehe Abschnitt „MVP-Zuschnitt“; alles Übrige gilt unverändert aus dem Original.

## MVP-Zuschnitt (Entscheidungen 26.11.2026, freigegeben 26.11.2026)

- **Ziel:** mit den nötigsten Modulen Ziele je FTE definieren (Umsatz, Akquise, Cashflow = Zahlungseingang), planen
  (Forecast, Quartalsplan), kontrollieren (Zielkontrolle, Dashboard) und Mitarbeiter/Zugänge in Teams und Niederlassungen
  verwalten. **Zielgruppe:** Ingenieurbüros jeder Größe. Einsatz (Pilot, Präsentation, Verkauf) noch offen.
- **Kern (immer aktiv):** Übersicht; Ziele (Jahresziele, Zielkontrolle); Projekte (Quartalsplan, Projektliste, Forecast;
  Reiter Projektdaten, Ort und Beteiligte, Phasen, Aufgaben, Honorar und Budget, Status und Leistungsstand, Rechnungen);
  Abwesenheiten und Freigaben (nur Abwesenheiten und Quartalsplan); Rechnungen und Offene Posten (Ist-Quelle für Umsatz
  und Zahlungseingang); Dashboard (ohne Kosten, Ergebnis, Zeit); Organisation, Mitarbeiter, Adressen; Rollen, Einrichtung.
- **Abgeschaltet** (Code und Daten bleiben): Zeiterfassung/Arbeitszeitprüfung, Kostenbuchung, Reisekosten, Projektstände/
  Meldungen/Projektcontrolling, **Honorarberechnung HOAI inkl. Nachträge** (das vereinbarte Honorar ist nach der
  Beauftragung fest), Angebotsbelege, Nachunternehmer/Eingangsrechnungen, Mahnwesen, GoBD-Export, Liquiditätsplan,
  Honorarstatistik/Berichte, Periodenabschluss, Kostenarten/Vorlagen und Kataloge, Messgrößen/Marker/Foto.
- **Umsetzung:** Modulkatalog `packages/domain/src/modules/modules.ts` (je Modul Menüpunkte, Projekt-Reiter, API-Pfade,
  modul-eigene Rechte); Schalter `PULSE_MODULES` je Installation (`mvp` Standard, `all`, oder Liste wie `time,travel`).
  API: `onRoute`-Hook in `app.ts` → 404 `module_disabled`; `authenticate()` lässt modul-eigene Rechte weg (damit auch
  aus Zählern und Freigabelisten); `/me` liefert `modules`. Web: `lib/modules.ts` (`useModule`, `enabledModules`),
  Menü/⌘K/Übersicht über `visibleGroups(perms, modules)`, Seiten abgeschalteter Module zeigen „Nicht verfügbar“.
  Bestehende Tests laufen mit `PULSE_MODULES=all` (`apps/api/vitest.config.ts`), der MVP-Satz hat eigene Tests
  (`apps/api/test/modules.test.ts`, `modules.test.ts` in domain, `navigation.test.ts`). Ein Schalter je Mandant
  (buchbare Module) ist möglich, aber noch nicht gebaut.
- Neue Funktionen eines abschaltbaren Bereichs: Menüpunkt, Reiter, API-Pfade und eigene Rechte im Modulkatalog eintragen.

## Betrieb ohne Demodaten (Entscheidungen 26.11.2026, freigegeben 26.11.2026)

- **Echte Webapp mit Server** (keine Einzeldatei): leerer Start, Ersteinrichtung im Browser, Passwort-Anmeldung, ein Server
  für API und Oberfläche; zuerst lokal, Docker-Dateien für einen Server später. Anleitung: [docs/betrieb.md](docs/betrieb.md).
- **Anmeldung** `AUTH_MODE=password` (Abweichung von 1.5.2, OIDC bleibt Option): Kennung = Login-Kürzel oder eindeutige
  E-Mail, Passwort ≥ 10 Zeichen (`zPassword`), Sperre 15 min nach 5 Fehlversuchen je Kennung/Adresse bzw. 20 je Adresse
  (`lib/login-throttle.ts`, im Speicher). Hash weiter in `user_account.dev_password_hash`. Eigenes Passwort `PUT /me/password`
  (Kontomenü), neu setzen durch `users.manage` `PUT /employees/:id/login/password`. Dev-Login nur `AUTH_MODE=dev`.
- **Ersteinrichtung** `POST /setup` nur mit `SETUP_TOKEN` und nur bei leerer Installation: `pulse_app` darf keine Mandanten
  anlegen, daher SECURITY-DEFINER-Funktionen `pulse_create_first_tenant()` / `pulse_setup_required()` (Migration 0045,
  verweigern sobald Mandant oder Nutzer existiert); Rest als pulse_app über `setupFirstTenant()` (packages/db/services/setup.ts,
  nutzt `initTenant()`): Firma, Grundausstattung, erster Zugang mit Rolle Geschäftsführung (Mandant) + Mitarbeiter-Datensatz.
- **Rollen zuweisen/beenden** (1.4, für „Zugänge verwalten“ nötig): `GET /access/members`, `POST /access/assignments`,
  `POST /access/assignments/:id/end` (gültig bis; vor Beginn = löschen); die letzte unbefristete Zuweisung mit `users.manage`
  bleibt. Oberfläche: Einstellungen → Rollen und Rechte (`einstellungen/rollen-zuweisen.tsx`).
- **Server:** `WEB_DIST` liefert die gebaute Oberfläche mit aus (`lib/web-static.ts`, SPA-Fallback), `HOST`, Sicherheits-Header;
  Zod-Meldungen deutsch, 400 nennt den ersten Grund. Produktion sperrt Dev-Login, Demo-Seed, `db:reset` und Standard-Secret.
  `ENV_FILE` wählt eine andere Env-Datei (z. B. `.env.live`).
- **Lokale Live-Instanz:** Datenbank `pulse_mvp_live`, `.env.live` (nicht eingecheckt, enthält `SETUP_TOKEN`), Port 3300,
  `pnpm build`, `pnpm live:migrate`, `pnpm live:start`, Preview `live`. **Server:** `Dockerfile`, `deploy/` (Compose mit
  PostgreSQL 18, App, Caddy/HTTPS; `postgres-init.sh` mit eigenen Passwörtern) – noch nicht mit Docker erprobt.
- Tests: `apps/api/test/setup.test.ts` läuft als letzte Datei und leert dafür die Testdatenbank (Benutzer-Trigger kurz aus).

Verbindliche Fachspezifikation: [Controlling-Software für Planungsbüros – Funktionsbeschreibung.md](Controlling-Software%20für%20Planungsbüros%20–%20Funktionsbeschreibung.md)
(im Auftrag „Funktionsbeschreibung.md“ genannt). Kapitelnummern (z. B. `8.1`) sind die Referenz in Code-Kommentaren,
Commit-Messages, Testnamen und Doku. Datenmodell: [docs/datamodel.md](docs/datamodel.md).

Bei Widersprüchen oder Lücken in der Spezifikation: **nachfragen, nicht raten.**
„Offene Punkte für eine spätere Ausbaustufe“ werden nicht umgesetzt, aber auch nicht verbaut.

## Architektur

pnpm-Monorepo:

| Paket | Inhalt |
| --- | --- |
| `apps/web` | React + TypeScript, Vite-SPA, TanStack Router + Query, Tailwind, shadcn/ui. UI komplett Deutsch (11.1) |
| `apps/api` | Node + TypeScript, Fastify, REST, Zod-Validierung, Auth (OIDC; lokal Dev-Login) |
| `packages/domain` | **reine** Rechenlogik (Kap. 3 und 8, Pausen/ArbZG 6.1, Versionierung). Keine DB, kein I/O, keine Uhrzeit-Abfragen (Stichtag wird übergeben) |
| `packages/db` | Drizzle-Schema, Migrationen, RLS-Policies, Seed (Demo-Mandant 1.1) |

Lokale Umgebung: Docker Compose (PostgreSQL). Zielarchitektur siehe 11.4.

## Grundregeln (nicht verhandelbar)

1. **Mandantentrennung (1.5.1):** Jede mandantenbezogene Tabelle hat `tenant_id` + RLS-Policy (`ENABLE` und `FORCE`).
   Die API setzt den Mandanten je Request transaktionslokal (`set_config('app.tenant_id', …, true)`).
   Ohne gesetzten Mandanten liefert jede Abfrage 0 Zeilen. Die App verbindet sich mit einer Rolle ohne `BYPASSRLS`,
   die nicht Eigentümerin der Tabellen ist. Tests in `packages/db` prüfen das für **jede** Mandantentabelle.
2. **Versionierung „gültig ab“** (Team, Projektleiter, Teamleiter, Beschäftigungszeitraum, Gehalt, Stundensätze):
   Änderungen erzeugen eine neue Version, sie ändern nie die Vergangenheit. Abfragen „Wert am Tag X“ laufen über
   Domain-Funktionen (`valueAt`), nicht über ad-hoc-SQL.
3. **Geld:** Integer-Cent (`bigint` in der DB, `number`-Ganzzahl bzw. `Decimal` in Rechnungen). Nie Float.
   Zwischenrechnungen mit `decimal.js`, Rundung kaufmännisch (half-up) auf Cent erst am definierten Rundungspunkt.
   **Vorzeichen (2.2): Kosten negativ, Erlöse positiv.**
4. **Zeiten:** Integer-Minuten. Stundensätze in Cent je Stunde. Prozente/FTE als `numeric` in der DB, `Decimal` im Code.
5. **Rechenlogik nur in `packages/domain`** als reine Funktionen mit Unit-Tests. Pflicht-Testfälle aus der Spezifikation:
   Stundensatz 55,71 €/h (8.1), Ziel-FTE 7,2 / 4,8 und Teamziele 1.152.000 € / 768.000 € (3.1.3).
6. **Rechte (1.4):** ein Rollenmodell (Rolle = Bündel von Einzelrechten, gilt für Geltungsbereich Mandant / OE / Team /
   Projekt). Prüfung **serverseitig** in der API; das Frontend blendet nur aus.

## Konventionen

- Sprache: UI-Texte, Fachbegriffe in Doku Deutsch; Code-Bezeichner Englisch (Glossar in docs/datamodel.md §0.6).
- IDs: UUID v7. Fremdschlüssel innerhalb eines Mandanten zusammengesetzt `(tenant_id, id)`, damit keine
  mandantenübergreifenden Verweise möglich sind.
- Datumswerte ohne Uhrzeit als `date`; Zeitstempel `timestamptz`. Monate als `date` (1. des Monats).
- API: REST unter `/api/v1`, Request/Response-Schemas mit Zod, gemeinsame Typen über `packages/domain` bzw. Schemas.
- Schriften: Inter (Text), JetBrains Mono (Zahlen, Beträge, Stunden, Projektnummern), `tabular-nums`.
- Commits: `<bereich>: <was> (Kap. x.y)`, z. B. `domain: Projektstundensatz (Kap. 8.1)`.
- Tests: `describe('8.1 Interner Projektstundensatz', …)` – Kapitelnummer im Testnamen.

## Befehle

Erstmalig: `cp .env.example .env`, `pnpm install`, `pnpm db:up`, `pnpm db:reset`.

| Befehl | Zweck |
| --- | --- |
| `pnpm db:up` / `pnpm db:down` | PostgreSQL 18 per Docker Compose (Rollen + DBs `pulse_mvp`, `pulse_mvp_test` aus `infra/postgres-init.sql`) |
| `pnpm db:reset` | lokale DB neu: Schema löschen, migrieren, Demo-Seed (nur localhost) |
| `pnpm db:migrate` / `pnpm db:seed` | Migrationen anwenden (+ Rechtekatalog synchronisieren) / Demo-Mandanten neu anlegen |
| `pnpm build` / `pnpm start` | Oberfläche bauen / Server starten (mit `WEB_DIST` liefert er die Oberfläche mit aus) |
| `pnpm live:migrate` / `pnpm live:start` | lokale Live-Instanz ohne Demodaten (`.env.live`, `pulse_mvp_live`, :3300), siehe docs/betrieb.md |
| `pnpm db:generate` | Migration aus dem Drizzle-Schema erzeugen; RLS für neue Mandantentabellen per `select pulse_enable_tenant_rls('…')` in einer `--custom`-Migration |
| `pnpm dev` | API (:3101, `tsx watch`) und Web (:5273, Vite mit Proxy `/api`) |
| `pnpm test` | alle Tests; db/api setzen `pulse_mvp_test` vor jedem Lauf neu auf |
| `pnpm lint` / `pnpm typecheck` / `pnpm build` | ESLint (0 Warnungen), tsc, Vite-Build |

Demo-Login (Dev): Kürzel MH (Geschäftsführung, 2 Firmen), TW (Teamleiter Team Hochbau), SK (Teamleiterin OE Leipzig),
JN (Mitarbeiter, Projektleiter 2026-002), EH (Verwaltung) – Passwort `demo`.

Umgebung auf diesem Mac: Node liegt unter `~/.local/node` (kein systemweites Node). Vor Befehlen
`export PATH=~/.local/node/bin:$PATH`. pnpm kommt über Corepack (`packageManager` in package.json).
Docker ist noch nicht installiert (Stand 24.11.2026); bis dahin lief zur Prüfung ein temporäres PostgreSQL 18
(`embedded-postgres`) außerhalb des Repos auf Port 5432. Preview-Server: `.claude/launch.json` (`api` :3101, `web` :5273, `demo-html` :8865).
Das MVP nutzt denselben PostgreSQL-Server und dieselben Rollen wie das Original, aber nur die Datenbanken `pulse_mvp`
und `pulse_mvp_test`; die Datenbanken `pulse`/`pulse_test` des Originals nie anfassen.

## Hinweise für die Umsetzung

- Neue Mandantentabelle: `tenant_id` + `unique(tenant_id, id)` + zusammengesetzte FKs; in der Migration
  `pulse_enable_tenant_rls('tabelle')` (RLS + FORCE + Policy + Audit- und touch-Trigger). Der Katalogtest in
  `packages/db/test/rls.test.ts` schlägt fehl, wenn das vergessen wird.
- API-Handler greifen nur über `req.auth.db(tx => …)` auf Mandantendaten zu und prüfen Rechte mit
  `req.auth.require(code, target)` bzw. `requireAnywhere(code)`.
- Drizzle verpackt DB-Fehler („Failed query …“); die PostgreSQL-Meldung steht in `error.cause`.
- Phase-2-Entscheidungen (24.11.2026): OE eines Mitarbeiters ergibt sich aus dem Team „gültig ab“; Lohnkosten und
  interne Sätze nur mit „Stammdaten pflegen“ (externe Sätze zusätzlich mit „Honorare sehen“); Feiertagsregionen =
  Bundesländer mit Mehrheitsregel; Einrichtung minimal (Firmendaten, Bank, Firmenstandard, halbe Feiertage).
- Versionierte Bereiche: `apps/api/src/lib/periods.ts` (anhängen, beenden, nur künftige letzte Version löschen);
  Teamleiter-Rechte werden in `context.ts` aus `team_leader_assignment` abgeleitet.
- Phase-3-Entscheidungen (24.11.2026): nach der Beauftragung ändert sich das Honorar nur über Nachträge
  (`order_intake` kind `addendum` + `order_intake_line`); Zielmarge Vorgabe 20 % (Mandant, GF), je Team und Projekt
  änderbar mit dem Recht `budget.margin` (GF mandantenweit, Teamleiter für ihr Team, nicht Projektleiter);
  Mehrfachaktion „Verschieben“ = Projektleiterwechsel und Statuswechsel; Teamleiter muss Teammitglied sein.
- Projektleiter-Rechte werden wie Teamleiter-Rechte aus der Zuordnung abgeleitet (`derivedGrants` in `context.ts`).
  Team/OE eines Projekts immer über `projectPlacement()` zum Stichtag, nie gespeichert.
- Neue Einzelrechte für vorbelegte Rollen ergänzt `syncSystemRoles()` beim Migrieren (entfernt nie etwas).
- Phase-3-Nacharbeit: Planstunden auf ganze Stunden abgerundet; Recht `project.create` (Verwaltung mandantenweit,
  GF, Teamleiter für ihr Team); vorbelegte Rolle „Verwaltung“ (`administration`, auch `costs.book`).
- Phase-4-Entscheidungen (24.11.2026): buchbar sind alle Projekte außer abgelehnt/abgeschlossen/ruht (plus
  Projektregel und Phasen-Spalte „Aktiv“); eigene Zeiten höchstens 2 Tage rückwirkend (Option
  `own_entry_edit_days`), sonst Teamleiter/GF mit `time.correct` bis zur Freigabe; Einreichen mit Lücken/Hinweisen nach
  Bestätigung, nur Stufe „Speichern verhindern“ blockiert; Mail-Erinnerungen später (Prüfung schon da).
- Feiertage und genehmigte Abwesenheiten bucht `syncGeneratedEntries()` (packages/db/services) beim Lesen eines Monats
  und bei Genehmigung/Storno nach; freigegebene Monate bleiben unverändert. Hauptbuch `posting` entsteht aus Kosten-
  buchungen (`syncCostBookingPostings`) und Gehältern (`syncSalaryPostings`, bis zum laufenden Monat).
- In Transaktionen keine parallelen Abfragen (`Promise.all`) – stattdessen `inSeries()` aus `@pulse/db` (pg@9).
- Phase-5-Entscheidungen (24.11.2026): Projektstunden von Overhead-Mitarbeitern werden nicht bewertet (zählen aber als Ist
  und in ΣP); K_Sach nur aus Büro-Kostenstellen (OE); „Leistung nicht abgerechnet“ ab Phase 7; Verwaltung gibt
  Stundenzettel frei (auch die der Teamleiter; Rolle `administration` hat `time.view` + `timesheet.approve`).
- Rechenkern: `packages/domain/src/core` (rates.ts: `projectHourlyRate`, `RateBook`, `valueEntry`; kpis.ts: `projectKpis`,
  `phaseWarnings`, `hoursTrafficLight`, `closingChecks`). Daten dazu lädt `apps/api/src/lib/core.ts` (`loadCore`), Kennzahlen je
  Projekt/Phase `lib/portfolio.ts` (`loadPortfolio`, `syncWarnings`). Sätze und Bewertung werden nicht gespeichert, sondern beim
  Lesen gerechnet; Warnungen (`project_warning`) werden beim Lesen von Projektständen/Meldungen abgeglichen.
- Phase-6-Entscheidungen (24.11.2026): Umsatz/Zahlung/Cashflow bis Phase 7 mit Ist 0 („ab Phase 7“); Akquisebedarf aus
  Auftragsreserve zeitanteilig bis Projektende (Forecast geht vor); Einzelkosten = Projektstunden × Mitarbeiterkostensatz;
  Ampel Zielkontrolle grün ≥ 0 %, rot < −10 %. Ziele: `apps/api/src/lib/targets.ts` (`syncTeamTargets` hält Monate fest),
  Bürokennzahlen `lib/office.ts`, Routen `routes/targets.ts`.
- Phase-7-Entscheidungen (24.11.2026): Abschläge kumuliert (Leistungsstand je Phase − bisher abgerechnet); Belege als
  Druckansicht (Browser „als PDF speichern“), E-Rechnung in Phase 8; Freigabe Teamleiter (Team) und Verwaltung, ab 50.000 €
  netto nur GF (Recht `invoice_out.approve_large`), nie der Ersteller; Zahlungen/Mahnungen Verwaltung und GF.
  GoBD-Sperre per Trigger (`invoice_locked`, `dunning_locked`); Nummer, Rechnungsdatum und Erlösbuchung erst bei Freigabe
  (`nextInvoiceNumber`, `syncInvoicePostings` in packages/db/services/invoices.ts). Offene Posten werden gerechnet
  (`loadInvoiceStates` in apps/api/src/lib/billing.ts). Mahnen nur mit Kontostand der letzten 7 Tage.
- Nach Phase 7 entschieden (24.11.2026):
  - **Regel Basiszinssatz:** Die Verwaltung pflegt den Basiszinssatz (§ 247 BGB) jedes Halbjahr zum 1.1. und 1.7.
    (Tabelle `interest_base_rate` je Mandant, Seite Mahnwesen, Recht `payments.manage`). Fehlt der Satz für das laufende
    Halbjahr, zeigt das Mahnwesen einen Hinweis und Mahnungen mit Verzugszinsen werden abgelehnt (`base_rate_missing`);
    Zahlungserinnerungen bleiben möglich. Die globale Vorlage `base_interest_rate` liefert nur Startwerte für neue Mandanten.
  - Umsatzsteuersatz je Projekt (`project.vat_rate_pct`, Standard 19 %) für neue Rechnungen und Forecast im Liquiditätsplan;
    je Rechnung im Entwurf weiterhin änderbar.
  - Zahlungserinnerung ohne Gebühren und Zinsen nach 5 Tagen Zahlungsverzug; Zinsen und 40-€-Pauschale ab der 1. Mahnung.
- Phase 8 / Punkt 2 Honorarmodul (24.11.2026): alle Leistungsbilder der HOAI 2021 (Teile 2–4 und Anlage 1, Tafeln aus
  hoai.de) plus Pauschal-, Zeithonorar, Besondere Leistungen, Nebenkosten; Rechnung in `packages/domain/src/fees`, API
  `apps/api/src/routes/fees.ts`, Reiter „Honorarberechnung“ im Projekt, Angebotsbeleg `/projekte/$projectId/angebot/$calcId`.
  Anrechenbare Kosten aus der Kostenermittlung DIN 276 (Kostenberechnung vor -schätzung, § 6; Gebäude § 33 Abs. 2).
  Honorarzuordnung „keine“ oder „automatisch“ (je Honorarposition eine Phase, `phase.fee_key`), nach Beauftragung nur
  als Nachtrag. Leistungsstand = Fortschritt (5.5), monatlich vom PL; fehlt er nach dem 5. für den Vormonat, Meldung
  `performance_missing` an den PL. Rechnung auch aus dem Projekt (Reiter „Status und Leistungsstand“, „Rechnungen“).
- Phase 8 / Punkt 4 Nachunternehmer, Scope (24.11.2026): Eingangsrechnungen manuell gegen die Auftragspositionen plus
  Original als PDF (XRechnung/ZUGFeRD erst mit dem Punkt E-Rechnung); Freigabe PL, ab einstellbarer Grenze (Start
  50.000 € netto, Mandantenoption) zusätzlich GF, nie der Erfasser; Auftragspositionen je Phase setzen den NU-Wert der
  Budgetierung automatisch (dann an der Phase gesperrt, ohne Positionen weiter von Hand); Dokumente in der Datenbank
  (bis 10 MB je Datei, Mandant + RLS, Originale nach Freigabe nicht löschbar).
  Umsetzung: API `apps/api/src/routes/subcontracts.ts`, Logik `packages/domain/src/subcontracts`, Dienste
  `syncPhaseSubcontractCents`/`syncIncomingInvoicePostings` (packages/db/services/subcontracts.ts). Neue Rechte
  `subcontract.manage` (PL, TL, Verwaltung, GF) und `invoice_in.approve_large` (GF); `invoice_in.approve` für PL und TL.
  Positionen auch aus „Angebot liegt vor“ zählen im Budget (stornierte nicht); Freigabe bucht Kosten 2998 zum
  Rechnungsdatum; „bezahlt“ von Hand (Verwaltung) bis zum CAMT-Import. Seiten: Projektreiter „Nachunternehmer“,
  Projekte → Nachunternehmer (Auftragsübersicht), Abrechnung → Eingangsrechnungen (Zähler).
- Spezifikation aktualisiert am 25.11.2026 (Kapitelstruktur unverändert; Ausbau 2.3/2.4, 4.2, 4.3, 5.1.2, 5.5, 7.1–7.5,
  9.3/9.5). Entscheidungen dazu:
  - **Nachträge (4.3):** neues Modell – Nachtrag = eigener Ansatz der Art „Nachtrag“ mit Nummer `<Projektnummer>-N01`,
    eigenen Phasen, Rechnungen und Zuordnung; bestehende Nachträge (`order_intake` kind `addendum`) werden migriert.
  - **Tafelwerke** (HOAI 2013, AHO, Siemon, RifT/Flemming, BDVI/VSB/AKBW) und „Anlage Teilleistungsbewertung“
    liefert der Nutzer; **mit der Umsetzung des Spec-Updates warten, bis die Unterlagen da sind.** Keine Werte erfinden.
  - Reihenfolge: erst das Spec-Update in freigegebenen Stufen, danach Punkt 5 (Reisekosten) und 7 (Periodenabschluss).
  - Mailversand, Word-Ausgabe und Vorlageneditor später (bis dahin Druckansicht/PDF).
  - Unterlagen 25.11.2026: Anleitung Honorarmodul und Teilleistungsbewertung Siemon in `docs/honorar/` (Tafeln = HOAI 2021
    der App, Zelle für Zelle geprüft; Teilleistungen je LPH = HOAI-Anteile). Testvektoren T1–T16 der Anleitung gehören in
    die Unit-Tests; Umbauzuschlag als eigene Zeile auf die LPH-Summe (T11), Summen aus gerundeten Positionen (6.9 A).
  - **Nur HOAI 2021** als Grundlage (keine HOAI 2013, keine Umwandlung 2013↔2021; Altverträge über freie Leistungsbilder).
  - **AHO (Hefte 9, 11, 15, 17, 40) und BDVI/VSB/AKBW:** als eigene Regelwerke mit Leistungsbildern/Phasen anlegen; Tafeln
    und Prozentsätze pflegt das Büro (Tafeleditor je Mandant, 2.4). Keine Werte aus dem Gedächtnis. Heft 3/23 ≙ HOAI.
  - **DIN 276:** Nutzer liefert DIN 276 (12/2018) als CSV und will diese Fassung (Hinweis: HOAI 2021 § 4 verweist auf
    12/2008). Tafeln außerhalb der HOAI-Tafel (RifT/Flemming/Siemon) liefert der Nutzer ebenfalls als CSV.
  - Stufen: 1 Abrechnungskorrekturen + Nachträge, 2 Honorarkern nach Anleitung, 3 Belege, 4 Stammdaten/Auswertungen;
    CSV-Dateien geliefert 25.11.2026 (`docs/honorar/`): RifT-Tafeln §§ 35/40/44/48/52/56 schließen exakt an das HOAI-Tafelende
    an; DIN 276 (2018) mit 326 Kostengruppen in 3 Ebenen. Beides kommt in Stufe 2.
  - Stufe 1 (Entscheidungen 25.11.2026): Nachtrag-Phasen („N01 – LPH 3“) entstehen erst bei Beauftragung des Nachtrags;
    Rechnungen gehören je zum Hauptvertrag oder zu einem Nachtrag (eigene kumulative Folge und eigener Einbehalt).
  - Stufe 1 umgesetzt und freigegeben (25.11.2026): Nachtrag = `fee_calculation` kind `addendum` (Nummer `<Projekt>-N01`, Status
    draft/sent/commissioned/rejected/withdrawn, Grund, Angebots-/Annahmedatum; nicht löschbar). Beauftragung legt Phasen mit
    `phase.addendum_id` und Kürzel „N01-LP3“ an und bucht `order_intake` (kind addendum, `addendum_id`). Hauptvertrag nach
    Beauftragung unveränderlich (`addendum_required`). Rechnungen mit `invoice.addendum_id` (null = Hauptvertrag),
    Einbehalt nach `retention_mode` (none/cumulative/invoice/flat) als Differenz, Schlussrechnung löst auf; offene Posten
    = Zahlbetrag. `invoice.recipient` = Empfänger bei Freigabe. Nummern nach `tenant_options.invoice_number_pattern`
    ({JJJJ} {JJ} {MM} {OE} {N…}), optional je OE (`org_unit.short_code`); Zahlungsziel-Standard 14 Tage.
    Alt-Nachträge stellt `convertLegacyAddenda()` beim Migrieren um. Umbauzuschlag/Zu-Abschlag eigene Zeilen.
  - Stufe 2 (Entscheidungen 25.11.2026), aufgeteilt in **2a** (Rechenkern nach Anleitung, Daten RifT/DIN 276/Teilleistungen/
    Objektlisten, Modus Angebot/Rechnung, Leistungsstand je Teilleistung, neue Oberfläche mit Live-Vorschau) und **2b**
    (Tafeleditor je Mandant mit Zurücksetzen, AHO/BDVI/VSB/AKBW-Regelwerke, Leistungstext-Vorlagen); Freigabe je Teil.
    „Erbracht“ hat **eine Quelle**: den Leistungsstand im Projekt (je Phase, bei Untergliederung je Teilleistung, 5.5).
    Kostenermittlungen sind **Quellen je Projekt** (DIN 276:2018 bis Ebene 3, eigene Untergruppen als Ebene 4); jedes
    Leistungsbild verknüpft eine Quelle mit eigener Anrechenbarkeit je KG, mvB und „Technik selbst geplant“.
    Honorarzone frei, nach Punkten oder nach **Objektliste** (HOAI 2021 Anlagen 10–15, von hoai.de).
  - Stufe 2a umgesetzt und freigegeben (25.11.2026): Rechenkern `packages/domain/src/fees/hoai-core.ts`
    (`computeFees`, `buildFeeInputs`, `mapCoreLines`; Tests T1–T16 in `hoai-core.test.ts`), Daten in `fees/data/`
    (aus `docs/honorar` erzeugt, nicht von Hand ändern). Inhalt eines Ansatzes per `PUT /fee-calculations/:id/content`
    (Leistungsbilder + Positionen mit Client-IDs, UUID v7); Positionsschlüssel `<LB-ID>:LP3`, `item:<ID>`, Phase-`fee_key`
    `<Ansatz>:<Schlüssel>`. Oberfläche `projekt-honorar.tsx` + `fee-editor.tsx` rechnet live mit demselben Kern und
    speichert automatisch; Modus Rechnung nutzt die erbrachten Anteile aus dem Leistungsstand. Leistungsstand je
    Teilleistung: `progress_entry.items` (`lib/teilleistungen.ts`, `GET /projects/:id/progress-structure`).
  - Stufe 2b (Entscheidungen 26.11.2026): Bürotafeln **„Entwurf live, Auftrag fest“** (Snapshot `fee_calculation.catalog_snapshot`
    beim Beauftragen von Hauptvertrag/Nachtrag); weitere Regelwerke als **Gerüst „bitte prüfen“** ohne Werte; mitgelieferte
    Leistungstexte = Besondere Leistungen HOAI 2021 Anl. 9–15 (hoai.de, teils verdichtet, `docs/honorar/besondere_leistungen_hoai2021.json`)
    + Nebenkosten § 14; Teilleistungsbewertung **je Büro und je Ansatz** (`phases[].tlPct`).
  - Stufe 2b umgesetzt und freigegeben (26.11.2026): Kataloge `packages/domain/src/fees/catalog.ts` (`resolveProfile`,
    `mergeCatalog`, `catalogSnapshot`, `RULE_SET_SCAFFOLD`); `computeFees({ catalog })`. Tabellen `fee_catalog_override`
    (table/rift/teilleistungen), `fee_rule_set`, `fee_rule_profile`, `fee_text_template`; Gerüst per `ensureFeeRuleSets()`.
    API `routes/fee-catalog.ts` (lesen `fee.view`/`master.edit`, ändern `master.edit`), `lib/fee-catalog.ts`
    (`loadFeeCatalog`, `catalogFor`, `freezeCalculations`). Oberfläche: Stammdaten → Vorlagen und Kataloge (Reiter Honorartafeln,
    Teilleistungen, Regelwerke, Leistungstexte; `honorar-kataloge.tsx`), im Honorar-Editor „Aus Vorlage …“ (`fee-templates.tsx`).
  - Stufe 3 (Entscheidungen 26.11.2026), aufgeteilt in **3a** (Angebotsbelege 4.2.3) und **3b** (Rechnungserweiterungen 7.1,
    Zahlungsstatus/Mahnnummern 7.3/7.4, GDPdU-Export und Verfahrensdokumentation 7.5); Freigabe je Teil.
    Angebot = **eigener Beleg je Ansatz mit Versionen**: „versendet“ vergibt die Nummer (eigenes Muster) und friert Berechnung,
    Empfänger und Kopf ein (GoBD); Korrekturauftrag = neue Version; bei Nachträgen folgt der Nachtrag-Status dem Angebot.
    **Zahlungsausfall mindert den Erlös** der Phasen (wie eine Gutschrift). **USt-Sätze** als zentrale Tabelle „gültig ab“
    mit 3b, zunächst nur Deutschland (19/7 %, 16/5 % 1.7.–31.12.2020); weitere Länder mit Stufe 4.
  - Stufe 3a umgesetzt und freigegeben (26.11.2026): Tabelle `offer` (Version, Nummer, Status draft/sent/done/closed,
    Ergebnis commissioned/rejected/correction, Kopf, Snapshot `content`/`recipient`/`issuer`, GoBD-Trigger `offer_lock`); Nummern
    `nextOfferNumber` (Muster `tenant_options.offer_number_pattern`, Bindefrist `offer_valid_days` 30). API `routes/offers.ts`
    (nutzt `offerPayload`, `changeAddendumStatus` aus fees.ts und `changeStatus` aus projects.ts). Oberfläche: Honorar-Reiter
    „Angebote“, Beleg `/projekte/$projectId/angebote/$offerId` (`angebot-beleg.tsx`, Dokument `OfferDocument` in angebot-druck.tsx),
    Übersicht Projekte → Angebote (`angebote.tsx`). Abgelehntes Hauptvertrag-Angebot ändert den Projektstatus nicht.
  - Stufe 3b (Entscheidungen 26.11.2026): **Brutto-Zu-/Abschläge ändern nur den Zahlbetrag** (Umsatz und USt bleiben);
    **manuelle Rechnung** mit externer Nummer und Datum, Vier-Augen-Freigabe wie alle Rechnungen; **GDPdU-DTD liefert der
    Nutzer** (bis dahin verweist index.xml nur per Dateinamen darauf).
  - Stufe 3b umgesetzt und freigegeben (26.11.2026): USt-Tabelle `vat_rate` (global, DE) + `project.vat_mode`; Rechnung mit
    Leistungszeitraum (`service_from`/`service_until`), `vat_manual`, Nachversteuerung `vat_adjustment_cents` (nur bei gesetzlicher
    Satzänderung derselben Art), `gross_adjustment_cents`, `pass_through_cents` (Tabelle `pass_through_item`), `is_manual`/
    `external_number`, `dunning_days`, Inkasso `collection_since`; Teilstorno = Rechnungsart `partial_cancellation`; Zahlungsausfall
    `invoice_write_off` (mindert Erlös in `syncInvoicePostings`); Zahlung mit `receipt_no`/Bemerkungen; Mahnnummer `dunning.number`
    (`nextDunningNumber`, gemeinsame Mahnung je Ansatz); Rechnungsstatus `documentStatus()` (domain). GDPdU-Export und
    Verfahrensdokumentation `routes/gobd.ts` (ZIP ohne Abhängigkeit `lib/zip.ts`; DTD in `apps/api/assets/`), Seite Abrechnung →
    „GoBD und Export“. Ansatz-Option `carry_open_items` (offene Beträge aus Vorrechnungen erneut ausweisen).
  - Stufe 4 (Entscheidungen 26.11.2026), aufgeteilt in **4a** (Adressen 2.3: Rollen je Projekt, gespeicherte Filter,
    Gruppieren, Dublettenbereinigung, CSV-Import/-Export) und **4b** (Projektstände mit Hauptvertrag/Nachträgen/offenen
    Nachträgen 9.3, Honorarstatistik 9.5, USt-Sätze weiterer Länder); Freigabe je Teil. **Rechnungsempfänger** je Projekt
    ist auch Schuldner (neue Rechnungen, offene Posten, Mahnung, Zahlungsziel). **Gespeicherte Filter** nur in der
    Adressliste, persönlich. **USt Polen** 23/8/5 % ab 1.1.2011 mitliefern, als „bitte prüfen“ gekennzeichnet.
  - Stufe 4b (Entscheidungen 26.11.2026): **USt-Land** = Sitzland des Mandanten, je Projekt umstellbar (Reverse Charge weiter
    „0 %“); **Honorarstatistik** zählt Hauptvertrag (zugeordnete Ansätze) und beauftragte Nachträge beauftragter Projekte,
    erbracht = Leistungsstand, Filter Status/Jahr der Beauftragung/Team/OE, Angebote wahlweise; **offene Nachträge** =
    versendetes Nachtragsangebot ohne Entscheidung (Betrag aus dem Angebotsbeleg).
  - Stufe 4b umgesetzt und freigegeben (26.11.2026): USt je Land (`lib/vat.ts`: `loadVatRates`, `projectVat`; domain
    `vatCountryOf`, `vatModesFor`, Art `reduced2`), Reiter Stammdaten → Vorlagen „Umsatzsteuer“; Projektstände mit
    `mainOrderCents`/`addendaOrderCents`/`openAddendaCents` (lib/portfolio.ts); Honorarstatistik Seite Auswertung →
    Honorarstatistik (`honorarstatistik.tsx`). Projekte ohne Honorarberechnung (Honorar nur an den Phasen) fehlen in der Statistik.
  - Stufe 4a umgesetzt und freigegeben (26.11.2026): Tabellen `project_address_role`, `saved_filter`, `address_duplicate_ignore`;
    Logik `packages/domain/src/master/addresses.ts` (Rollen, `duplicateGroups`, `mergeAddressFields`, CSV); API `routes/addresses.ts`;
    Schuldner je Projekt `debtorByProject()` (lib/billing.ts) für neue Rechnungen und Zahlungsziel (lib/targets.ts). Oberfläche:
    Adressen (Gruppieren, Status, gespeicherte Filter, Export, Import, Dubletten; `adressen-tools.tsx`), Projektreiter „Ort und
    Beteiligte“ (`projekt-beteiligte.tsx`). Adressliste zeigt standardmäßig nur aktive Adressen.
- Phase 8 / Punkt 5 Reisekosten (Entscheidungen 26.11.2026), aufgeteilt in **5a** (Erfassung aller Arten, Fahrzeugstamm,
  Länderliste mit Pauschalen, Verpflegungspauschale automatisch, Belege, Einreichen/Freigabe, Buchung bei Freigabe, Zähler)
  und **5b** (Erstattung mit Export und Abrechnungsbeleg, Übernahme in Rechnungs-Nebenkosten, Verwaltungsliste/Druck).
  **Pauschalen:** Inland mitliefern (14/28 €, Übernachtung 20 €, Kürzung Frühstück 20 %, Mittag/Abend je 40 % der
  Tagespauschale, „bitte prüfen“); Auslandssätze pflegt die Verwaltung je Land und Jahr (CSV-Import der BMF-Tabelle).
  **Export:** DATEV-Buchungsstapel (EXTF) mit einstellbaren Konten + Lohn-CSV (Personalnummer, einstellbare Lohnart,
  steuerfrei/-pflichtig getrennt). **Firmenwagen:** km × Fahrzeugsatz als Fahrzeugkosten (2300) aufs Projekt, gleiche
  Entlastung der OE, keine Erstattung.
  Punkt 5a umgesetzt und freigegeben (26.11.2026): Tabellen `vehicle`, `travel_rate`, `travel_report`, `travel_item`
  (Migrationen 0036/0037), Logik `packages/domain/src/travel/travel.ts` (`perDiemDays`, `perDiemAmount`, `travelItemAmounts`,
  `travelPostings`, `parseTravelRateCsv`), API `routes/travel.ts` (Belege über `/documents` mit owner `travel_item`), Zähler in
  `/counters` (freigaben). Seiten: Erfassung → Reisekosten (`reisekosten.tsx`, Detail `/erfassung/reisekosten/$reportId`),
  Freigaben (Abschnitt Reisekosten), Stammdaten → Vorlagen „Fahrzeuge“/„Länderliste“ (`reisekosten-stamm.tsx`).
  Vereinfachungen: ein Zielland je Reise (Satz für alle Tage), mehrtägig = mit Übernachtung, keine Dreimonatsfrist.
- Punkt 5b (Entscheidungen 26.11.2026): **DATEV-Konten leer**, das Büro pflegt Berater-/Mandantennummer, Sachkontenlänge,
  Aufwandskonto je Reisekostenart und Gegenkonto (Export erst, wenn vollständig). **Lohn-CSV:** steuerfrei bis zu den
  gesetzlichen Sätzen; steuerpflichtig nur der Teil eines Kilometersatzes über 0,30 €. **„Erstattet“** bestätigt die Verwaltung
  separat mit Datum; der Export markiert nur „exportiert“ (gegen Doppelexport).
  Punkt 5b umgesetzt und freigegeben (26.11.2026): Recht `travel.manage` (Verwaltung, GF); `travel_report.exported_at/
  export_kind/exported_by`, `travel_item.invoice_id`, `invoice_line.travel_item_id`, `tenant_options.travel_export` (Migration 0038).
  Domain `travel/export.ts` (`taxSplit`, `payrollCsv`, `datevBuchungsstapel` EXTF 700/21, `toLatin1`, `travelExportErrors`); API
  `/travel/admin`, `/travel/export-settings`, `/travel/export`, `/travel/reimburse`, `/travel/receipts`; Rechnung übernimmt
  weiterberechenbare Reisekosten als Nebenkosten netto (`billableTravelItems`, `travelItemIds`, Storno gibt sie frei).
  Seiten: Erfassung → Reisekosten verwalten (`reisekosten-verwaltung.tsx`), Belege `/erfassung/reisekosten/belege?ids=`.
  DATEV-Format vor dem ersten produktiven Import mit dem Steuerberater testen.
- Phase 8 / Punkt 7 Periodenabschluss (Entscheidungen 26.11.2026), aufgeteilt in **7a** (Monatsabschluss: Überstunden
  festschreiben, einzeln/gesammelt, fehlende Freigaben je Team, erneuter Abschluss; Quartalszyklus-Schnellcheck) und **7b**
  (Jahresabschluss: Urlaubsabrechnung, Zielfreigabe als Schritt, Wirtschaftsjahr sperren). **Lohnjournal-Prüfung** entfällt
  bis zum Lohnjournal-Import (Hinweis). **Überstundenkonto** = festgeschriebene Monate + manuelle Buchungen (Startsaldo,
  Auszahlung, Korrektur) mit Datum und Grund. **Resturlaub:** Vorschlag voller Übertrag, Verfall zu einstellbarem Datum
  (Standard 31.03.), je Mitarbeiter übertragen/verfallen/vergütet änderbar, dann festschreiben.
  Punkt 7a umgesetzt und freigegeben (26.11.2026): Tabellen `overtime_month` (festgeschriebene Soll/Ist/Überstunden je
  Monat) und `overtime_adjustment` (opening/payout/correction, Grund Pflicht), Migrationen 0039/0040; Domain
  `closing/closing.ts` (`overtimeLedger`, `closeState`, `plannedBookingExpired`); API `routes/closing.ts` (`/closing/month`
  GET/POST einzeln oder Sammel, `/closing/overtime/:id`, `/closing/quarter-check`; `monthFigures()` rechnet wie die
  Monatsansicht der Zeiterfassung). Seiten Abschluss → Monatsabschluss, Quartalszyklus (`abschluss/monatsabschluss.tsx`).
  Recht `closing.manage` hat bisher nur die Geschäftsführung.
  Punkt 7b (Entscheidungen 26.11.2026): **Wirtschaftsjahr sperren** zeigt offene Punkte als Hinweise; sperren trotzdem
  möglich mit Begründung. **Entsperren** nur durch die Geschäftsführung mit Pflicht-Begründung, nur das zuletzt gesperrte Jahr.
  Punkt 7b umgesetzt und freigegeben (26.11.2026): Tabelle `vacation_settlement` (Anspruch, Übertrag, davon verfallen,
  genommen, Sonderurlaub, Rest = übertragen + verfallen + vergütet, Verfall des Übertrags), `fiscal_year` mit Sperr-/Entsperr-
  angaben, `tenant_options.vacation_carry_expiry` (Standard 03-31), Recht `closing.unlock` (nur GF), Migrationen 0041/0042.
  Domain `vacationYear`, `settlementErrors`, `carryExpiryDate`; `vacationFigures()` in routes/absences.ts (auch Urlaubskonto
  `/absences/balance` mit Übertrag/Verfall). API `/closing/year`, `/closing/year/vacation`, `/closing/year/lock|unlock`,
  `/closing/vacation-expiry`. Seite Abschluss → Jahresabschluss (`abschluss/jahresabschluss.tsx`). Sperren nur der Reihe nach
  (Vorjahr zuerst), weil `lockedThrough()` bis zum Ende des letzten gesperrten Jahres sperrt.
- **Quartalsplan** (Erweiterung 26.11.2026, nicht in der Spezifikation; Vorlage: Screenshot des Nutzers; freigegeben 26.11.2026): Wochenaufgaben je
  Mitarbeiter als To-do-Liste, rein qualitativ. Raster Quartal × Mitarbeiter (KW-Zeilen nach Monat, Spalten nach OE), Menü
  Projekte → Quartalsplan (ganz oben, für alle sichtbar). Farbe nach dem Text: „Abgabe“ grün, „abstimmen“ gelb, „Urlaub“ blau;
  leere Wochen ab der laufenden Woche rot („Aufgabe fehlt“). Abwesenheiten (6.2) und Feiertage automatisch mit Tagen Mo–Fr.
  Planen: Teamleiter für ihr Team, Projektleiter für ihre Projekte, GF alles (`taskplan.edit`); alle anderen Leseansicht.
  Aufgabe mit Projekt (+ Phase) oder ohne (Büroaufgabe). Fortschritt per Schieberegler 0–100 % (Mitarbeiter selbst);
  100 % = Fertigmeldung an den PL (ohne Projekt TL; nie die eigene Aufgabe, dann eine Stufe höher), Freigabe oder Ablehnung
  mit Begründung (`taskplan.approve`). Ablehnung: Fortschritt zurück + Vermerk. Offene Aufgaben wandern nach Wochenende
  automatisch weiter, je Woche ein Vermerk; 100 % ohne Entscheidung bleibt ohne Vermerk. Vermerke = Tabelle
  `task_plan_note`, Reiter „Vermerke“ (zur Kenntnis nehmen). Umsetzung: domain `taskplan/taskplan.ts`, API `routes/taskplan.ts`,
  Seite `projekte/quartalsplan.tsx` (auch Projektreiter „Aufgaben“, Abschnitt in Freigaben, Zähler), Migrationen 0043/0044.
- Zod 4: `.partial()` setzt Vorgabewerte (`.default()`) fehlender Felder ein. Für PATCH `sentFields(parsed, req.body)` aus
  `lib/validation.ts` verwenden (bisher in travel.ts und addresses.ts; ältere Routen noch nicht umgestellt).
- API-Tests laufen in fester Dateireihenfolge (`apps/api/vitest.config.ts`, `ORDER`), weil Testdateien Demo-Daten
  verändern; neue Tests, die Daten ändern, legen eigene Projekte an.
- Neue Seiten: Menüpunkt in `apps/web/src/lib/navigation.ts` (mit Recht, Phase, Kapitel), Komponente in
  `router.tsx` unter `IMPLEMENTED` eintragen, `CURRENT_PHASE` erhöhen.

## Phasenstatus

| Phase | Inhalt | Status |
| --- | --- | --- |
| 0 | Spezifikation lesen, CLAUDE.md, Datenmodell `docs/datamodel.md` | freigegeben 24.11.2026 (inkl. F1–F9 wie vorgeschlagen) |
| 1 | Fundament: Repo, DB-Schema, RLS, Auth, Rollen, App-Shell (Seitenleiste, Kopfzeile, ⌘K), Demo-Mandant | freigegeben 24.11.2026 |
| 2 | Organisation und Stammdaten: 1.2–1.3, 2.1–2.4 (ohne Lohnjournal-Import) | freigegeben 24.11.2026 |
| 3 | Projekte, Phasen, Budgetierung, Fortschritt: 4.1, 4.3, 5.1, 5.2, 5.5 | freigegeben 24.11.2026 |
| 4 | Erfassung: 6.1–6.3 (Zeiten inkl. Pausen/ArbZG, Monatsfreigabe, Abwesenheiten, Kostenbuchung) | freigegeben 24.11.2026 |
| 5 | Rechenkern und Projektstände: 8.1–8.3, 9.3 | freigegeben 24.11.2026 |
| 6 | Ziele, Forecast, Zielkontrolle, Dashboard: Kap. 3, 5.6, 8.4, 8.5, 9.1, 9.2 | freigegeben 24.11.2026 |
| 7 | Rechnungen, offene Posten, Mahnwesen, Liquiditätsplan: Kap. 7, 9.4 | freigegeben 24.11.2026 |
| 8 | Nach Rücksprache je Punkt, Reihenfolge 2 HOAI 4.2 → 4 NU → 5 Reisekosten → 7 Periodenabschluss (Rest zurückgestellt) | Punkt 2 freigegeben 24.11.2026; Punkt 4 umgesetzt, wartet auf Freigabe; Spec-Update Stufe 1 freigegeben 25.11.2026; Stufe 2a freigegeben 25.11.2026; Stufe 2b freigegeben 26.11.2026; Stufe 3a freigegeben 26.11.2026; Stufe 3b freigegeben 26.11.2026; Stufe 4a freigegeben 26.11.2026; Stufe 4b freigegeben 26.11.2026 (Spec-Update abgeschlossen); Punkt 5a freigegeben 26.11.2026; Punkt 5b freigegeben 26.11.2026; Punkt 7a und 7b freigegeben 26.11.2026 (Reihenfolge abgearbeitet; Punkt 4 noch ohne ausdrückliche Freigabe); Quartalsplan freigegeben 26.11.2026 (aus 01 übernommen) |
| MVP | Zuschnitt per Modulschalter (siehe „MVP-Zuschnitt“) | freigegeben 26.11.2026 |
| Betrieb | Webapp ohne Demodaten: Ersteinrichtung, Passwort-Login, Rollen zuweisen, Produktionsserver, Docker (siehe „Betrieb ohne Demodaten“) | freigegeben 26.11.2026 |

Arbeitsweise je Phase: kurzer Plan → umsetzen → Tests grün, Lint sauber → Zusammenfassung mit Abweichungen und
offenen Fragen → **stoppen** und auf Freigabe warten.
