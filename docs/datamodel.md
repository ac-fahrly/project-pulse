# Datenmodell ProjectPulse (Entwurf zur Freigabe)

Stand 24.11.2026 · deckt alle Kapitel der Funktionsbeschreibung ab. Tabellen späterer Ausbaustufen (Phase 8) sind
nur als Umriss enthalten, damit das Kernmodell sie später aufnehmen kann, ohne umgebaut zu werden.

Spalte **Ph.** = Phase, in der die Tabelle angelegt wird. **G** = global (ohne Mandant), alle anderen haben `tenant_id`.

---

## 0 Querschnittsregeln

### 0.1 Mandantentrennung und RLS (1.5.1)

- Jede mandantenbezogene Tabelle: `tenant_id uuid not null`, Primärschlüssel `id`, zusätzlich `unique (tenant_id, id)`.
  Fremdschlüssel innerhalb des Mandanten immer zusammengesetzt: `foreign key (tenant_id, project_id) references project (tenant_id, id)`.
  Damit kann eine Zeile nie auf Daten eines anderen Mandanten zeigen – auch nicht durch einen Fehler in der API.
- Policy (je Tabelle, per Migrations-Helfer erzeugt):

  ```sql
  alter table <t> enable row level security;
  alter table <t> force row level security;
  create policy tenant_isolation on <t>
    using      (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
    with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
  ```

  Ist `app.tenant_id` nicht gesetzt, ist der Vergleich `NULL` → **0 Zeilen**, Schreiben schlägt fehl.
- Rollen: `pulse_owner` (Eigentümer, nur Migrationen), `pulse_app` (API, `NOBYPASSRLS`, kein Eigentümer).
- Die API öffnet je Request eine Transaktion und setzt `app.tenant_id` und `app.user_id` mit `set_config(…, true)`
  (transaktionslokal, kein Durchsickern über den Connection-Pool).
- Test (Phase 1, läuft bei jedem Update): Katalogabfrage über alle Tabellen mit Spalte `tenant_id` → jede muss RLS +
  FORCE + Policy haben; je Tabelle Abfrage ohne Mandant = 0 Zeilen, mit Mandant A keine Zeile von B, Insert mit fremdem
  `tenant_id` scheitert.
- **Konzern (später, 1.5.3/9.6):** zusätzliche reine `SELECT`-Policy
  `tenant_id = any(app_group_readable_tenants())` – eine `security definer`-Funktion, die aus `group_membership`
  für `app.user_id` die Mandanten der Gruppe liefert, aber nur wenn `app.mode = 'group'` gesetzt ist. Das Kernmodell
  braucht dafür nichts außer `tenant.group_id`.

### 0.2 Versionierung „gültig ab“ (Grundregel 2)

Zwei Muster:

| Muster | Spalten | Einsatz |
| --- | --- | --- |
| **Zuordnung** | `valid_from date not null`, Ende implizit durch die nächste Zeile | Team des Mitarbeiters, Projektleiter, Teamleiter |
| **Zeitraum** | `valid_from date not null`, `valid_to date null` (inklusive), `exclude using gist (… with =, daterange(valid_from, valid_to, '[]') with &&)` | Beschäftigungszeitraum, Gehalt, Stundensätze, Feiertagsregeln |

- Eine Änderung beendet die laufende Version und legt eine neue an; vorhandene Versionen werden inhaltlich nicht geändert.
- Rückdatierte Versionen sind nur in Monate erlaubt, die weder freigegeben (6.1) noch abgeschlossen (10) sind
  (→ Frage F8).
- Lesen „Wert am Tag X“ ausschließlich über Domain-Funktionen (`valueAt`, `splitByVersions`).

### 0.3 Zahlen

| Größe | DB-Typ | Code |
| --- | --- | --- |
| Geldbetrag | `bigint` Cent, vorzeichenbehaftet (Kosten < 0, Erlöse > 0, 2.2) | `Cents` (Ganzzahl), Rechnung mit `Decimal` |
| Stundensatz | `bigint` Cent je Stunde | `Cents` |
| Dauer | `integer` Minuten | `Minutes` |
| FTE, Faktoren | `numeric(10,6)` | `Decimal` |
| Prozent (Fortschritt, Wahrscheinlichkeit, USt) | `numeric(7,4)` (z. B. 19.0000) | `Decimal` |

Rundung: kaufmännisch auf Cent, nur an den in `packages/domain` dokumentierten Stellen (→ Frage F1).

### 0.4 Standardspalten

`created_at`, `created_by` (user_account), `updated_at`, `updated_by` an allen fachlichen Tabellen.
Kein Soft-Delete; gelöscht wird, was gelöscht werden darf – Belege (GoBD), freigegebene Monate und versionierte Werte
sind gesperrt statt löschbar.

### 0.5 Änderungsverfolgung (1.4, 6.1 ArbZG, 7.5)

`audit_log` (mandantenbezogen, nur Insert für `pulse_app`): `table_name, row_id, action, old jsonb, new jsonb, changed_by,
changed_at, reason`. Befüllt per generischem Trigger. Damit sind Zeitaufzeichnungen ≥ 2 Jahre unverändert
nachvollziehbar (6.1) und Freigaben/Korrekturen protokolliert.

### 0.6 Glossar (Code ↔ Fachbegriff)

tenant = Mandant · tenant_group = Konzern · org_unit = Organisationseinheit · employee = Mitarbeiter ·
employment_period = Beschäftigungszeitraum · cost_type = Kostenart · cost center = Kostenstelle (OE oder Projekt) ·
phase = Projektphase · time_entry = Zeiteintrag · timesheet_month = Stundenzettel-Monat · absence = Abwesenheit ·
posting = Buchung · forecast = Rechnungsplan · target = Ziel · order_intake = Auftragseingang · invoice = Rechnung ·
dunning = Mahnung · overhead project = Gemeinkostenprojekt.

---

## 1 Organisation und Zugriff (Kap. 1)

```mermaid
erDiagram
  tenant_group ||--o{ tenant : "gruppiert (opt.)"
  user_account ||--o{ tenant_membership : hat
  tenant ||--o{ tenant_membership : hat
  tenant_membership ||--o{ role_assignment : erhält
  role ||--o{ role_assignment : ""
  role ||--o{ role_permission : bündelt
  permission ||--o{ role_permission : ""
  tenant ||--o{ org_unit : hat
  org_unit ||--o{ org_unit : "übergeordnet"
  org_unit ||--o{ team : hat
  team ||--o{ team_leader_assignment : "gültig ab"
  user_account ||--o{ group_membership : "Konzern-Rolle"
  tenant_group ||--o{ group_membership : ""
```

| Tabelle | Ph. | | Wichtige Spalten | Kap. |
| --- | --- | --- | --- | --- |
| `tenant_group` | 8 | G | name | 1.1, 1.5.3 |
| `tenant` | 1 | G | name, group_id?, country, region, is_demo, first_fiscal_year (unveränderlich, 11.2) | 1.1 |
| `tenant_profile` | 2 | | Firmenanschrift, Steuernummer, USt-IdNr., Logo/Briefkopf | 1.1, 9.5 |
| `bank_account` | 2 | | iban, bic, name, is_default | 1.1, 7.3 |
| `user_account` | 1 | G | oidc_subject (unique), email, display_name, login_shortcode (Kürzel für Anmeldeseite 11.1), dev_password_hash (nur Dev) | 1.5.2 |
| `tenant_membership` | 1 | G* | user_id, tenant_id, active | 1.5.2 |
| `group_membership` | 8 | G | user_id, group_id, role (Konzern-Rolle) | 1.4, 9.6 |
| `permission` | 1 | G | code (z. B. `time.view`, `time.correct`, `fee.view`, `absence.approve`, `absence.self_approve`, `forecast.edit`, `timesheet.approve`, `travel.approve`, `invoice_out.approve`, `invoice_in.approve`, `master.edit`, `targets.release` …), label | 1.4 |
| `role` | 1 | | name, is_system (vorbelegt: Geschäftsführung, Teamleiter, Projektleiter, Mitarbeiter), default_scope_type | 1.4 |
| `role_permission` | 1 | | role_id, permission_code | 1.4 |
| `role_assignment` | 1 | | membership_id, role_id, scope_type (`tenant`/`org_unit`/`team`/`project`/`self`), scope_id?, valid_from, valid_to? | 1.4 |
| `org_unit` | 1 | | parent_id? (Wurzel = Firma), name, abweichende Anschrift, is_profit_center, holiday_country, holiday_region, notes | 1.2 |
| `team` | 1 | | org_unit_id, name, is_overhead (Overhead-Team, keine Ziele) | 1.3 |
| `team_leader_assignment` | 2 | | team_id, employee_id, valid_from | 1.3, 5.2 |
| `audit_log` | 1 | | siehe 0.5 | 1.4 |
| `user_preference` | 1 | G* | user_id, tenant_id?, last_route, sidebar_state, theme, personal_project_ids → eigene Tabelle unten | 11.1 |

\* `tenant_membership` und `user_preference` sind global, aber per RLS auf `user_id = app.user_id` beschränkt
(nötig, weil die Mitgliedschaften vor der Mandantenwahl gelesen werden).

**Rechteprüfung (serverseitig):** `can(user, permission, target)` – Ziel ist ein Datensatz mit OE/Team/Projekt-Bezug.
Ein Recht gilt, wenn eine Rollenzuweisung mit diesem Recht existiert, deren Geltungsbereich das Ziel enthält
(Mandant ⊇ OE ⊇ Team ⊇ Projekt; Team/OE eines Projekts zum Stichtag über Projektleiter → Team, 4.1).
Die Rolle **Projektleiter** wird nicht gespeichert, sondern implizit aus `project_manager_assignment` abgeleitet
(„automatisch vergeben“, 4.1). Ebenso die Rolle **Teamleiter** aus `team_leader_assignment`; zusätzliche Zuweisungen
(z. B. Stellvertretung) sind normale `role_assignment`-Zeilen.

---

## 2 Stammdaten (Kap. 2)

```mermaid
erDiagram
  employee ||--o{ employee_team_assignment : "gültig ab"
  team ||--o{ employee_team_assignment : ""
  employee ||--o{ employment_period : "Zeitraum"
  employee_category ||--o{ employment_period : ""
  employee ||--o{ salary_period : "Zeitraum"
  employee ||--o{ freelancer_rate_period : "Zeitraum"
  employee ||--o{ hourly_rate : "manuell"
  employee ||--o{ hourly_rate_calc : "berechnet je Monat"
  qualification_group ||--o{ employee_qualification : ""
  employee ||--o{ employee_qualification : ""
  user_account ||--o{ employee : "1 Login, n Mandanten"
  cost_type ||--o{ cost_type : "Unterkonto"
  address ||--o{ address_contact : ""
  address ||--o{ address_role : ""
  client_identity ||--o{ address : "gleicher Auftraggeber"
```

### 2.1 Mitarbeiter

| Tabelle | Ph. | Wichtige Spalten | Kap. |
| --- | --- | --- | --- |
| `employee` | 2 | user_id? (Nutzerkonto), personnel_no, shortcode, first/last_name, org_unit_id, Kontaktdaten geschäftlich/privat, photo (verkleinert), entry_date, exit_date? | 2.1 |
| `employee_category` | 2 | name, counts_as (`operative`/`overhead`/`none`), is_freelancer, is_system (vorbelegt: operativ, Overhead, Freier Mitarbeiter→`none`) | 2.1.1 |
| `qualification_group` | 2 | name (Planer, Zeichner …) | 2.1.1 |
| `employee_qualification` | 2 | employee_id, qualification_group_id | 2.1.1 |
| `employee_team_assignment` | 2 | employee_id, team_id, valid_from; Check: Team gehört zur OE des Mitarbeiters | 2.1.1 |
| `employment_period` | 2 | employee_id, valid_from, valid_to?, category_id (→ F7), soll_minutes_mon…sun, vacation_days_per_year, vacation_first_year, vacation_last_year, short_day_mode (`full_day`/`hours`), overtime_model (`none`/`fixed_inclusive`/`percent_inclusive`), overtime_inclusive_value, overtime_cap_minutes, break_model (jsonb: gesetzl. Mindestpausen + Pausenfenster min/max), holiday_override_country/region? | 2.1.2 |
| `salary_period` | 2 | employee_id, valid_from, valid_to?, gross_monthly_cents, employer_social_monthly_cents, cost_type_id (1000er), → erzeugt monatliche `posting`s (Quelle `salary`) | 2.1.3 |
| `freelancer_rate_period` | 2 | employee_id, valid_from, valid_to?, agreed_rate_cents, add_overhead_share (bool, 2.1.1) | 2.1.1 |
| `hourly_rate` | 2 | employee_id, kind (`project`/`employee_cost`), org_unit_id? (abweichender Satz je OE), valid_from, valid_to?, rate_cents — **manuell hinterlegte** Sätze | 2.1.4 |
| `hourly_rate_calc` | 5 | employee_id, month, project_rate_cents, employee_cost_rate_cents, Eingangsgrößen (G, S, P, Gemeinstunden, K_Sach, K_OH, ΣP, window_months), calculated_at, frozen (bei Abschluss) | 8.1 |
| `external_rate` | 3 | scope (`employee`/`project_qualification`/`project_employee`/`phase`), employee_id?, qualification_group_id?, project_id?, phase_id?, valid_from, valid_to?, rate_cents. Auflösung Phase → Projekt/MA → Projekt/Qualifikation → Mitarbeiterstamm | 2.1.4 |
| `payroll_import`, `payroll_import_line`, `payroll_column_mapping` | 8 | Lohnjournal DATEV, Zuordnung über personnel_no, erzeugt `posting`s (Quelle `payroll`) | 2.1.3 |

**Wirksamer Stundensatz eines Monats** (Domain-Funktion, 2.1.4/8.2): manueller Satz (OE-spezifisch vor allgemein)
→ berechneter Satz aus `hourly_rate_calc` (frühestens ab 2. Beschäftigungsmonat) → Fallback (→ F4).

### 2.2 Kostenrahmen

| Tabelle | Ph. | | Wichtige Spalten | Kap. |
| --- | --- | --- | --- | --- |
| `cost_type_template` | 1 | G | number (1000, 2000, 2100 … 2998, 2999, 3000, 3100, 3300), name, parent_number, main/sub_category, kpi_type (`personnel`/`material`/`subcontractor`/`pass_through`/`revenue`/`imputed_…`), is_imputed, is_pass_through, excluded_from_rate | 2.2, 2.4 |
| `cost_type` | 2 | | template_id? (verbindliche PeP-7-Arten, nicht löschbar) **oder** parent_id (eigenes Unterkonto, verdichtet auf Template-Art), number, name, Flags wie oben (geerbt, nicht änderbar bei Template-Arten) | 2.2 |

Kostenstelle ist keine eigene Tabelle: Jede Buchung zeigt auf **genau eine** von `org_unit_id` oder `project_id`
(+ optional `phase_id`), per Check-Constraint (2.2).

### 2.3 Adressen

| Tabelle | Ph. | | Wichtige Spalten | Kap. |
| --- | --- | --- | --- | --- |
| `client_identity` | 2 | G | nur id – kennzeichnet „derselbe Auftraggeber“ über Mandanten hinweg (keine Firmendaten global) | 2.3, 1.5.3 |
| `address` | 2 | | kind (`company`/`person`), name, Anschrift, ust_id, client_identity_id?, payment_term_days, client_type (`private`/`commercial`/`public` → E-Rechnung 7.1), e_invoice_format?, salutation (Anredeformel), is_intercompany_tenant_id? | 2.3 |
| `address_contact` | 2 | | address_id, name, Funktion, Kontaktdaten | 2.3 |
| `address_role` | 2 | | address_id, role (`client`/`participant`/`subcontractor`) | 2.3 |

### 2.4 Vorlagen und Kataloge

| Tabelle | Ph. | | Wichtige Spalten | Kap. |
| --- | --- | --- | --- | --- |
| `holiday_rule` | 2 | G | country, region?, name, rule (fest `MM-DD` / Ostern±n / …), valid_from, valid_to?, half_day (24.12./31.12. einstellbar) | 2.4 |
| `tenant_holiday_option` | 2 | | half_day_dec24, half_day_dec31 | 2.4 |
| `measure_type_template` / `measure_type` | 2 | G / – | name, unit (m² BGF, m³ BRI, m² NF) | 2.4 |
| `activity` | 2 | G* | scope (`global`/`org_unit`/`project`), scope_id?, name, overrides_activity_id?, active — Vererbung global → OE → Projekt | 2.4 |
| `marker` | 2 | | name, color | 2.4 |
| `fee_table` (HOAI) | 8 | G | Honorartafeln | 2.4, 4.2 |
| `country_per_diem`, `vehicle` | 8 | G / – | Länderliste Verpflegung, Fahrzeugstamm | 2.4, 6.4 |
| `base_interest_rate` | 7 | G | valid_from, rate (Basiszinssatz für § 288 BGB) | 7.4 |

\* `activity` mit scope `global` liegt in einer globalen Tabelle `activity_template`; OE/Projekt-Ebene mandantenbezogen.

---

## 3 Jahresziele (Kap. 3)

```mermaid
erDiagram
  target_set ||--o{ target_per_fte : enthält
  team ||--o{ target_per_fte : ""
  target_set ||--o{ team_month_target : "erzeugt"
  team ||--o{ team_month_target : ""
  team_month_target ||--o{ target_adjustment_log : protokolliert
```

| Tabelle | Ph. | Wichtige Spalten | Kap. |
| --- | --- | --- | --- |
| `target_set` | 6 | year, version_no, status (`draft`/`released`), released_at/by, reason (Pflicht ab Version 2), supersedes_id? | 3.4 |
| `target_per_fte` | 6 | target_set_id, team_id, kpi (`revenue`/`payments`/`order_intake`), amount_per_fte_cents, proposal_cents? (Akquisebedarf-Vorschlag 3.3) | 3.2, 3.3 |
| `team_month_target` | 6 | team_id, month, kpi, target_fte (numeric), amount_cents, target_set_id, computed_at, frozen (abgelaufene Monate) | 3.1.3, 3.2 |
| `target_adjustment_log` | 6 | team_id, month, kpi, cause (`team_change`/`entry`/`exit`/`work_time`/`overhead`/`target_version`), cause_ref, old/new fte, old/new amount, at | 3.4 |

FTE und Ziel-FTE werden **nicht** gespeichert, sondern von `packages/domain` aus Beschäftigungszeiträumen,
Kategorie, Teamzuordnung und Firmenstandard berechnet (3.1.1–3.1.3, taggenau, Monatsdurchschnitt).
`team_month_target` hält das Ergebnis fest, damit abgelaufene Monate unverändert bleiben (3.2 Nr. 3).

---

## 4 Akquise und Angebot / 5 Projektsteuerung

```mermaid
erDiagram
  address ||--o{ project : "Auftraggeber"
  project ||--o{ project_manager_assignment : "gültig ab"
  employee ||--o{ project_manager_assignment : ""
  project ||--o{ project_status_history : ""
  project ||--o{ phase : ""
  phase ||--o{ phase : "Unterphase"
  phase ||--o{ progress_entry : ""
  project ||--o{ progress_entry : "Gesamtwert"
  project ||--o{ order_intake : ""
  project ||--o{ offer_tracking : ""
  project ||--o{ forecast_version : ""
  forecast_version ||--o{ forecast_line : ""
  project ||--o{ project_measure : ""
  marker ||--o{ phase_marker : ""
  phase ||--o{ phase_marker : ""
```

### 4.1/4.3 Projekt

| Tabelle | Ph. | Wichtige Spalten | Kap. |
| --- | --- | --- | --- |
| `project` | 3 | number (unique je Mandant), name, construction_project (Bauvorhaben), start/end, contract_type, folder_url?, site_address, client_address_id?, client_contact_id?, salutation_override?, photo, is_overhead_project (Gemeinkostenkennzeichen), system_kind? (`general_time`/`overtime_compensation`/`child_sick` – Sonderprojekte 6.1), status (aktueller), priority, progress_mode (`phase_fee_weighted`/`phase_custom_weighted`/`total`), time_booking_rule (`project_and_phase`/`phase_required`/`locked`), remark_required, profit_margin_pct (→ F5), vat_rate_pct, fee_assignment_mode (`none`/`automatic`/`manual`, 5.1.2), agreed_fee_cents (Summe, abgeleitet) | 4.1 |
| `project_manager_assignment` | 3 | project_id, employee_id, valid_from | 4.1 |
| `project_status_history` | 3 | project_id, status, effective_date, changed_by, rejection_reason? (`price`/`deadline`/`capacity`/`competitor`/`other`), comment, closing_override_reason? (9.3) | 4.3 |
| `order_intake` | 3 | project_id, date (Beauftragung bzw. Annahme Nachtrag), amount_cents, kind (`commission`/`addendum`), source_ref? | 3.3, 4.3, 8.4 |
| `offer_tracking` | 3 | project_id (später fee_calculation_id), offer_amount_cents, probability_pct (Vorschlag je Status), follow_up_date, responsible_employee_id, expected_decision_month | 4.2.3 |
| `project_measure` | 3 | project_id, measure_type_id, value | 4.1, 8.4 |
| `project_marker`, `phase_marker` | 3 | Zuordnung Marker | 2.4 |
| `personal_project_filter` | 3 | user_id, project_id (mandantenbezogen) | 11.1 |

**Team/OE eines Projekts** wird nie gespeichert: Domain-Funktion `projectTeamAt(project, date)` =
Team des am Datum gültigen Projektleiters am Datum (4.1). Buchungen und Rechnungen werden bei Auswertungen über ihr
eigenes Datum zugeordnet → „bereits gebuchte Werte bleiben beim bisherigen Team“.

**Auftragseingang** wird beim Statuswechsel auf „beauftragt“ als `order_intake`-Zeile mit dem dann vereinbarten
Honorar festgeschrieben (Ereignis statt nachträglicher Ableitung, damit spätere Honoraränderungen die Vergangenheit
nicht ändern).

### 5.1/5.2/5.5 Phasen, Budget, Fortschritt

| Tabelle | Ph. | Wichtige Spalten | Kap. |
| --- | --- | --- | --- |
| `phase` | 3 | project_id, parent_id?, sort, code, name, is_leaf (abgeleitet; nur Blätter buchbar), active_mode (`locked`/`time_only`/`costs_revenue_only`/`all`), in_planning (Schalter PL), agreed_fee_cents (nur Blätter; Elternwert = Summe), fee_source (`manual`/`fee_calc`), progress_weight?, Budget: subcontractor_cents, other_external_cents, margin_cents, budget_rate_cents (verwendeter TL-Satz), budget_rate_date, plan_minutes | 5.1.1, 5.2 |
| `phase_template`, `phase_template_item` | 3 | Vorlagen für Phasenstrukturen | 5.1.1 |
| `progress_entry` | 3 | project_id, phase_id? (null = Gesamtwert), date, progress_pct, entered_by — **Historie**, aktueller Wert = letzter Eintrag (für „Fortschritt veraltet“ 9.3 und „Veränderung im Zeitraum“ 8.4) | 5.5 |
| `forecast_version` | 6 | project_id, created_at, created_by, for_quarter (z. B. 2027-Q1) | 5.6 |
| `forecast_line` | 6 | forecast_version_id, month, amount_net_cents | 5.6 |

Planstunden werden von der Domain-Funktion `budgetPlanMinutes()` (5.2) berechnet und mit dem verwendeten Satz an der
Phase gespeichert. Abschalten von PL löscht `resource_plan`-Zeilen der Phase (5.1.1).

### 4.2 Honorarmodul (Phase 8 / Punkt 2, umgesetzt)

| Tabelle | Phase | Felder (Auszug) | Kap. |
| --- | --- | --- | --- |
| `fee_calculation` | 8 | project_id, name (Ansatz: Hauptauftrag, Variante, Nachtrag …), basis (`hoai2021`/`free`), vat_rate_pct, retention_pct (Sicherheitseinbehalt), mapping_mode (`none`/`auto`), distribute_surcharges, sort, note | 4.2.1, 5.1.2 |
| `fee_position` | 8 | calculation_id, sort, kind (`hoai`/`flat`/`special`/`time`/`additional`), label, profile_key (Leistungsbild), basis numeric(16,2) (anrechenbare Kosten € / ha / VE), basis_source (`manual`/`cost_estimate`), zone, rate_pct (0 = Basis-, 100 = oberer Satz), phases jsonb (beauftragte LP mit %), surcharge_pct (Umbau), adjust_pct, amount_cents, hours, rate_cents, pct_of_fee | 4.2.1 |
| `cost_estimate` | 8 | project_id, stage (`estimate`/`calculation`/`tender`/`final`, je Projekt eindeutig), date, note | 4.2.2 |
| `cost_estimate_line` | 8 | estimate_id, code (DIN-276-Kostengruppe 100–800), amount_cents | 4.2.2 |

Die HOAI-2021-Tafeln und Leistungsbilder (Teile 2–4, Anlage 1) liegen als zentrale Vorlage im Code
(`packages/domain/src/fees/hoai2021-data.ts`), nicht in `fee_table`. Ergebnisse (Grundhonorar, LP-Beträge, Summen) werden
beim Lesen gerechnet (`calculateFees`), nicht gespeichert. Automatische Zuordnung: je Honorarposition eine Phase mit
`phase.fee_key` = `<Ansatz-ID>:<Positionsschlüssel>` (eindeutig je Projekt), `fee_source = 'fee_calc'`; nach der
Beauftragung nur als Nachtrag (`order_intake` kind `addendum` + `order_intake_line`). Angebotsbeleg = Druckansicht je
Ansatz; die Angebotssumme der Angebotsverfolgung ist die Summe der Ansätze (sonst Phasenhonorar).
`invoice.retention_pct`/`retention_cents` übernimmt den Einbehalt des (ersten automatischen) Ansatzes.

### 4.3/7.1 Spec-Update 25.11.2026, Stufe 1 (umgesetzt)

| Tabelle | Neue Felder | Zweck |
| --- | --- | --- |
| `fee_calculation` | kind (`main`/`addendum`), addendum_no, number („2026-002-N01“), reason, status, offered_on, accepted_on, retention_mode, retention_flat_cents | Nachtrag als eigener Ansatz (4.3); Sicherheitseinbehalt-Art (7.1) |
| `phase` | addendum_id → fee_calculation | Phasen eines Nachtrags („N01-LP3“), entstehen bei Beauftragung |
| `order_intake` | addendum_id → fee_calculation | Auftragseingang je Nachtrag zum Annahmedatum |
| `invoice` | addendum_id, retention_mode, retention_flat_cents, recipient (jsonb) | Rechnungsfolge je Vertrag; Einbehalt kumuliert mit Auflösung; Empfänger-Snapshot (7.5) |
| `invoice_number_sequence` | scope (OE oder ''), year 0 = ohne Jahr | Nummernkreise nach Muster, optional je OE |
| `tenant_options` | invoice_number_pattern, invoice_number_per_unit, payment_term_days (statt invoice_prefix) | 7.1 |
| `org_unit` | short_code | {OE} in Rechnungsnummern |

### 4.2 Spec-Update 25.11.2026, Stufe 2a (umgesetzt)

| Tabelle | Neue Felder | Zweck |
| --- | --- | --- |
| `fee_position` (Leistungsbild, kind `hoai`) | basis_mode (`manual`/`costs`), cost_source_id → cost_estimate, cost_options jsonb (Anrechenbarkeit je KG, Technik selbst geplant, mvB, Tragwerk/Verkehr/TGA-Optionen, mvB-Assistent), zone_mode (`free`/`points`/`object`), zone_points, object_ref, fixed_base_fee_cents, outside_mode (`rift`/`extrapolate`/`free`), extra_phases, repair_lph8_pct, repetition, success_pct, tga_zones, text_form, short_code, print_note, internal_note, print_service; phases jsonb je LP mit teilleistungen und eigener Kostenbasis | Rubriken nach Anleitung Honorarmodul |
| `fee_position` (Position) | service_id → Leistungsbild (null = ansatzweit), calc (`pct`/`qty`/`flat`), pct, pct_basis (`base_fee`/`lph_sum`/`service_total`/`net_total`), qty, unit, unit_price_cents, optional, print_mode, detail_text | Besondere Leistungen, Zu-/Abschläge, Pauschal-, Zeithonorar, Nebenkosten, Sonderpositionen |
| `fee_calculation` | rounding_step_cents, rounding_target_cents | Rundung als eigene Zeile |
| `cost_estimate` | din_version (`2018`) | Quelle je Projekt und Stand |
| `cost_estimate_line` | code bis Ebene 4 (`345.01`), label, qty, unit, unit_price_cents, mvb_cents | DIN 276:2018 mit eigenen Untergruppen |
| `progress_entry` | items jsonb (Teilleistung → %) | Leistungsstand je Teilleistung, Phase = gewichteter Wert |

### 2.4 Spec-Update 25.11.2026, Stufe 2b (umgesetzt)

| Tabelle | Felder | Zweck |
| --- | --- | --- |
| `fee_catalog_override` | kind (`table`/`rift`/`teilleistungen`), key (Tafel bzw. Leistungsbild), data jsonb; eindeutig je Mandant + kind + key | Bürowerte statt zentraler Vorlage; Zurücksetzen = Zeile löschen |
| `fee_rule_set` | builtin_key (aho3, aho9, aho11, aho15, aho17, aho23, aho40, bdvi, vsb, akbw; null = eigen), name, note, hoai_profile | weitere Regelwerke (Heft 3/23 ≙ HOAI-Leistungsbild) |
| `fee_rule_profile` | rule_set_id, key (= `fee_position.profile_key`), section, name, unit, unit_label, zones 1–5, cost_kgs, phases jsonb, rows jsonb, unchecked | Leistungsbild eines Regelwerks mit Tafel (vom Büro gepflegt) |
| `fee_text_template` | parent_id (zwei Ebenen), category, kind, label, detail_text, calc, pct, pct_basis, qty, unit, unit_price_cents, amount_cents, profile_keys, lps | eigene Leistungstext-Vorlagen; mitgelieferte Texte im Code |
| `fee_calculation` | catalog_snapshot jsonb | Katalogwerte beim Beauftragen („Auftrag fest“) |
| `fee_position.phases[]` | tlPct (Kürzel → %) | Teilleistungsbewertung je Ansatz überschrieben |

### 4.2.3 Spec-Update 25.11.2026, Stufe 3a (umgesetzt)

| Tabelle | Felder | Zweck |
| --- | --- | --- |
| `offer` | project_id, calculation_id, version (je Ansatz), correction_of_id, number (bei Versand), status (`draft`/`sent`/`done`/`closed`), outcome (`commissioned`/`rejected`/`correction`), offer_date, valid_until, title, reference, contact_employee_id, intro, closing, attachments, extra_fields, print_costs/print_calc_path/print_zone, content/recipient/issuer (Snapshot beim Versand), net/vat/gross_cents, sent_at/by, decided_on, decision_note, closed_at, locked_at | Angebotsbeleg; GoBD-Sperre per Trigger `offer_lock` |
| `tenant_options` | offer_number_pattern (Standard `AN-{JJJJ}-{NNNN}`), offer_valid_days (30) | Nummernkreis (Zähler in `invoice_number_sequence`, scope `offer`) und Bindefrist |

### 7.1–7.5 Spec-Update 25.11.2026, Stufe 3b (umgesetzt)

| Tabelle | Felder | Zweck |
| --- | --- | --- |
| `vat_rate` (global) | country, kind (`standard`/`reduced`), valid_from, rate_pct | USt-Sätze mit Gültigkeit (DE 19/7, 16/5 im 2. Halbjahr 2020) |
| `project` | vat_mode (`standard`/`reduced`/`zero`/`manual`) | Satz nach Leistungszeitraum oder fest (vat_rate_pct) |
| `invoice` | service_from, vat_manual, vat_adjustment_cents, gross_adjustment_cents, pass_through_cents, is_manual, external_number, dunning_days, collection_since, collection_note; kind + `partial_cancellation` | Leistungszeitraum, Nachversteuerung, Zahlbetrag, manuelle Rechnung, Mahnfrist, Inkasso, Teilstorno |
| `invoice_line` | kind + `gross_adjustment`, `pass_through`; pass_through_item_id | Brutto-Zu-/Abschläge (nur Zahlbetrag), durchlaufende Posten |
| `pass_through_item` | project_id, addendum_id, date, description, receipt_no, amount_cents, invoice_id | durchlaufende Posten; Status neu/weiterberechnet/erstattet gerechnet |
| `invoice_write_off` | invoice_id, date, amount_cents (brutto), reason | Zahlungsausfall; mindert den Erlös (Nettoanteil) |
| `payment` | receipt_no, internal_note, print_note | Belegnummer und Bemerkungen |
| `dunning` | number | Mahnnummer; gemeinsame Mahnung teilt sie |
| `fee_calculation` | carry_open_items | offene Beträge aus Vorrechnungen erneut ausweisen |
| `tenant_options` | dunning_number_pattern | Mahnnummernmuster |

### 2.3 Spec-Update 25.11.2026, Stufe 4a (umgesetzt)

| Tabelle | Felder | Zweck |
| --- | --- | --- |
| `project_address_role` | project_id, role (`invoice_recipient`/`site_manager`/`design_author`/`project_management`/`specialist_planner`/`other`), address_id, contact_id, label, note | Rollen je Projekt; höchstens ein Rechnungsempfänger (= Schuldner neuer Rechnungen, Zahlungsziel im Liquiditätsplan); Auftraggeber bleibt `project.client_address_id` |
| `saved_filter` | user_id, scope (`address`), name, definition (jsonb) | persönliche Filter der Adressliste (Suche, Rolle, Status, Gruppierung) |
| `address_duplicate_ignore` | address_a < address_b | als „keine Dublette“ markierte Paare |

Zusammenführen von Dubletten hängt alle Verweise (Ansprechpartner, Projekte, Projektrollen, Rechnungen, Zahlungen, Mahnsperren,
NU-Aufträge, Eingangsrechnungen) auf die Hauptadresse um. Gesperrte Rechnungen/Eingangsrechnungen erlauben das nur mit dem
transaktionslokalen Schalter `pulse.address_merge` (Lock-Trigger in Migration 0033); der Empfänger-Snapshot bleibt unverändert,
Altbelege ohne Snapshot erhalten ihn vorher. CSV-Import/-Export: `parseAddressCsv`/`addressesToCsv` in `packages/domain/src/master/addresses.ts`.

### 7.1/9.3/9.5 Spec-Update 25.11.2026, Stufe 4b (umgesetzt)

| Tabelle | Felder | Zweck |
| --- | --- | --- |
| `vat_rate` (global) | kind + `reduced2`; checked | zweiter ermäßigter Satz (PL 5 %); mitgelieferte Sätze „bitte prüfen“ (PL 23/8/5 % ab 1.1.2011) |
| `project` | vat_country (null = Sitzland des Mandanten `tenant.country`); vat_mode + `reduced2` | Land der USt-Sätze, je Projekt umstellbar; `vat_rate_pct` wird bei Änderung auf den heutigen Satz fortgeschrieben |

Projektstände (9.3) rechnen Auftragssumme Hauptvertrag/Nachträge aus den Phasen (`phase.addendum_id`) und offene Nachträge
aus versendeten, unentschiedenen Nachtragsangeboten (`offer.net_cents`). Honorarstatistik (9.5): `feeStatistics()` in
`packages/domain/src/fees/statistics.ts`, API `GET /reports/fee-statistics` (`routes/reports.ts`).

### 5.4 Nachunternehmer (Phase 8 / Punkt 4, umgesetzt)

| Tabelle | Phase | Felder (Auszug) | Kap. |
| --- | --- | --- | --- |
| `subcontract_order` | 8 | project_id, address_id (Rolle Nachunternehmer, ≥ 1 Ansprechpartner), contact_id?, number?, title, status (`offer`/`ordered`/`completed`/`cancelled`), offer_date, ordered_on, completed_on, cancelled_on (automatisch), vat_rate_pct, note | 5.4.1, 5.4.2 |
| `subcontract_order_status` | 8 | order_id, status, date, changed_by (Historie) | 5.4.2 |
| `subcontract_position` | 8 | order_id, phase_id (Blatt), sort, description, amount_cents → Summe nicht stornierter Aufträge je Phase = `phase.subcontractor_cents` (dort gesperrt) | 5.4.2, 5.2 |
| `incoming_invoice` | 8 | order_id, address_id, document_no (eindeutig je Absender, 6.5), kind (`progress`/`final`), invoice_date, received_on, due_date, net/vat/gross_cents, vat_rate_pct, status (`received`/`checked`/`approved`), entered_by, checked_by/at, approved_by/at, return_comment, paid_on | 5.4.3 |
| `incoming_invoice_line` | 8 | invoice_id, position_id, net_cents | 5.4.3 |
| `document` | 8 | owner_type (`subcontract_order`/`incoming_invoice`), owner_id, file_name, mime_type, size_bytes (≤ 10 MB), sha256, content bytea, locked_at (GoBD) | 5.4.2, 5.4.3, 7.5 |

Freigabe: PL (`invoice_in.approve`) bis zur Mandantenoption `incoming_approval_limit_cents` (Start 50.000 € netto) in
einem Schritt; darüber PL prüft (`checked`), GF gibt frei (`invoice_in.approve_large`), nie der Erfasser und nicht
dieselbe Person. Mit der Freigabe: `posting` (source `incoming_invoice`, Kostenart 2998, negativ je Position/Phase),
Original gesperrt, Schlussrechnung schließt den Auftrag. Trigger `incoming_invoice_lock`, `incoming_invoice_line_lock`,
`document_lock`; eigener Audit-Trigger für `document` ohne Dateiinhalt. Liquiditätsplan: Auszahlung brutto zur
Fälligkeit bzw. zum Zahlungsdatum. XRechnung/ZUGFeRD-Empfang (`e_invoice_xml`) folgt mit dem Punkt E-Rechnung.

### 5.3 Ressourcen (Phase 8, Umriss)

`resource_plan` (employee_id, phase_id, week, minutes).

### Quartalsplan (Erweiterung 26.11.2026, Bezug 5.3, freigegeben)

Wochenaufgaben je Mitarbeiter als To-do-Liste, rein qualitativ (keine Stunden; die stundenbasierte Ressourcenplanung 5.3
bleibt offen). Wochen nach ISO 8601, Quartal = Wochen, deren Donnerstag im Quartal liegt.

| Tabelle | Felder | Zweck |
| --- | --- | --- |
| `task_plan_item` | employee_id, week (Montag), origin_week, text, project_id?, phase_id? (nur mit Projekt), progress_pct 0–100, status (`open`/`submitted`/`approved`), previous_pct, sort, carried_count, submitted_at, decided_at/by, decision_comment | Aufgabe; Farbe (Abgabe/Abstimmen/Urlaub) wird aus dem Text gerechnet, nicht gespeichert |
| `task_plan_note` | employee_id, task_id (ohne FK, bleibt nach Löschen), project_id?, team_id (Team in der Woche), week, kind (`missed`/`rejected`), task_text, progress_pct, comment, acknowledged_at/by, acknowledge_comment | Vermerke für den Teamleiter; eindeutig je Aufgabe und verfehlter Woche |

Übertrag beim Lesen (`syncTaskCarryOver`): offene Aufgaben vergangener Wochen → laufende Woche, je Woche ein Vermerk;
fertig gemeldete bleiben. Ablehnung setzt auf `previous_pct` zurück und holt vergangene Wochen in die laufende.
Rechte `taskplan.edit` / `taskplan.approve` (Teamleiter Team, Projektleiter Projekt, GF). Phase löschen → `phase_id` null.

---

## 6 Erfassung (Kap. 6)

```mermaid
erDiagram
  employee ||--o{ time_entry : erfasst
  project ||--o{ time_entry : ""
  phase ||--o{ time_entry : ""
  activity ||--o{ time_entry : ""
  absence ||--o{ time_entry : "erzeugt"
  employee ||--o{ timesheet_month : ""
  timesheet_month ||--o{ timesheet_event : ""
  employee ||--o{ absence : ""
  absence_type ||--o{ absence : ""
  cost_booking ||--o{ cost_booking_split : "Aufteilung"
  cost_booking ||--o{ posting : "verteilt auf Monate"
```

### 6.1 Zeiterfassung

| Tabelle | Ph. | Wichtige Spalten | Kap. |
| --- | --- | --- | --- |
| `time_entry` | 4 | employee_id, date, org_unit_id (Kostenstelle der Gemeinzeit bzw. abgeleitet), project_id, phase_id?, activity_id?, start_time?, end_time?, break_minutes, duration_minutes, is_additional_service, remark, source (`manual`/`holiday`/`absence`/`monthly_total`/`rebooked`), absence_id?, is_sunday_or_holiday (abgeleitet, 6.1) | 6.1 |
| `timesheet_month` | 4 | employee_id, month, status (`open`/`submitted`/`returned`/`approved`/`reopened`), submitted_at, decided_by, decided_at, comment, check_snapshot jsonb (Lücken, Verstöße zum Zeitpunkt der Einreichung) | 6.1 |
| `timesheet_event` | 4 | timesheet_month_id, action (`submit`/`approve`/`return`/`reopen`), by, at, reason (Pflicht bei `reopen`) | 6.1 |
| `work_time_violation` | 4 | employee_id, date, rule (`break`/`daily_max`/`avg_6_months`/`rest_period`/`sunday_holiday`), severity (`warning`/`violation`), detail jsonb, detected_at — festgeschrieben bei Einreichung (Auswertung + prüffähiger Export) | 6.1 |
| `tenant_options` | 1 | 1 Zeile je Mandant: break_check_level, arbzg_check_level (`off`/`warn`/`block`), arbzg_daily_warn_minutes (480), arbzg_daily_max_minutes (600), rest_minutes (660), avg_window, retro_correction_days, rate_window_months (3), warning thresholds jsonb (9.3), approval limits (5.4.3, 7.1), vat settings (9.4), traffic-light thresholds (9.2, 9.3), standard_weekly_minutes (Firmenstandard → FTE), dunning levels (7.4) | 11.2 |

Pausen- und ArbZG-Prüfung sind reine Domain-Funktionen (Eingaben: Einträge des Tages bzw. Zeitraums + Pausenmodell
+ Optionen), aufgerufen beim Speichern (`warn`/`block`) und bei der Einreichung.

**Feiertage und Abwesenheiten werden als `time_entry` materialisiert** (`source = holiday|absence`, auf das
Sonderprojekt „Gemeinzeit“ bzw. den Abwesenheitstyp), Dauer = Soll-Minuten des Tages (halbe Tage anteilig).
Grund: Bewertung (8.2), Gesamtstunden (8.4), Monatsfreigabe und Sperre behandeln dann alle Stunden gleich, und
eine freigegebene Vergangenheit ändert sich nicht. Neu erzeugt wird nur in nicht freigegebenen Monaten, wenn sich
Beschäftigungszeitraum, Feiertagsregel oder Abwesenheit ändern. Manuelle Einträge mit `source = holiday` sind gesperrt (6.2).

### 6.2 Abwesenheiten

| Tabelle | Ph. | Wichtige Spalten | Kap. |
| --- | --- | --- | --- |
| `absence_type` | 4 | name, kind (`vacation`/`sick`/`training`/`special_leave`/`overtime_compensation`/`child_sick`), counts_against_vacation, affects_overtime (Kind krank: nein), requires_approval | 6.2, 6.1 |
| `absence` | 4 | employee_id, absence_type_id, date_from, date_to, half_day_start, half_day_end, status (`requested`/`approved`/`rejected`/`cancelled`), requested_by/at, decided_by/at, comment — Historie über `audit_log` | 6.2 |

### 6.3 Kostenbuchung und Hauptbuch

| Tabelle | Ph. | Wichtige Spalten | Kap. |
| --- | --- | --- | --- |
| `cost_booking` | 4 | text, document_no?, document_date, cost_type_id, amount_cents (Kosten < 0), is_planned, is_imputed, period_from?, period_to?, interval (`once`/`daily`/`weekly`/`monthly`/`quarterly`/`yearly`), recurrence_until?, vat_rate_pct (für Brutto in 9.4), due_date?, source (`manual`/`import`/`travel`/`incoming_invoice`/`freelancer_invoice`) | 6.3 |
| `cost_booking_split` | 4 | cost_booking_id, org_unit_id? XOR project_id?, phase_id?, share_pct bzw. amount_cents | 6.3 |
| `posting` | 4 | **Hauptbuch** aller Kosten und Erlöse je Monat: month, date, cost_type_id, org_unit_id? XOR project_id?, phase_id?, employee_id?, amount_cents (±), is_planned, is_imputed, source_type (`cost_booking`/`salary`/`payroll`/`invoice`/`travel`/…), source_id | 2.2, 6.3, 7.2 |
| `cost_import`, `cost_import_line`, `import_mapping` | 8 | CSV (Pflichtfelder 6.3) / DATEV (6.5), gemerkte Zuordnungen | 6.3, 6.5 |

`posting` wird aus den Quellen **erzeugt** (Bezugszeitraum auf Monate verteilt, Splits auf Kostenstellen,
Wiederholungen bis `recurrence_until`) und bei Änderung der Quelle neu erzeugt, solange der Monat nicht abgeschlossen
ist. Alle Kennzahlen (8.3, 8.4, 9.4) lesen nur aus `posting` + Zeitbewertung → eine Quelle.

### Zeitbewertung (8.2)

| Tabelle | Ph. | Wichtige Spalten | Kap. |
| --- | --- | --- | --- |
| `time_valuation` | 5 | month, employee_id, project_id, phase_id?, minutes, rate_kind (`project`/`employee_cost`/`freelancer`), rate_cents, amount_cents (< 0), computed_at, frozen | 8.2 |

Cache der Domain-Funktion `valueHours()`; vollständig aus `time_entry` + wirksamen Sätzen reproduzierbar.
Neuberechnung bei Satzänderung, bei Wegfall des Gemeinkostenkennzeichens (alle Monate des Projekts, 4.3/8.2) und vor
Abschluss; danach `frozen`.

### 6.4 Reisekosten (Phase 8 / Punkt 5a, umgesetzt)

| Tabelle | Wichtige Spalten | Zweck |
| --- | --- | --- |
| `vehicle` | name, plate, kind (`private`/`company`), employee_id?, km_rate_cents (30), active | Fahrzeugstamm (2.4) |
| `travel_rate` | country, valid_from, full_day_cents, partial_day_cents, overnight_cents, checked | Länderliste: Pauschalen je Land (DE vorbelegt „bitte prüfen“, `ensureTravelRates`) |
| `travel_report` | employee_id, kind (`trip`/`month`), title, month?, departure_at/return_at (Ortszeit), country, destination, project_id/phase_id/org_unit_id (Vorgabe-Kostenstelle), status (`draft`/`submitted`/`approved`/`reimbursed`), submitted_at, approved_at/by, return_comment, reimbursed_at/by | Reise oder Monatsabrechnung |
| `travel_item` | report_id, date, kind (`km`/`ticket`/`hotel`/`per_diem`/`flat`/`quantity`), description, Kostenstelle?, vehicle_id, km_start/km_end/km, quantity, unit_price_cents, amount_cents (brutto), vat_rate_pct, breakfast/lunch/dinner, overnight_flat, billable | Positionen; Verpflegung je Tag automatisch |
| `tenant_options` | travel_cost_types (jsonb) | Kostenart je Reisekostenart (Vorgabe 2400, Firmenwagen 2300) |

Belege: `document` owner `travel_item` (bei Freigabe archiviert). Freigabe bucht ins Hauptbuch `posting` (source `travel`,
source_id = Position): Kosten netto auf die Kostenstelle, Firmenwagen-Kilometer zusätzlich als Entlastung der OE des Mitarbeiters.
Rechenlogik `packages/domain/src/travel/travel.ts`, API `apps/api/src/routes/travel.ts`.

Punkt 5b: `travel_report.exported_at`/`export_kind` (`datev`/`payroll`)/`exported_by` (gegen Doppelexport), `reimbursed_at/by`
(„erstattet“ separat); `travel_item.invoice_id` + `invoice_line.travel_item_id` (Übernahme als Nebenkosten, kind `additional_cost`);
`tenant_options.travel_export` (Berater-/Mandantennummer, Sachkontenlänge, WJ-Beginn, Aufwandskonten, Gegenkonto, Lohnarten).

---

## 10 Periodenabschluss (Phase 8 / Punkt 7a und 7b, umgesetzt)

| Tabelle | Wichtige Spalten | Zweck |
| --- | --- | --- |
| `overtime_month` | employee_id, month, soll/ist/raw/inclusive/credited_minutes, closed_at/by | 10.1 festgeschriebene Überstunden je Monat (erneuter Abschluss überschreibt) |
| `overtime_adjustment` | employee_id, date, kind (`opening`/`payout`/`correction`), minutes (Auszahlung negativ), reason | manuelle Buchungen auf dem Überstundenkonto |

Saldo = Σ credited_minutes + Σ minutes (`overtimeLedger`). Lohnjournal-Prüfung entfällt bis zum Lohnjournal-Import.

| Tabelle | Wichtige Spalten | Zweck |
| --- | --- | --- |
| `vacation_settlement` | employee_id, year, entitlement/carried_in/expired_carry/taken/special/remaining_days, carried_out/expired/paid_days (Summe = Rest), carried_expires_on, note, closed_at/by | 10.3 Urlaubsabrechnung (Punkt 7b) |
| `fiscal_year` | locked_at/by, lock_reason, unlocked_at/by, unlock_reason | 10.3 Sperre der Reihe nach; Entsperren nur `closing.unlock` (GF) |
| `tenant_options` | vacation_carry_expiry (MM-TT, Standard 03-31) | Verfall des Übertrags im Folgejahr |

## 7 Abrechnung und Zahlung (Kap. 7)

```mermaid
erDiagram
  project ||--o{ invoice : ""
  address ||--o{ invoice : "Rechnungsempfänger"
  invoice ||--o{ invoice_line : ""
  phase ||--o{ invoice_line : ""
  invoice ||--o{ posting : "Erlös je Phase"
  invoice ||--o{ payment_allocation : ""
  payment ||--o{ payment_allocation : ""
  invoice ||--o{ dunning : ""
  invoice ||--o| invoice : "storniert"
```

| Tabelle | Ph. | Wichtige Spalten | Kap. |
| --- | --- | --- | --- |
| `invoice_number_sequence` | 7 | tenant_id (1 Kreis je Mandant), prefix, next_value — Vergabe erst bei Freigabe, lückenlos (Zeilensperre) | 7.1 |
| `invoice` | 7 | project_id, client_address_id, kind (`progress`/`partial`/`final`/`cancellation`), cancels_invoice_id?, number? (erst bei Freigabe), invoice_date, due_date (aus Zahlungsziel), net_cents, vat_rate_pct, vat_cents, gross_cents, retention_cents (Sicherheitseinbehalt), previous_progress_cents (bisherige Abschläge), status (`draft`/`in_approval`/`released`/`cancelled`), created_by, approved_by, approved_at, locked_at (GoBD), is_intercompany, format (`pdf`/`xrechnung`/`zugferd`), fee_document_id? (später Honorarmodul) | 7.1 |
| `invoice_line` | 7 | invoice_id, phase_id?, description, quantity?, unit_price_cents?, net_cents, kind (`fee`/`additional_cost`/`time_fee`/`deduction`) | 7.1, 7.2 |
| `payment` | 7 | bank_account_id?, date, amount_cents, payer_address_id?, reference_text, source (`manual`/`camt`) | 7.3 |
| `payment_allocation` | 7 | payment_id, invoice_id, amount_cents, difference_cents, difference_reason (`skonto`/`retention`/`partial`/`other`) | 7.3 |
| `bank_balance` | 7 | bank_account_id, date, balance_cents, source (`manual`/`camt`) — Startwert Liquiditätsplan | 7.3, 9.4 |
| `dunning_level` | 7 | level (1–4: Erinnerung, 1., 2., letzte), days_after_previous (7/14/14/10), fee_cents | 7.4 |
| `dunning` | 7 | invoice_id, level, date, fee_cents, interest_cents, interest_basis jsonb, document locked (GoBD), sent_via | 7.4 |
| `dunning_block` | 7 | invoice_id? XOR address_id?, reason, until | 7.4 |
| `bank_statement`, `bank_transaction`, `clarification_item` | 8 | CAMT.053-Import, Abgleichvorschläge, Klärungsliste | 7.3 |

**Erlösbuchung (7.2):** Bei Freigabe erzeugt die Rechnung `posting`-Zeilen (Kostenart 3100, positiv) je
`invoice_line.phase_id`; Zeilen ohne Phase werden anteilig nach vereinbartem Honorar der Phasen verteilt (→ F6).
Storno erzeugt die Gegenbuchung. „Noch nicht verbuchte Rechnungen“ = freigegebene Rechnungen ohne Posting.

**Offene Posten** werden nicht gespeichert: offen = gross − Σ allocations − Differenzen (Domain-Funktion).

---

## 8 Rechenkern (Kap. 8) – nur `packages/domain`

Keine eigenen Tabellen außer den Caches `hourly_rate_calc`, `time_valuation`, `team_month_target`. Funktionen
(Auszug, jede mit Kapitel und Pflicht-Testfällen):

| Funktion | Kap. | Eingaben → Ausgabe |
| --- | --- | --- |
| `projectHourlyRate` | 8.1 | G, S, P, Gemeinstunden, K_Sach, K_OH, ΣP → Satz (+ Herleitung für 9.5) |
| `employeeCostRate` | 2.1.4 | → F3 |
| `effectiveRate` | 2.1.4, 8.2 | manuelle Sätze, berechnete Sätze, OE, Monat → Satz |
| `valueHours` | 8.2 | Zeiteinträge, Sätze, Gemeinkostenkennzeichen → Bewertung |
| `projectKpis` | 8.3 | alle Kennzahlen der Tabelle 8.3 je Projekt/Phase |
| `officeKpis` | 8.4 | Basisgrößen → Kennzahlen je Ebene |
| `fte`, `targetFte`, `monthlyTargets` | 3.1, 3.2 | Beschäftigungszeiträume, Kategorien, Teamzuordnungen → FTE/Ziele |
| `acquisitionNeed` | 3.3 | Umsatzziel, beauftragte geplante Honorare → Vorschlag |
| `planActual` | 8.5 | Ist, Ziel, Forecast-Fassungen, Stichtag → drei Vergleiche |
| `budgetPlanMinutes` | 5.2 | Honorar, NU, Fremdkosten, Marge, TL-Satz → Planminuten |
| `checkBreaks`, `checkWorkTimeAct` | 2.1.2, 6.1 | Einträge, Pausenmodell, Optionen → Befunde |
| `liquidityMatrix` | 9.4 | Forecast, Zahlungsziele, geplante Kosten, USt-Einstellungen, Startsaldo → Matrix |
| `dunningProposal`, `defaultInterest` | 7.4 | offene Posten, Stufen, Sperren, Basiszins → Vorschlag |

---

## 9–11 Auswertung, Abschluss, Plattform

| Tabelle | Ph. | Wichtige Spalten | Kap. |
| --- | --- | --- | --- |
| `notification` | 5 | recipient_user_id, kind (7 Warnungsarten 9.3 + Freigaben), project_id?, payload, created_at, acknowledged_at, escalated_at (Teamleiter nach 1 Woche), mailed_at | 9.3 |
| `saved_view` | 5 | user_id, page, name, filters jsonb, grouping jsonb | 9 |
| `post_calculation` | 8 | project_id, closed_at, plan/ist je Phase (jsonb), result, hours_per_measure, excluded_from_experience | 9.3 |
| `experience_value` | 8 | service_profile, fee_zone, marker_ids, phase_share jsonb, minutes_per_measure | 5.2, 9.3 |
| `fiscal_year` | 1 | year, start_month, locked_at | 10.3, 11.2 |
| `month_close` | 8 | employee_id, month, overtime_minutes (festgeschrieben), closed_at/by, superseded_by? | 10.1 |
| `vacation_settlement` | 8 | employee_id, year, remaining, special, forfeited, paid_out | 10.3 |
| `module_activation` | 1 | module (`fee_calc`/`resource_planning`/`e_invoice`/`travel`/`subcontractor`/`group`), active | 11.2 |
| `tenant_export_job` | 8 | Export/Löschung je Mandant (DSGVO, Verkauf) | 1.5.1 |

---

## 10 Entscheidungen, die ich ohne Rückfrage getroffen habe (bitte mit freigeben)

1. Projektleiter- und Teamleiter-Rolle werden **abgeleitet**, nicht als Zeile gespeichert (immer konsistent mit der Zuordnung).
2. Team/OE eines Projekts wird nie gespeichert, sondern je Datum aus Projektleiter → Team berechnet.
3. Feiertage und Abwesenheiten werden als Zeiteinträge materialisiert (6.1 „bucht automatisch“).
4. Ein zentrales Hauptbuch `posting` für alle Kosten und Erlöse; Zeitbewertung als reproduzierbarer Cache.
5. Auftragseingang als festgeschriebenes Ereignis `order_intake`.
6. Fortschritt als Historie (`progress_entry`), nicht als überschriebener Wert.
7. Offene Posten werden berechnet, nicht gespeichert.
8. Nutzerkonten, Mitgliedschaften, Rechtekatalog, Feiertage, Kostenrahmen-Vorlage, Honorartafeln sind global (1.5.1).
   Mitgliedschaften und Rollenzuweisungen liegen in **unserer** DB; der OIDC-Dienst authentifiziert nur.
9. Anmeldeseite (11.1) „Kürzel wählen + Passwort“ = Dev-Login lokal; produktiv leitet dieselbe Seite an den OIDC-Dienst weiter.

---

## 11 Offene Fragen (vor Phase 1 zu klären)

Je Frage steht mein Vorschlag; ein „ok“ reicht als Freigabe.

**F1 – Rundung im Pflicht-Testfall 8.1.** Mit den Beispielwerten (G = 7.500, P = 384, S ≈ 2.100, 40.064 € / 1.305 h)
ergibt die exakte Rechnung 19,53125 + 5,46875 + 30,70038 = **55,70 €/h**. Die 55,71 €/h entstehen nur, wenn jeder der
vier Terme einzeln auf Cent gerundet und dann addiert wird (15,63 + 3,91 + 5,47 + 30,70).
*Vorschlag:* Jeder Term wird kaufmännisch auf Cent gerundet, der Satz ist die Summe der gerundeten Terme (= 55,71, passt
zur Herleitung in der Stundensatzkalkulation 9.5). S wird im Test als 2.100,00 € angesetzt.

**F2 – Formel 8.1: Gemeinkostenanteil der Gehälter.** Wie geschrieben gilt G·a/P + G·(1−a)/P = G/P; der Anteil a
kürzt sich heraus. Der Satz „Die Gemeinkostenanteile der Gehälter werden auf alle Mitarbeiter verteilt“ klingt aber nach
Σ G_i·(1−a_i) / ΣP (Umlage über alle). Das Beispiel kann beides nicht unterscheiden, weil es nur einen Mitarbeiter zeigt.
*Vorschlag:* wie geschrieben (eigener Term je Mitarbeiter), a nur zur Anzeige.

**F3 – Mitarbeiterkostensatz (2.1.4) ist nicht als Formel definiert.**
*Vorschlag:* (G + S) / (Projektstunden + Gemeinstunden) über dasselbe Fenster wie 8.1 (Standard 3 Monate).

**F4 – Zeitbezug des berechneten Stundensatzes.** *Vorschlag:* Satz für Monat M aus M−3 … M−1, gespeichert je Monat
(`hourly_rate_calc`), neu berechnet bis zum Abschluss, dann fest. Vor dem 2. Beschäftigungsmonat und ohne manuellen
Satz: Durchschnitt der berechneten Sätze der OE. Bezieht sich „zweiter Beschäftigungsmonat“ auf ein volles
3-Monats-Fenster oder reicht 1 Monat Daten?

**F5 – Budgetierung in Phase 3 vor dem Rechenkern (Phase 5).** Der TL-Satz wird erst in Phase 5 berechnet.
*Vorschlag:* Phase 3 nutzt den manuell hinterlegten Projektstundensatz des Teamleiters; fehlt er, ist die Budgetierung
mit Hinweis gesperrt. **Gewinnmarge:** als Prozent am Projekt (Vorgabe aus den Optionen), je Phase als Betrag gespeichert?
NU und sonstige Fremdkosten bis zum NU-Modul (Phase 8) von Hand je Phase.

**F6 – Rechnungen in Phase 7 ohne Honorarmodul.** 7.1 sagt „Rechnungen entstehen nur im Honorarmodul“, das kommt aber
erst in Phase 8. *Vorschlag:* Phase 7 baut Rechnungen mit Positionen je Phase (Abschlag/Teil/Schluss/Storno,
Vier-Augen-Freigabe, Nummernkreis, PDF); das Honorarmodul hängt sich später über `fee_document_id` an. E-Rechnung und
CAMT bleiben Phase 8; der Kontostand für 9.4 wird bis dahin von Hand erfasst.

**F7 – Kategorie versioniert?** Die Kategorie steht in 2.1 unter „Allgemein“, wirkt aber über die Zeit (FTE, Ziele).
*Vorschlag:* Kategorie hängt am Beschäftigungszeitraum (Wechsel Praktikant → operativ = neuer Zeitraum).

**F8 – Rückdatierung.** *Vorschlag:* Neue Versionen (Teamwechsel, Projektleiter, Gehalt …) dürfen in der Vergangenheit
beginnen, aber nur in Monaten, die weder freigegeben noch abgeschlossen sind. Ändern bestehender Versionen nur für die
Zukunft.

**F9 – Lokale Umgebung.** Auf diesem Mac fehlen Docker, PostgreSQL und pnpm (Node liegt unter `~/.local/node`).
pnpm kann ich über Corepack aktivieren. Für PostgreSQL: (a) du installierst Docker Desktop – passt zum Auftrag
(Docker Compose); (b) Postgres.app ohne Docker; (c) `embedded-postgres` als npm-Paket ohne Installation.
*Vorschlag:* (a). RLS-Tests brauchen ein echtes PostgreSQL mit getrennten Rollen.

---

## 12 Umsetzungsstand und Abweichungen

**Phase 1 (24.11.2026):** wie oben, Tabellen aus §1 plus `cost_type_template`. Audit-Trigger als `SECURITY DEFINER`;
`pulse_app` darf `audit_log` nur lesen.

**Phase 2 (24.11.2026), Abweichungen vom Entwurf:**

| Entwurf | Umsetzung | Grund |
| --- | --- | --- |
| `employee.org_unit_id` | entfällt; OE = OE des Teams aus `employee_team_assignment` zum Stichtag | Entscheidung Phase 2: OE-Wechsel ist ein Teamwechsel „gültig ab“ |
| `tenant_options.standard_weekly_minutes` | Tabelle `work_time_standard` (valid_from, weekly_minutes) | Grundregel 2: geänderter Firmenstandard darf vergangene FTE nicht ändern |
| `holiday_rule` (globale Tabelle) | Regeln als zentrale Konstante in `packages/domain` (`HOLIDAY_DEFINITIONS`) | zentral gepflegt, versioniert über den Programmstand; Berechnung ist reine Funktion |
| `tenant_holiday_option` | Spalten `half_day_dec24/31` in `tenant_options` | eine Zeile je Mandant |
| `address_role` (Tabelle) | Spalte `address.roles text[]` mit Check | drei feste Rollen, keine Zusatzattribute |
| `activity` global = zentrale Vorlage | „global“ = mandantenweit (`org_unit_id` und `project_id` null) | Tätigkeitslisten sind büroeigen; Vererbung global → OE → Projekt bleibt |
| `measure_type` je Mandant | nur `measure_type_template` (zentral) | 2.4: Messgrößen werden zentral gepflegt |
| — | `employee_category.system_key`, `qualification_group`, `team_leader_assignment.employee_id` nullable („kein Teamleiter ab …“) | Ergänzungen |

Noch nicht in der Oberfläche (Spalten/Tabellen vorhanden, nicht verbaut): Kennzeichnung „derselbe Auftraggeber“
über Mandanten (`client_identity`, Konzern Phase 8), Adressimport (CSV, 11.3), externe Sätze je Projekt/Phase und
Tätigkeiten je Projekt (Phase 3), Lohnjournal-Import (Phase 8).

**Phase 3 (24.11.2026), Abweichungen und Ergänzungen:**

| Entwurf | Umsetzung | Grund |
| --- | --- | --- |
| `order_intake.source_ref` | Tabelle `order_intake_line` (Nachtrag → Phasen mit Betrag), `order_intake.description` | Nachträge verteilen das Honorar nachvollziehbar auf Phasen (Entscheidung Phase 3) |
| `project.profit_margin_pct` | plus `team.margin_pct` und `tenant_options.default_margin_pct` (20 %), Recht `budget.margin` | Zielmarge durch GF bzw. Teamleiter änderbar |
| — | `phase.budget_team_leader_id` | Nachvollziehbar, wessen Satz die Planstunden ergab |
| `offer_tracking` (Phase 3) | noch nicht angelegt | Angebotsverfolgung gehört zu 4.2.3 und wird für die Akquise-Frühindikatoren (9.2, Phase 6) gebraucht; Absagegrund steht schon in der Statushistorie |
| `external_rate` scope `phase` | nur `phase_id` gesetzt, `project_id` null | Phase bestimmt das Projekt eindeutig |
| `personal_project_filter` | zusätzlich RESTRICTIVE-Policy `user_id = app_user_id()` | 11.1: Filter gehört dem Nutzer |

Regeln (Code): Beauftragung nur über Status „beauftragt“; Kundenprojekte nicht ohne Beauftragung in Bearbeitung;
höchstens eine Beauftragung je Projekt (Unique-Index); beauftragte Projekte nicht löschbar; Unterphasen nur unter
Phasen ohne eigenes Honorar und ohne Planstunden; Schalter PL aus löscht die Planung der Phase.

**Phase 4 (24.11.2026), Abweichungen und Ergänzungen:**

| Entwurf | Umsetzung | Grund |
| --- | --- | --- |
| `work_time_violation` (festgeschrieben) | nicht angelegt; Befunde werden aus den Zeiteinträgen berechnet, bei der Einreichung im `timesheet_month.check_snapshot` festgehalten | Zeiteinträge sind über `audit_log` unverändert nachvollziehbar (6.1); keine doppelte Wahrheit |
| `time_entry.source` `rebooked` | nicht nötig; Umbuchen ändert den Eintrag, das Protokoll hält den alten Stand | 0.5 |
| — | `time_clock` (Stechuhr je Mitarbeiter) | 6.1 mobile Erfassung |
| — | `project.system_kind` (GZ Gemeinzeit, ÜA Überstundenausgleich, KK Kind krank) | 6.1 Sonderprojekte |
| `cost_booking.interval/period/recurrence` | plus `mode` (`once`/`spread`/`recurring`), `import_ref` | Bezugszeitraum und Wiederholung sind verschiedene Fälle |
| `posting.source_type` | `cost_booking`, `salary`; `component` (`gross`/`employer_social`) für Lohnkosten | 8.1 braucht G und S getrennt |
| Optionen | `tenant_options`: Prüfstufen, ArbZG-Grenzwerte, `own_entry_edit_days` | 6.1, 11.2 |

Regeln (Code): Feiertage/Abwesenheiten nur an Soll-Tagen, halbe Tage anteilig, freie Mitarbeiter ohne; Überstunden-
ausgleich zählt nicht als Ist, „Kind krank“ schon; Personalkosten nicht über die Maske (Ausnahme Unterkonten zu 1000
für freie Mitarbeiter auf die OE) und nie per Import; Erlöse nicht buchbar.

**Phase 5 (24.11.2026), Abweichungen und Ergänzungen:**

| Entwurf | Umsetzung | Grund |
| --- | --- | --- |
| Sätze/Bewertung festgeschrieben (`rate_snapshot`, bewertete Zeiten) | nicht gespeichert; `packages/domain/core` rechnet Sätze (8.1) und Bewertung (8.2) beim Lesen aus Zeiten, Hauptbuch und Stamm (`apps/api/src/lib/core.ts`) | Entfällt das Gemeinkostenkennzeichen, sind alle Stunden sofort neu bewertet (8.2); Festschreiben folgt mit dem Periodenabschluss (Phase 8) |
| — | `project_warning` (Projekt, Phase, Ereignis, erkannt am, erledigt am, Reaktion) | 9.3 aktive Warnungen: Eskalation an den Teamleiter nach einer Woche ohne Reaktion braucht ein Erkennungsdatum |
| Optionen | `tenant_options`: `warn_budget_hours_pct` (80), `warn_budget_progress_pct` (80), `warn_progress_stale_days` (30), `traffic_yellow_pct` (80), `traffic_red_pct` (100) | 9.3 „Standard, einstellbar“ |

Regeln (Code): Fenster M−3…M−1 (`rate_window_months`), es zählen nur Monate mit erfassten Zeiten des Mitarbeiters
(bzw. mit Projektstunden im Büro für den Sach-/Overhead-Anteil); frühestens ab dem 2. Beschäftigungsmonat. Wirksamer Satz:
von Hand (OE-spezifisch vor allgemein) → berechnet → Durchschnitt der OE → mandantenweit → „Satz fehlt“ (sichtbar, mit 0 €).
Gemeinstunden = Sonderprojekt GZ (Urlaub, Feiertage, Krankheit, Fortbildung) + Gemeinkostenprojekte; Überstundenausgleich und
„Kind krank“ zählen nicht in 8.1 und werden nicht bewertet. K_Sach = tatsächliche Buchungen auf OE-Kostenstellen mit
Kostenart-Typ Sachkosten, ohne „nicht im Stundensatz“ und durchlaufende Posten, mit kalkulatorischen (Entscheidung Phase 5:
nur Büro-Kostenstellen); K_OH = Lohnbuchungen der Mitarbeiter, deren Kategorie im Monat als Overhead zählt. Projektstunden
von Overhead-Mitarbeitern zählen als Ist und in ΣP, werden aber nicht bewertet (Entscheidung Phase 5). Freie Mitarbeiter:
vereinbarter Satz, auf Projektstunden plus Sach-/Overhead-Anteil (abschaltbar). Rundungspunkt der Bewertung: je Mitarbeiter,
Monat, Projekt und Phase. Abgerechnetes Honorar = 0 bis Phase 7; „Leistung nicht abgerechnet“, „Rechnung überfällig“ ab
Phase 7, „Forecast fehlt“ ab Phase 6. Warnungen nur für beauftragte/laufende Kundenprojekte, nicht für Gemeinkostenprojekte.
Abschluss mit offenen Punkten nur mit Begründung (Statushistorie `comment`).

**Phase 6 (24.11.2026), Abweichungen und Ergänzungen:**

| Entwurf | Umsetzung | Grund |
| --- | --- | --- |
| `target_set` | plus `valid_from` (Monat), höchstens ein Entwurf je Jahr (Unique-Index) | 3.4: neue Version gilt ab Monat, frühestens dem laufenden; abgelaufene Monate bleiben bei der Vorversion |
| `team_month_target.frozen` | kein Feld: abgelaufen = Monat vor dem laufenden mit festgehaltenem Wert; plus `composition` (FTE je Mitarbeiter) | Ursache späterer Anpassungen (Eintritt/Austritt/Teamwechsel/Arbeitszeit/Overhead) aus dem Vergleich der Zusammensetzung |
| `target_adjustment_log.cause_ref` | `employee_id`, `target_set_id` | konkrete Bezüge statt freiem Verweis |
| `forecast_version.for_quarter` | `created_on` (Datum der Fassung), Zeilen je Monat; eine Fassung je Projekt und Tag | Fassung zum Quartalsbeginn = letzte Fassung bis zum Quartalsbeginn (8.5) |
| `offer_tracking.offer_amount_cents` | Angebotssumme = vereinbartes Honorar der Phasen; `probability_pct` null = Vorschlag je Status | mit dem Honorarmodul: Summe der Ansätze, Angebotsbeleg als Druckansicht (Phase 8 Punkt 2) |
| Optionen | `tenant_options`: `target_green_pct` (0), `target_red_pct` (−10), `offer_prob_preparation` (10), `offer_prob_submitted` (30) | 9.2 Ampel, 4.2.3 Vorschlag je Status |
| `project_warning.kind` | plus `forecast_missing`, `performance_missing` (Leistungsstand für den Vormonat fehlt nach dem 5.) | 9.3/10.2, Phase 8 Punkt 2 |

Regeln (Code): FTE taggenau, Monatsdurchschnitt über Kalendertage; Overhead-FTE der OE nur auf Teams derselben OE (ohne
Unter-OEs) im Verhältnis der operativen FTE; Overhead-Teams ohne Ziele. Monatsziel = Ziel je FTE ÷ 12 × Ziel-FTE (auf Cent je
Monat). Ist je Team über das Team des Projektleiters zum Datum des Ereignisses; Umsatz/Zahlungseingang/Cashflow ab Phase 7
(Ist 0, ohne Abweichung/Hochrechnung angezeigt). Forecast-Zahlungen = Rechnungsmonat (Monatsende) + Zahlungsziel des
Auftraggebers (Standard 30 Tage). Akquisebedarf: Auftragsreserve beauftragter, nicht abgeschlossener Projekte zeitanteilig bis
Projektende, Forecast-Monate gehen vor. Einzelkosten = direkte Projektkosten + Projektstunden × Mitarbeiterkostensatz.
Bürokennzahlen je OE ohne Unter-OEs (Summe der OEs = Mandant); Kosten- und Ergebniskennzahlen erst ab OE.

**Phase 7 (24.11.2026), Abweichungen und Ergänzungen:**

| Entwurf | Umsetzung | Grund |
| --- | --- | --- |
| `invoice_number_sequence.prefix` | Kreis je Mandant und Jahr (`year`, `next_value`), Präfix in `tenant_options.invoice_prefix` | lückenlos je Jahr („RE-2026-0001“), Zeilensperre bei Vergabe |
| `invoice.retention_cents`, `previous_progress_cents` | Leistungsstand und bisher abgerechnet je Zeile (`invoice_line.cumulative_cents`, `previous_cents`); Einbehalt als Zahlungsdifferenz | kumulierte Abschläge (Entscheidung Phase 7); Sicherheitseinbehalt aus der Honorarberechnung seit Phase 8 Punkt 2 (`invoice.retention_pct`, Zahlbetrag = brutto − Einbehalt) |
| `invoice.locked_at` | plus Trigger `invoice_lock`/`invoice_line_lock`/`dunning_lock` | GoBD (7.5) auch gegen direkte Datenbankänderungen; einzig erlaubt: freigegeben → storniert |
| `invoice.submitted_at/by`, `return_comment` | ergänzt | Vier-Augen-Prinzip: Einreicher gibt nicht selbst frei; Rückgabe mit Kommentar |
| `posting.source_type` | plus `invoice` (Kostenart 3100 Honorar/Zeithonorar/Abzug, 3300 Nebenkosten) | 7.2 Erlös je Phase, ohne Phase anteilig nach Honorar (F6) |
| `dunning.interest_basis` | plus `open_cents`, `flat_fee_cents` (40 € nur Unternehmen) | Nachvollziehbarkeit (§ 288 BGB) |
| `base_interest_rate` | globale Vorlage (2.4), Stand bis 01.07.2025 eingespielt | Basiszinssatz pflegt die zentrale Vorlage |
| Optionen | `tenant_options`: `invoice_approval_limit_cents` (50.000 €), `warn_billable_cents`/`days`, `vat_taxation`/`period`/`extension`/`special_prepayment_cents` | 7.1, 9.3, 9.4 |
| Recht | `invoice_out.approve_large` (nur GF); Teamleiter und Verwaltung `invoice_out.approve`, Verwaltung `payments.manage` | Entscheidung Phase 7 |
| `bank_statement`, `clarification_item` | nicht angelegt (Phase 8 CAMT) | Zahlungen und Kontostände bis dahin manuell |

Regeln (Code): Rechnungen nur für beauftragte Kundenprojekte; höchstens eine freigegebene Schlussrechnung; Freigabe
übernimmt Rechnungsdatum = Freigabetag, Fälligkeit = + Zahlungsziel des Auftraggebers (Standard 30 Tage) und prüft die
Leistungsstände gegen den aktuellen Abrechnungsstand. Storno = eigene Stornorechnung mit Nummer und Gegenbuchung, nicht bei
zugeordneten Zahlungen. Offener Posten = Brutto − Zahlungen − ausgebuchte Differenzen (Skonto, Einbehalt, sonstige).
Mahnvorschlag nach Fälligkeit + Stufenabstand; Zahlungserinnerung ohne Zinsen/Gebühr, ab 1. Mahnung Verzugszinsen
(Unternehmen 9, Verbraucher = Auftraggeber „privat“ 5 Punkte) taggenau act/365 über Basiszins-Halbjahre. Warnung
„Leistung nicht abgerechnet“ je Projekt (Bezug letzte Rechnung, sonst Beauftragung), „Rechnung überfällig“ ohne
Mahnsperre. Liquiditätsplan: Forecast netto × 1,19 (+ Zahlungsziel), offene Posten nach Fälligkeit, Lohnkosten
fortgeschrieben, Kosten brutto nach Fälligkeit, USt-Zahllast (Soll/Ist, Monat/Quartal, Dauerfristverlängerung,
Sondervorauszahlung im Februar mit Verrechnung); Filter nur auf projektbezogene Zeilen. Cashflow-Kennzahl (8.4):
Auszahlungen = tatsächliche, nicht kalkulatorische Kosten netto.

Nach Phase 7 entschieden (24.11.2026): `interest_base_rate` je Mandant (Verwaltung pflegt jedes Halbjahr; globale
`base_interest_rate` nur Startwerte); `project.vat_rate_pct` (Standard 19 %); erste Mahnstufe 5 Tage nach Fälligkeit
(Migration setzt bestehende 7 → 5).

