# Anleitung: Modul „Honorarberechnung“ für ProjectPulse (HOAI 2021)

> **Zweck:** Bauanleitung für ein Webapp-Modul, das Honorare für Architekten- und Ingenieurleistungen nach HOAI 2021 berechnet: von den anrechenbaren Kosten über Honorarzone, Interpolation und Leistungsphasen bis zur Angebots- und Rechnungssumme.
>
> **Quellen:**
> 1. HOAI 2021 im Volltext (Teil 1–5 und Anlage 1, inkl. aller Honorartafeln). Daraus stammen die Regeln, Prozentsätze, Zonen-Punktsysteme und Tafelwerte.
> 2. *Anlagenband zum Endbericht „Teilleistungsbewertung von Leistungsbildern der Objekt- und Fachplanung der HOAI“* (Siemon Sachverständige + Ingenieure / HMMW, im Auftrag des BBSR, 2016). Daraus stammen die Bewertungstabellen für einzelne Grundleistungen (Anhang B).
> 3. Ergänzend gilt das Projektdokument `Integrierte-Honorarberechnung_Funktionsuebersicht.md`. Es beschreibt den Funktionsumfang einer marktüblichen Lösung (UI, Dokumente, Controlling). Diese Anleitung beschreibt den **Rechenkern und seine Umsetzung**.
>
> **Hinweis:** Seit der HOAI 2021 sind die Tafelwerte **Orientierungswerte**. Das Honorar ist frei vereinbar (§ 7 Abs. 1). Fehlt eine Vereinbarung in Textform, gilt der **Basishonorarsatz** (§ 7 Abs. 1 Satz 2). Das Modul rechnet nach den Regeln der HOAI. Es ersetzt keine Rechtsberatung im Einzelfall.

---

## Inhalt

1. [Rechenweg auf einen Blick](#1-rechenweg-auf-einen-blick)
2. [Umfang und Ausbaustufen](#2-umfang-und-ausbaustufen)
3. [Architektur](#3-architektur)
4. [Datenmodell](#4-datenmodell)
5. [Stammdaten: Leistungsbilder und Regelparameter](#5-stammdaten-leistungsbilder-und-regelparameter)
6. [Rechenkern – Schritt für Schritt](#6-rechenkern--schritt-für-schritt)
7. [Angebot, Rechnung, Abschlagsrechnungen](#7-angebot-rechnung-abschlagsrechnungen)
8. [API-Entwurf](#8-api-entwurf)
9. [Benutzeroberfläche](#9-benutzeroberfläche)
10. [Validierungen und Warnhinweise](#10-validierungen-und-warnhinweise)
11. [Tests und Testvektoren](#11-tests-und-testvektoren)
12. [Umsetzungsplan (Checkliste)](#12-umsetzungsplan-checkliste)
13. [Spätere Erweiterungen](#13-spätere-erweiterungen)
- [Anhang A – Honorartafeln HOAI 2021](#anhang-a--honorartafeln-hoai-2021-orientierungswerte-euro-netto)
- [Anhang B – Teilleistungsbewertung (Siemon)](#anhang-b--teilleistungsbewertung-bewertungstabellen-nach-siemon-anlagenband-2016)
- [Anhang C – Referenzimplementierung Rechenkern (TypeScript)](#anhang-c--referenzimplementierung-rechenkern-typescript)

---

## 1. Rechenweg auf einen Blick

```
           ┌────────────────────────┐
Eingaben → │ 1 Anrechenbare Kosten   │  DIN 276 (12/2008) → Regeln je Leistungsbild (§§ 33, 38, 42, 46, 50, 54 …)
           │   (oder Fläche / VE)   │  + mitzuverarbeitende Bausubstanz (§ 4 Abs. 3)
           ├────────────────────────┤
           │ 2 Honorarzone          │  frei / Objektliste / Punktesystem
           ├────────────────────────┤
           │ 3 Honorarsatz          │  0 % = Basishonorarsatz … 100 % = oberer Satz (oder frei)
           ├────────────────────────┤
           │ 4 Interpolation § 13   │  → Grundhonorar (= 100 % aller LPH)
           ├────────────────────────┤
           │ 5 Leistungsphasen      │  Σ (Grundhonorar × LPH-% bzw. Teilleistungs-%)
           ├────────────────────────┤
           │ 6 Zu-/Abschläge        │  Umbau (§ 6 Abs. 2), Instandsetzung (§ 12), Wiederholung (§ 11) …
           ├────────────────────────┤
           │ 7 Weitere Positionen   │  Besondere Leistungen, Zeit-/Pauschalhonorar, Nebenkosten (§ 14)
           ├────────────────────────┤
           │ 8 Summen               │  netto → USt (§ 16) → brutto → Abzug Vorrechnungen → Zahlbetrag
           └────────────────────────┘
```

**Kernformel (Interpolation, § 13):**

```
H(x) = H_u + (H_o − H_u) × (x − x_u) / (x_o − x_u)

mit  H_u = von_u + (bis_u − von_u) × Satz     (Honorar am unteren Tafelwert x_u, gewählte Zone)
     H_o = von_o + (bis_o − von_o) × Satz     (Honorar am oberen Tafelwert x_o)
     Satz ∈ [0; 1]  (0 = Basishonorarsatz, 0,5 = Mittelsatz, 1 = oberer Satz)
```

Beide Interpolationen sind linear. Die Reihenfolge (erst Satz, dann x – oder umgekehrt) ändert das Ergebnis nicht.

---

## 2. Umfang und Ausbaustufen

| Stufe | Inhalt | Ergebnis |
|---|---|---|
| **MVP** | Leistungsbilder §§ 34/35 (Gebäude, Innenräume), 39/40 (Freianlagen), 43/44 (Ingenieurbauwerke), 47/48 (Verkehrsanlagen), 51/52 (Tragwerksplanung), 55/56 (TGA); Interpolation; Zone frei oder per Punkten; LPH vereinbart/erbracht; Umbauzuschlag; Besondere Leistungen (pauschal/%); Nebenkosten; USt; Angebot als PDF | Angebot für einen Auftrag mit mehreren Leistungsbildern |
| **Stufe 2** | Rechnungen (Abschlags-/Schlussrechnung, kumulativer Abzug), Teilleistungen nach Anhang B, § 8/§ 9, Wiederholungen § 11, Instandsetzung § 12, TGA-Mehrzonen § 56 Abs. 4, Sicherheitseinbehalt, Rundung | vollständige Abrechnung |
| **Stufe 3** | Flächenplanung (§§ 18–32), Anlage 1 (UVS, Bauphysik, Geotechnik, Vermessung), DIN-276-Kostenerfassung mit Anrechenbarkeit je KG, mvB-Assistent | alle HOAI-Leistungsbilder |
| **Stufe 4** | Zeithonorar aus Zeiterfassung, Übergabe an Controlling (Budget je LPH), Mahnwesen, XRechnung, GoBD | Integration in ProjectPulse |

**Leitprinzipien**

- **Regelwerk als Daten:** Tafeln, Prozentsätze, Punktsysteme und Zuschlagsgrenzen stehen versioniert in der Datenbank (`regelwerk = 'HOAI2021'`). Code enthält nur die Algorithmen. So lassen sich HOAI 2013, AHO-Hefte oder eigene Tafeln später ohne Code-Änderung ergänzen.
- **Reiner Rechenkern:** Eine zustandslose Funktion `berechne(eingabe) → ergebnis` ohne Datenbankzugriff. Damit ist sie im Browser (Live-Vorschau) und auf dem Server (verbindliche Dokumente) identisch nutzbar und leicht testbar.
- **Nachvollziehbarkeit:** Jedes Ergebnis enthält den **Rechenweg** (Tafelwerte, Faktoren, Zwischensummen). Er kann im Angebot mitgedruckt werden.
- **Eingefrorene Belege:** Ein erstelltes Angebot oder eine Rechnung speichert Eingabe **und** Ergebnis als Snapshot. Spätere Änderungen an Stammdaten verändern alte Belege nicht.

---

## 3. Architektur

```
┌──────────────── Frontend (z. B. React/Vue) ─────────────────┐
│  Honorar-Wizard · Leistungsbild-Editor · Live-Vorschau      │
│        │ importiert                                          │
│        ▼                                                     │
│  @projectpulse/hoai-core  (pure TypeScript, kein I/O)        │◄── gleiche Bibliothek
└────────┬─────────────────────────────────────────────────────┘
         │ REST/JSON
┌────────▼──────────────── Backend ───────────────────────────┐
│  Honorar-Service ── lädt Regelwerk (Cache) ── hoai-core     │
│  Beleg-Service (Angebot/Rechnung, Nummernkreise, Snapshot)  │
│  PDF-Service (HTML-Template → PDF)                          │
└────────┬─────────────────────────────────────────────────────┘
         ▼
   PostgreSQL: regelwerk_* (Stammdaten) · honorar_* (Bewegungsdaten) · beleg_*
```

**Empfehlungen**

- **Geldbeträge:** Intern als Dezimalzahl (z. B. `decimal.js` oder `numeric(14,4)` in PostgreSQL) rechnen. Erst bei der Ausgabe auf Cent runden. Die Referenzimplementierung (Anhang C) nutzt der Kürze halber `number`. Für den Produktivbetrieb Decimal einsetzen.
- **Prozentwerte** als Dezimalzahl mit 4 Nachkommastellen speichern (Teilleistungen haben z. B. 0,35 %).
- **Mandantenfähigkeit:** Eigene Tafeln oder Vorlagen bekommen `buero_id`. Mitgelieferte Daten haben `buero_id = NULL` und sind schreibgeschützt (anpassen = duplizieren).

---

## 4. Datenmodell

### 4.1 Stammdaten (Regelwerk)

```sql
-- Regelwerk, z. B. HOAI 2021, HOAI 2013, AHO Heft 9, eigene Tafel
CREATE TABLE regelwerk (
  id            text PRIMARY KEY,            -- 'HOAI2021'
  bezeichnung   text NOT NULL,
  gueltig_ab    date,                        -- HOAI 2021: Verträge ab 01.01.2021 (§ 57 Abs. 2)
  buero_id      uuid NULL
);

CREATE TABLE honorartafel (
  id             text PRIMARY KEY,           -- '§35', 'Anl.1.4.8_ve'
  regelwerk_id   text REFERENCES regelwerk,
  titel          text NOT NULL,
  bezugsgroesse  text CHECK (bezugsgroesse IN ('kosten','flaeche_ha','verrechnungseinheiten')),
  zonen          smallint NOT NULL CHECK (zonen IN (3,5))
);

CREATE TABLE honorartafel_wert (
  tafel_id  text REFERENCES honorartafel,
  x         numeric(14,2) NOT NULL,           -- Tafelstufe
  zone      smallint NOT NULL,
  von       numeric(14,2) NOT NULL,           -- Basishonorarsatz
  bis       numeric(14,2) NOT NULL,           -- oberer Honorarsatz
  PRIMARY KEY (tafel_id, x, zone)
);

CREATE TABLE leistungsbild (
  id                 text PRIMARY KEY,       -- 'HOAI2021_GEB', 'HOAI2021_INN' …
  regelwerk_id       text REFERENCES regelwerk,
  paragraph          text,                   -- '§ 34'
  bezeichnung        text NOT NULL,
  tafel_id           text REFERENCES honorartafel,
  regel_anrechenbar  text,                   -- Schlüssel der Kostenregel, z. B. 'GEB_33'
  zonen_schema_id    text NULL,              -- Punktsystem (4.1, Tab. zonen_schema)
  umbau_max_prozent  numeric(5,2),           -- 33 bzw. 50
  umbau_default      numeric(5,2) DEFAULT 20 -- § 6 Abs. 2 Satz 4
);

CREATE TABLE leistungsphase (
  leistungsbild_id text REFERENCES leistungsbild,
  nr               smallint,                 -- 1..9 (Geotechnik: a/b/c → 1/2/3)
  bezeichnung      text,
  prozent          numeric(7,4) NOT NULL,    -- HOAI-Bewertung
  prozent_min      numeric(7,4) NULL,        -- vereinbarbare Spanne, z. B. IBW LPH 4: 5–8
  prozent_max      numeric(7,4) NULL,
  kostenbasis      text DEFAULT 'standard',  -- 'lph8' bei Verkehrsanlagen (§ 46 Abs. 4/5)
  PRIMARY KEY (leistungsbild_id, nr)
);

CREATE TABLE teilleistung (                  -- Anhang B (Siemon) oder eigene Bewertung
  id               uuid PRIMARY KEY,
  leistungsbild_id text REFERENCES leistungsbild,
  lph              smallint,
  kuerzel          text,                     -- 'a', 'b' …
  text             text,
  prozent          numeric(7,4),             -- in % des Gesamthonorars
  quelle           text                      -- 'Siemon 2016'
);

CREATE TABLE zonen_schema (
  id          text PRIMARY KEY,              -- 'GEB_35_4'
  grenzen     numeric[] NOT NULL             -- Obergrenzen je Zone, z. B. {10,18,26,34,42}
);
CREATE TABLE zonen_merkmal (
  schema_id   text REFERENCES zonen_schema,
  nr          smallint,
  text        text,
  max_punkte  smallint,
  PRIMARY KEY (schema_id, nr)
);
```

### 4.2 Bewegungsdaten

```sql
CREATE TABLE honoraransatz (                 -- Variante je Projekt: "Angebot 1", "Nachtrag" …
  id            uuid PRIMARY KEY,
  projekt_id    uuid NOT NULL,
  name          text,
  ust_satz      numeric(5,2) DEFAULT 19,
  aktiv_controlling boolean DEFAULT false,
  verbraucher   boolean DEFAULT false,      -- § 7 Abs. 2 Hinweispflicht
  erstellt_am   timestamptz DEFAULT now()
);

CREATE TABLE honorar_lb (                    -- ein Leistungsbild im Ansatz
  id                 uuid PRIMARY KEY,
  ansatz_id          uuid REFERENCES honoraransatz ON DELETE CASCADE,
  leistungsbild_id   text REFERENCES leistungsbild,
  zusatz             text,                   -- "Haus A"
  sortierung         int,
  -- Bezugsgröße
  kostenbasis        text CHECK (kostenbasis IN ('kostenschaetzung','kostenberechnung','vereinbart')),
  kosten_eingabe     jsonb,                  -- DIN-276-Werte je KG (siehe 6.1)
  mvb_betrag         numeric(14,2) DEFAULT 0,-- § 4 Abs. 3, in Textform vereinbart
  bezugswert_manuell numeric(14,2) NULL,     -- Übersteuerung anrechenbare Kosten / ha / VE
  -- Zone und Satz
  zone               smallint,
  zone_punkte        jsonb NULL,             -- {merkmal_nr: punkte}
  honorarsatz        numeric(7,6) DEFAULT 0, -- 0..1
  grundhonorar_fest  numeric(14,2) NULL,     -- frei vereinbartes Grundhonorar (umgeht Tafel)
  -- Zuschläge
  umbau_prozent      numeric(5,2) DEFAULT 0,
  instandsetzung_lph8_plus numeric(5,2) DEFAULT 0,  -- § 12 Abs. 2, max. 50 % der LPH-8-Bewertung
  wiederholung_nr    smallint DEFAULT 0,     -- § 11 Abs. 3/4
  optionen           jsonb                   -- leistungsbildspezifisch, z. B. {"lph5_variante":"nur_schalplaene"}
);

CREATE TABLE honorar_lph (
  honorar_lb_id   uuid REFERENCES honorar_lb ON DELETE CASCADE,
  nr              smallint,
  vereinbart_proz numeric(7,4),             -- im Angebot
  erbracht_proz   numeric(7,4) DEFAULT 0,   -- Leistungsstand für Rechnung
  teilleistungen  jsonb NULL,               -- [{id, vereinbart, erbracht}]
  PRIMARY KEY (honorar_lb_id, nr)
);

CREATE TABLE honorar_position (              -- Besondere Leistungen, Zu-/Abschläge, Nebenkosten,
  id              uuid PRIMARY KEY,         -- Pauschal-/Zeithonorar, Sonderpositionen
  ansatz_id       uuid REFERENCES honoraransatz ON DELETE CASCADE,
  honorar_lb_id   uuid NULL REFERENCES honorar_lb,  -- NULL = gilt für den ganzen Ansatz
  lph_bezug       smallint[] NULL,
  art             text CHECK (art IN ('besondere_leistung','zuschlag','abschlag','nebenkosten',
                                      'pauschal','zeit','sonder','brutto','durchlaufend')),
  bezeichnung     text,
  detailtext      text,
  berechnung      text CHECK (berechnung IN ('prozent','menge','pauschal')),
  prozent_basis   text NULL,                -- 'grundhonorar','lph_summe','netto_gesamt' …
  vereinbart      jsonb,                    -- {prozent|menge,einheitspreis|betrag}
  erbracht        jsonb,
  druck           text DEFAULT 'drucken',   -- 'optional' = nicht summieren
  parent_id       uuid NULL                 -- Hierarchie für Pauschal-/Zeithonorar
);

CREATE TABLE beleg (                         -- Angebot / Rechnung, unveränderlich nach Erstellung
  id            uuid PRIMARY KEY,
  ansatz_id     uuid REFERENCES honoraransatz,
  typ           text CHECK (typ IN ('angebot','abschlag','teil','schluss','storno')),
  nummer        text UNIQUE,
  datum         date,
  leistungszeitraum daterange,
  eingabe_snapshot   jsonb NOT NULL,
  ergebnis_snapshot  jsonb NOT NULL,        -- inkl. Rechenweg
  netto numeric(14,2), ust numeric(14,2), brutto numeric(14,2),
  abzug_vorrechnungen numeric(14,2), zahlbetrag numeric(14,2),
  status        text DEFAULT 'offen',
  pdf_pfad      text
);
```

---

## 5. Stammdaten: Leistungsbilder und Regelparameter

### 5.1 Objekt- und Fachplanung (Teile 3 und 4)

| Leistungsbild | Leistungsbild-§ / Tafel-§ | Zonen | LPH 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | Umbau max. |
|---|---|:-:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| Gebäude | § 34 / § 35 | 5 | 2 | 7 | 15 | 3 | 25 | 10 | 4 | 32 | 2 | 33 % |
| Innenräume | § 34 / § 35 | 5 | 2 | 7 | 15 | 2 | 30 | 7 | 3 | 32 | 2 | 50 % |
| Freianlagen | § 39 / § 40 | 5 | 3 | 10 | 16 | 4 | 25 | 7 | 3 | 30 | 2 | 33 % |
| Ingenieurbauwerke | § 43 / § 44 | 5 | 2 | 20¹ | 25 | 5² | 15² | 13 | 4 | 15 | 1 | 33 % |
| Verkehrsanlagen | § 47 / § 48 | 5 | 2 | 20 | 25 | 8 | 15 | 10 | 4 | 15 | 1 | 33 % |
| Tragwerksplanung | § 51 / § 52 | 5 | 3 | 10 | 15 | 30 | 40³ | 2 | – | – | – | 50 % |
| Technische Ausrüstung | § 55 / § 56 | 3 | 2 | 9 | 17 | 2 | 22⁴ | 7 | 5 | 35 | 1 | 50 % |

¹ § 43 Abs. 2: LPH 2 = **10 %** bei Objekten nach § 41 Nr. 6 und 7, die eine Tragwerksplanung erfordern.
² § 43 Abs. 3 (Textform): LPH 4 = **5–8 %** bei eigenständigem Planfeststellungsverfahren, LPH 5 = **15–35 %** bei überdurchschnittlichem Aufwand an Ausführungszeichnungen.
³ § 51 Abs. 2–4: LPH 5 = **30 %** im Stahlbetonbau ohne Schalpläne oder im Holzbau mit unterdurchschnittlichem Schwierigkeitsgrad; **20 %**, wenn nur Schalpläne beauftragt sind; bei sehr enger Bewehrung **bis +4 %**. Für Ingenieurbauwerke nach § 41 Nr. 6 und 7 nur LPH 2–6 (LPH 1 ist im Leistungsbild Ingenieurbauwerke enthalten).
⁴ § 55 Abs. 2: LPH 5 **−4 %**, wenn Schlitz- und Durchbruchspläne **oder** die Prüfung der Montage- und Werkstattpläne nicht beauftragt sind (je weggefallener Leistung).

**Umbauzuschlag:** Liegt keine Vereinbarung in Textform vor, gelten **20 %** ab durchschnittlichem Schwierigkeitsgrad als vereinbart (§ 6 Abs. 2 Satz 4). Der Zuschlag wird auf das ermittelte Honorar (Grundleistungen) gerechnet.

### 5.2 Anrechenbare Kosten je Leistungsbild (Kostenregeln)

Grundlage: DIN 276-1:2008-12 (§ 4 Abs. 1 Satz 3), netto ohne USt (§ 4 Abs. 1 Satz 4). Basis ist die **Kostenberechnung**, ersatzweise die **Kostenschätzung** (§ 6 Abs. 1 Nr. 2).

| Regel-ID | Leistungsbild | Anrechenbar | Bedingt / anteilig | Nicht anrechenbar (wenn nicht geplant/überwacht) |
|---|---|---|---|---|
| `GEB_33` | Gebäude, Innenräume (§ 33) | KG 300 voll | KG 400, die der AN **nicht** fachlich plant/überwacht: voll bis 25 % der sonstigen anr. Kosten, darüber zur Hälfte. Selbst geplante Technik: voll | KG 100, 200 (nichtöffentl. Erschl.), 600 (Ausstattung, Kunstwerke) |
| `FA_38` | Freianlagen (§ 38) | KG 500 (Außenanlagen) inkl. der Bauwerke nach § 38 Abs. 1 Nr. 1–8 | – | Gebäude, Kosten nach § 33 Abs. 3, Unter-/Oberbau von Fußgängerbereichen (außer Oberflächenbefestigung) |
| `IBW_42` | Ingenieurbauwerke (§ 42) | Baukonstruktion; Maschinentechnik, wenn geplant/überwacht | Technische Anlagen wie `GEB_33` (25-%-Regel) | Herrichten, Erschließung, Außenanlagen, Leitungsumlegung, Verkehrsregelung, Ausstattung/Nebenanlagen |
| `VA_46` | Verkehrsanlagen (§ 46) | Baukonstruktion; Ausstattung inkl. Entwässerung, wenn geplant/überwacht | Technik 25-%-Regel. **Nur LPH 1–7 und 9:** Erdarbeiten bis 40 % der sonstigen anr. Kosten; 10 % der Kosten von Ingenieurbauwerken, die nicht nach § 43 beauftragt sind; Mehrstreifigkeit: 3-streifig 85 %, 4-streifig 70 %, > 4 Streifen 60 %; 2 Gleise mit gemeinsamem Planum 90 % | Herrichten, Erschließung, Außenanlagen, Leitungen, Nebenanlagen, Verkehrsregelung |
| `TW_50` | Tragwerksplanung (§ 50) | Gebäude: **55 %** KG 300 + **10 %** KG 400. Ingenieurbauwerke (oder Gebäude mit hohem Gründungs-/Tragwerksanteil per Textform): **90 %** KG 300 + **15 %** KG 400 | Traggerüste: Herstellkosten inkl. Baustelleneinrichtung; weitere Kosten frei vereinbar (Abs. 5) | – |
| `TA_54` | Technische Ausrüstung (§ 54) | Summe der anr. Kosten **je Anlagengruppe** (KG 410–480 ≙ Gruppen 1–8) | Bauteile in Baukonstruktion per Textform (Abs. 5); Mehrzonen-Gruppen nach § 56 Abs. 4 | nichtöffentliche Erschließung, Technik in Außenanlagen |
| `WS_123` | Wärmeschutz/Energiebilanz (Anl. 1.2.3) | wie `GEB_33`, Zone nach § 35 | – | – |
| `BA_124` | Bauakustik (Anl. 1.2.4) | KG 300 + KG 400 | besondere Bauausführungen per Vereinbarung | – |
| `RA_125` | Raumakustik (Anl. 1.2.5) | (KG 300 + KG 400) ÷ BRI Gebäude × Rauminhalt Innenraum + KG 610 des Raums | je Innenraum getrennt | – |
| `GT_132` | Geotechnik (Anl. 1.3.2) | anr. Kosten der Tragwerksplanung (§ 50 Abs. 1–3) für Bauwerk **und** Baugrube | – | – |
| `BV_145` | Bauvermessung (Anl. 1.4.5) | Herstellkosten: Ingenieurbauwerke 100 %, Gebäude und Verkehrsanlagen 80 % | – | – |

> **Wichtig für die Implementierung:** Bei Verkehrsanlagen gibt es **zwei Bezugswerte**: einen für LPH 1–7 und 9 (mit Erdbau-, IBW- und Streifenregeln) und einen für LPH 8 (ohne diese Kürzungen). Der Rechenkern muss deshalb je LPH eine eigene Kostenbasis zulassen (`leistungsphase.kostenbasis`).

**Mitzuverarbeitende Bausubstanz (§ 2 Abs. 7, § 4 Abs. 3):** Umfang und Wert werden zum Zeitpunkt der Kostenberechnung (sonst Kostenschätzung) objektbezogen ermittelt, in Textform vereinbart und zu den anrechenbaren Kosten **addiert**. Im Modul ist das ein eigenes Feld `mvb_betrag`. Ein Assistent kann optional nach dem Schema *Menge × Wert je Einheit × Erhaltungsfaktor* rechnen (siehe Funktionsübersicht, Kap. 6.3).

### 5.3 Honorarzonen – Punktsysteme

Die Zone wird im Normalfall **frei** gewählt oder über die **Objektliste** der jeweiligen Anlage bestimmt. Bei Zweifeln wird gepunktet:

| Leistungsbild | Merkmale (max. Punkte) | Zone I | II | III | IV | V |
|---|---|---|---|---|---|---|
| Gebäude § 35 Abs. 4 | Einbindung Umgebung 6 · Funktionsbereiche 9 · gestalterisch 9 · konstruktiv 6 · techn. Ausrüstung 6 · Ausbau 6 | ≤ 10 | 11–18 | 19–26 | 27–34 | 35–42 |
| Innenräume § 35 Abs. 5 | Funktionsbereiche 6 · Lichtgestaltung 6 · Raumzuordnung/-proportion 6 · techn. Ausrüstung 6 · Farb-/Material 9 · konstr. Detail 9 | ≤ 10 | 11–18 | 19–26 | 27–34 | 35–42 |
| Freianlagen § 40 Abs. 3 | Einbindung 8 · Natur/Landschaft 8 · Funktionsbereiche 6 · gestalterisch 8 · Ver-/Entsorgung 6 | ≤ 8 | 9–15 | 16–22 | 23–29 | 30–36 |
| Ingenieurbauwerke § 44 Abs. 3 | Geologie/Baugrund 5 · techn. Ausrüstung 5 · Einbindung 5 · Funktionsbereiche/Konstruktion 10 · fachspez. Bedingungen 15 | ≤ 10 | 11–17 | 18–25 | 26–33 | 34–40 |
| Verkehrsanlagen § 48 Abs. 3 | Geologie/Baugrund 5 · techn. Ausrüstung 5 · Einbindung 15 · Funktionsbereiche/Konstruktion 10 · fachspez. Bedingungen 5 | ≤ 10 | 11–17 | 18–25 | 26–33 | 34–40 |
| Tragwerksplanung § 52 Abs. 3 | **keine Punkte** – Mehrzahl der Bewertungsmerkmale aus Anlage 14.2 | | | | | |
| Technische Ausrüstung § 56 | **keine Punkte** – Merkmale und Objektliste Anlage 15.2; 3 Zonen | | | | | |
| Flächennutzungs-/Bebauungsplan § 20/§ 21 | 6 Merkmale, je 1 (gering) / 2 (durchschn.) / 3 (hoch) | ≤ 9 | 10–14 | 15–18 | | |
| Landschafts-, Grünordnungs-, Landschaftsrahmen-, Begleitplan §§ 28–31, UVS (Anl. 1.1.2) | 6 Merkmale, 4 × max. 6 und 2 × max. 9 (Gewichtung je Plan verschieden) | ≤ 16 | 17–30 | 31–42 | | |
| Pflege- und Entwicklungsplan § 32 | fachl. Vorgaben 4 · Flora 9 · Fauna 9 · Beeinträchtigungen 6 · Zielaussagen/Maßnahmen 6 | ≤ 13 | 14–24 | 25–34 | | |
| Planungsbegleitende Vermessung Anl. 1.4.3 | 6 Merkmale (2–5 · 2–5 · 2–5 · 1–10 · 1–15 · 1–15 Punkte) | ≤ 13 | 14–23 | 24–34 | 35–44 | 45–55 |
| Bauvermessung Anl. 1.4.6 | Merkmale nach Anl. 1.4.6 | ≤ 14 | 15–25 | 26–37 | 38–48 | 49–60 |

### 5.4 Flächenplanung und Anlage 1 – Leistungsphasen

| Leistungsbild | Tafel | Bezugsgröße | Phasen (Prozent) |
|---|---|---|---|
| Flächennutzungsplan § 18 | § 20 | ha | Vorentwurf 60 · Entwurf 30 · Plan zur Beschlussfassung 10 |
| Bebauungsplan § 19 | § 21 | ha | 60 · 30 · 10 |
| Landschaftsplan § 23, Grünordnungsplan § 24, Landschaftsrahmenplan § 25, LBP § 26, PEP § 27 | §§ 28–32 | ha | 3 · 37 · 50 · 10 |
| Umweltverträglichkeitsstudie Anl. 1.1.1 | Anl. 1.1.2 | ha | 3 · 37 · 50 · 10 |
| Bauphysik Anl. 1.2.2 (Wärmeschutz, Bauakustik, Raumakustik) | Anl. 1.2.3 / 1.2.4 / 1.2.5 | € | 3 · 20 · 40 · 6 · 27 · 2 · 2 |
| Geotechnik Anl. 1.3.3 | Anl. 1.3.4 | € | Teilleistung a 15 · b 35 · c 50 |
| Planungsbegleitende Vermessung Anl. 1.4.4 | Anl. 1.4.8 (VE) | VE | 5 · 20 · 65 · 10 |
| Bauvermessung Anl. 1.4.7 | Anl. 1.4.8 (€) | € | 2 · 5 · 16 · 62 (bei Gebäuden 45–62) · 15 |

**Verrechnungseinheiten (Anl. 1.4.2 Abs. 3):** VE = Σ (Fläche [ha] × VE/ha der Flächenklasse). Flächenklassen nach Punktdichte: bis 50 Pkt/ha → 40 VE; 51–73 → 50; 74–100 → 60; 101–131 → 70; 132–166 → 80; 167–203 → 90; 204–244 → 100; 245–335 → 120; 336–494 → 150; 495–815 → 200; 816–1.650 → 300; 1.651–4.000 → 500; 4.001–9.000 → 800.

---

## 6. Rechenkern – Schritt für Schritt

### 6.1 Schritt 1 – Bezugswert ermitteln

```ts
interface KostenEingabe {
  kg: Record<string, number>;         // DIN-276-Kostengruppen netto, z. B. {"300": 1_000_000, "400": 400_000}
  technikSelbstGeplant: boolean;      // für § 33 Abs. 2 / § 42 Abs. 2 / § 46 Abs. 2
  anrechenbarkeitJeKg?: Record<string, number>;  // 0..1, Übersteuerung je KG (frei vereinbar)
}
```

Algorithmus für `GEB_33`:

1. `sonstige = KG300 (+ ggf. KG500/600, soweit vom AN geplant und vereinbart)`
2. `technik = KG400`
3. Wenn `technikSelbstGeplant` → `anrechenbar = sonstige + technik`
4. sonst → `anrechenbar = sonstige + min(technik, 0,25 × sonstige) + max(0, technik − 0,25 × sonstige) / 2`
5. `+ mvb_betrag`

*Beispiel:* KG 300 = 1.000.000 €, KG 400 = 400.000 € (nicht selbst geplant) → 250.000 € + 150.000 € / 2 = **325.000 €** anrechenbare Technik → **1.325.000 €** gesamt.

Alle Regeln aus 5.2 werden als Strategie-Funktionen umgesetzt (`kostenregeln[regel_id](eingabe, optionen) → {standard, lph8?}`). Eine Übersteuerung (`bezugswert_manuell`) hat immer Vorrang. Sie wird im Beleg als „vereinbarte anrechenbare Kosten“ ausgewiesen.

### 6.2 Schritt 2 – Honorarzone

- Modus `frei` → Zahl 1…n
- Modus `punkte` → Summe der Merkmalpunkte gegen `zonen_schema.grenzen` (`zoneAusPunkten`)
- Validieren: Punkte je Merkmal ≤ `max_punkte`; Zone ≤ Anzahl Zonen der Tafel (TGA, Flächenplanung: 3)

### 6.3 Schritt 3 – Honorarsatz

| Bezeichnung | Wert `satz` |
|---|---|
| Basishonorarsatz (Default nach § 7 Abs. 1 Satz 2) | 0,00 |
| Viertelsatz | 0,25 |
| Mittelsatz | 0,50 |
| Dreiviertelsatz | 0,75 |
| Oberer Honorarsatz | 1,00 |
| Frei | 0…1 (Eingabe in %) |

Alternativ **Grundhonorar fest**: Die Tafel wird übersprungen. Zur Orientierung zeigt das Modul trotzdem Basis- und oberen Satz an.

### 6.4 Schritt 4 – Interpolation (§ 13)

1. Tafelstufen `x_u ≤ x ≤ x_o` suchen (aufsteigend sortiert).
2. Liegt `x` exakt auf einer Stufe → Tafelwert direkt verwenden.
3. Sonst `H_u`, `H_o` für Zone und Satz bilden und linear interpolieren (Formel Kap. 1).
4. **Außerhalb der Tafel** (unter der ersten oder über der letzten Stufe) regelt die HOAI kein Honorar. Das Honorar ist frei zu vereinbaren. Das Modul
   - wirft standardmäßig einen fachlichen Fehler `AUSSERHALB_TAFEL` mit der Aufforderung „Grundhonorar frei festlegen“,
   - bietet optional eine **lineare Extrapolation** des ersten/letzten Tafelabschnitts als unverbindlichen Vorschlag an (deutlich als „nicht HOAI“ gekennzeichnet),
   - kann später erweiterte Tafeln (z. B. RifT, eigene Tafeln) als zusätzliches Regelwerk nutzen.
5. Rechenweg speichern: `{x, x_u, x_o, H_u, H_o, zone, satz, ergebnis}`. Er wird im Angebot unter „Interpolation“ gedruckt.

### 6.5 Schritt 5 – Leistungsphasen und Teilleistungen

```
Phasenhonorar_i = Grundhonorar(Kostenbasis der LPH i) × p_i / 100
p_i (Angebot)  = vereinbart_proz
p_i (Rechnung) = erbracht_proz        (≤ vereinbart_proz, Warnung sonst)
```

Regeln, die der Kern beachten muss:

| Regel | Umsetzung |
|---|---|
| **§ 8 Abs. 1** – nicht alle LPH beauftragt | nur gewählte LPH zählen; Textform-Hinweis |
| **§ 8 Abs. 2** – nicht alle Grundleistungen einer LPH | `vereinbart_proz = Σ Teilleistungs-%` der beauftragten Grundleistungen (Vorschlag aus Anhang B, editierbar) |
| **§ 9 Abs. 1** – Vor- oder Entwurfsplanung als Einzelleistung | Vorplanung höchstens `p_LPH1 + p_LPH2`; Entwurf höchstens `p_LPH2 + p_LPH3`; Textform |
| **§ 9 Abs. 3** – Objektüberwachung als Einzelleistung (Gebäude, TGA) | höchstens `p_LPH1 + p_LPH2 + p_LPH8` |
| **§ 10 Abs. 2** – Wiederholung von Grundleistungen ohne Kostenänderung | zusätzliche Position „Wiederholte LPH x“ mit vereinbartem Anteil |
| **§ 10 Abs. 1** – Änderung des Leistungsumfangs mit Kostenänderung | neues Leistungsbild/Ansatz oder geänderter Bezugswert für die betroffenen Grundleistungen (siehe Funktionsübersicht Kap. 17) |
| Sonderprozente | Spannen aus `prozent_min/max` (IBW LPH 4/5, Tragwerk LPH 5, TGA LPH 5, Bauvermessung LPH 4) |
| **„Anteilig“-Darstellung** | Erbracht wird optional als Anteil der vereinbarten LPH eingegeben (z. B. 50 % von 3 % = 1,5 %) |

**Teilleistungen (Anhang B):** Die Werte sind Empfehlungen in Prozent des Gesamthonorars. Sie summieren sich je LPH zur HOAI-Bewertung. Typische Verwendung:

- **Angebot bei Teilbeauftragung:** Haken je Grundleistung setzen → LPH-Prozent wird summiert.
- **Rechnung nach Leistungsstand:** Erbracht-Prozent je Grundleistung → präzisere Abschlagsrechnungen.
- **Kündigung / Sonderkündigung § 650r BGB:** Abrechnung der bis dahin erbrachten Grundleistungen.

### 6.6 Schritt 6 – Zu- und Abschläge auf das Grundleistungshonorar

| Zuschlag | Basis | Regel |
|---|---|---|
| Umbau/Modernisierung (§ 6 Abs. 2) | Σ Phasenhonorare | vereinbarter %-Satz ≤ `umbau_max_prozent`; ohne Textform 20 % ab durchschnittlicher Schwierigkeit |
| Instandsetzung/-haltung (§ 12 Abs. 2) | LPH 8 | LPH-8-Prozent um bis zu 50 % seiner Bewertung erhöhen (z. B. 32 % → max. 48 %) |
| Wiederholungen (§ 11 Abs. 3/4) | LPH 1–6 | Faktor 1. Objekt 100 %; 1.–4. Wiederholung 50 %; 5.–7. 40 %; ab 8. 10 % |
| Mehrere vergleichbare Objekte (§ 11 Abs. 2) | Bezugswert | **Summe** der anrechenbaren Kosten in **einer** Berechnung statt getrennter Leistungsbilder |
| Mehrere Objekte allgemein (§ 11 Abs. 1) | – | je Objekt eigenes `honorar_lb` |
| Gebäude + Freianlagen (§ 37 Abs. 1) | – | Freianlagen unter 7.500 € anrechenbar → nicht getrennt berechnen (Hinweis) |
| Gebäude + Innenräume (§ 37 Abs. 2) | – | kein gesondertes Innenraum-Honorar für denselben AN (Validierung) |
| Technische Ausrüstung, Gruppe in mehreren Zonen (§ 56 Abs. 4) | Grundhonorar | Σ_z [ Honorar(Σ Kosten der Gruppe, Zone z) × Kosten_z / Σ Kosten ] |
| Freie Zu-/Abschläge | wählbar | prozentual / Menge × EP / pauschal (EuGH C-377/17: Spielraum der Vertragsfreiheit) |

**Reihenfolge der Berechnung je Leistungsbild:**

```
GH        = Interpolation (oder fest)
LPH-Summe = Σ GH × p_i × Wiederholungsfaktor_i(LPH 1–6) (+ § 12-Aufschlag LPH 8)
Umbau     = LPH-Summe × umbau_prozent
Grundleistungshonorar = LPH-Summe + Umbau
+ Besondere Leistungen (Basis: GH, LPH-Summe, einzelne LPH oder pauschal)
± freie Zu-/Abschläge
+ Pauschal-/Zeithonorare
+ Nebenkosten (§ 14)
= Summe Leistungsbild netto
```

### 6.7 Schritt 7 – Besondere Leistungen, Zeit- und Pauschalhonorar, Nebenkosten

- **Besondere Leistungen (§ 3 Abs. 2):** frei vereinbar, nicht abschließend. Datenquelle für Vorschläge sind die Listen der Anlagen 9–15 als Vorlagenkatalog. Berechnung prozentual (wählbare Basis), mengenbezogen oder pauschal.
- **Zeithonorar:** Stundensatz je Rolle × Stunden. Ist-Stunden können aus der ProjectPulse-Zeiterfassung übernommen werden. Jeder übernommene Eintrag bekommt einen Zeitstempel gegen Doppelabrechnung.
- **Pauschalhonorar:** hierarchische Positionen. Die Summe ergibt sich aus den Unterpositionen.
- **Nebenkosten (§ 14):** nach Einzelnachweis (Standard, wenn nichts in Textform vereinbart ist) oder pauschal (z. B. % des Honorars). Katalog: Versand/Daten, Vervielfältigung, Baustellenbüro, Fahrten über 15 km Umkreis (steuerliche Pauschalen), Trennungsentschädigung, Reiseaufwand, Fremdleistungen Dritter. Beträge **netto ohne abziehbare Vorsteuer**.

### 6.8 Schritt 8 – Summen und Umsatzsteuer

```
  Σ Leistungsbilder netto
± Sonderpositionen (ansatzweit, z. B. Nachlass −3 %)
± Rundung (optional, z. B. auf volle 10 €)
= Nettohonorar
+ USt (§ 16; Ansatz-USt-Satz; 0 % bei § 19 UStG)
= Bruttohonorar
± Brutto-Zu-/Abschläge
+ Durchlaufende Posten (§ 16 Abs. 2, ohne USt-Bezug)
= Angebotssumme  |  Rechnung: − Abzug Vorrechnungen − Sicherheitseinbehalt = Zahlbetrag
```

### 6.9 Rundung

- Intern **ungerundet** rechnen, Ausgabe je Position auf Cent runden.
- Die gerundeten Positionen ergeben nicht immer exakt die gerundete Summe. *Beispiel Test T10:* Die 9 gerundeten LPH-Beträge ergeben 51.440,52 €, das ungerundete Grundhonorar 51.440,50 €. Entscheiden und dokumentieren:
  - **Variante A (empfohlen):** Summen aus den **gerundeten** Positionen bilden (das Dokument ist in sich stimmig).
  - **Variante B:** Rundungsdifferenz auf die größte Position verteilen.
- Optionale Endrundung als eigene Position (keine / Netto fest / Brutto fest / auf 10, 100, 1.000 €).

### 6.10 Ergebnisstruktur

```ts
interface Ergebnis {
  leistungsbilder: Array<{
    id: string; bezugswert: number; bezugswertLph8?: number; zone: number; satz: number;
    grundhonorar: number; interpolation: InterpolationsErgebnis['rechenweg'] & { status: string };
    phasen: Array<{ lph: number; prozent: number; betrag: number; teilleistungen?: … }>;
    zuschlaege: Array<{ art: string; basis: number; prozent?: number; betrag: number }>;
    positionen: Array<{ id: string; art: string; betrag: number; optional: boolean }>;
    summeNetto: number;
  }>;
  sonderpositionen: …; rundung: number;
  netto: number; ust: number; brutto: number;
  durchlaufend: number; summe: number;
  hinweise: Array<{ code: string; text: string; schwere: 'info'|'warnung'|'fehler' }>;
}
```

---

## 7. Angebot, Rechnung, Abschlagsrechnungen

| Thema | Umsetzung |
|---|---|
| Modus | `angebot` rechnet mit `vereinbart`, `rechnung` mit `erbracht` (alle Positionsarten haben beide Werte) |
| Abschlagsrechnungen | § 15 HOAI verweist auf **§ 632a BGB**. Jede Rechnung weist den **kumulierten** Leistungsstand aus und zieht alle Vorrechnungen (netto, USt, brutto) ab |
| Schlussrechnung | Fälligkeit nach **§ 650g Abs. 4 BGB** (Abnahme + prüffähige Schlussrechnung). Prüffähigkeit: Rechenweg, Bezugswert, Zone, Satz, LPH-Prozente drucken |
| Sicherheitseinbehalt | % vom Gesamthonorar (brutto, vor Abzug), % vom Rechnungsbetrag oder pauschal; offener Einbehalt aus letzter Rechnung |
| USt-Wechsel | Rechnung mit dem Satz des Leistungszeitpunkts. Bei kumulativer Abrechnung Vorrechnungen mit abweichendem Satz nachversteuern bzw. mindern |
| Storno | Belege sind unveränderlich. Korrekturen nur per Stornorechnung (negativ) und Neuerstellung (GoBD-fähig) |
| Nummernkreise | Präfix + Jahr + laufende Nummer, datenbankweit eindeutig, ohne Lücken |
| Snapshot | Beim Erstellen `eingabe_snapshot` + `ergebnis_snapshot` + PDF speichern |

**Rechnungsbetrag (kumulativ):**

```
Leistung kumuliert (netto)        = Ergebnis im Modus 'rechnung'
− bereits berechnet (netto)       = Σ netto aller nicht stornierten Vorrechnungen
= Rechnungsbetrag netto
+ USt
= Rechnungsbetrag brutto
− Sicherheitseinbehalt (Differenz zum bisherigen Einbehalt)
= Zahlbetrag
```

---

## 8. API-Entwurf

| Methode | Pfad | Zweck |
|---|---|---|
| GET | `/api/regelwerke` | Liste der Regelwerke |
| GET | `/api/regelwerke/{id}/leistungsbilder` | Leistungsbilder inkl. LPH, Zonenschema, Kostenregel |
| GET | `/api/honorartafeln/{id}` | Tafelwerte |
| POST | `/api/honorar/berechnen` | **zustandslose** Berechnung: Body = Eingabe, Antwort = `Ergebnis` (für Live-Vorschau/externe Nutzung) |
| GET/POST | `/api/projekte/{pid}/ansaetze` | Honoraransätze lesen/anlegen |
| PATCH | `/api/ansaetze/{aid}` | Kopf ändern (USt, Name …) |
| POST/PATCH/DELETE | `/api/ansaetze/{aid}/leistungsbilder[/{lbid}]` | Leistungsbilder pflegen |
| PUT | `/api/leistungsbilder/{lbid}/phasen` | LPH vereinbart/erbracht inkl. Teilleistungen |
| POST/PATCH/DELETE | `/api/ansaetze/{aid}/positionen[/{posid}]` | Besondere Leistungen, Nebenkosten … |
| GET | `/api/ansaetze/{aid}/ergebnis?modus=angebot\|rechnung` | serverseitige Berechnung aus gespeicherten Daten |
| POST | `/api/ansaetze/{aid}/belege` | Angebot/Rechnung erzeugen (Snapshot + PDF) |
| POST | `/api/belege/{bid}/storno` | Stornorechnung |
| POST | `/api/belege/{bid}/zahlungen` | Zahlungseingang |

**Beispiel `POST /api/honorar/berechnen`:**

```json
{
  "regelwerk": "HOAI2021",
  "modus": "angebot",
  "ustSatz": 19,
  "leistungsbilder": [{
    "leistungsbild": "HOAI2021_GEB",
    "kosten": { "kg": { "300": 1000000, "400": 400000 }, "technikSelbstGeplant": false },
    "mvb": 0,
    "zone": { "modus": "frei", "wert": 3 },
    "satz": 0,
    "phasen": [ {"lph":1,"vereinbart":2}, {"lph":2,"vereinbart":7}, {"lph":3,"vereinbart":15},
                {"lph":4,"vereinbart":3}, {"lph":5,"vereinbart":25}, {"lph":6,"vereinbart":10},
                {"lph":7,"vereinbart":4}, {"lph":8,"vereinbart":32}, {"lph":9,"vereinbart":2} ],
    "umbauProzent": 0,
    "positionen": [
      {"art":"nebenkosten","berechnung":"prozent","basis":"grundleistungshonorar","vereinbart":{"prozent":3}}
    ]
  }]
}
```

---

## 9. Benutzeroberfläche

**Honorar-Wizard (neuer Ansatz):**

1. **Leistungsbild wählen** – Regelwerk → Leistungsbild, Zusatzbezeichnung („Haus A“)
2. **Bezugswert** – DIN-276-Eingabe (KG 1. und 2. Ebene, netto/brutto umschaltbar) *oder* direkter Betrag; Checkbox „Technik selbst geplant“; mvB; Live-Anzeige: anrechenbare Kosten + Grundhonorar
3. **Honorarzone** – Dropdown oder Punktetabelle mit Schiebereglern je Merkmal → Zone wird live angezeigt
4. **Honorarsatz** – Segment-Buttons (Basis/¼/½/¾/oben/frei) + Spannenanzeige „von … bis … €“
5. **Leistungsphasen** – Tabelle mit Spalten *HOAI % · vereinbart % · erbracht % · Betrag*; aufklappbar je LPH für Teilleistungen (Anhang B)
6. **Zuschläge & Positionen** – Umbauzuschlag (mit Max-Anzeige), Besondere Leistungen aus Katalog, Nebenkosten
7. **Zusammenfassung** – Summenblock und Warnhinweise; Button „Angebot erstellen“

**Weitere Ansichten:** Leistungsbildübersicht je Ansatz (Matrix LB × LPH zum schnellen Abhaken), Rechenweg-Panel (Interpolation transparent), Rechnungsabzugstabelle, Zahlungsübersicht.

**UX-Details:** Autosave; grünes Häkchen für befüllte Rubriken; Zahleneingabe im deutschen Format (1.234,56); Prozentfelder mit 2 bis 4 Nachkommastellen; Tastaturbedienung in Tabellen.

---

## 10. Validierungen und Warnhinweise

| Code | Schwere | Auslöser | Text (Vorschlag) |
|---|---|---|---|
| `AUSSERHALB_TAFEL` | Fehler | Bezugswert < erster oder > letzter Tafelwert | „Die anrechenbaren Kosten liegen außerhalb der Honorartafel. Bitte Grundhonorar frei vereinbaren.“ |
| `KEINE_KOSTENBERECHNUNG` | Info | nur Kostenschätzung vorhanden | „Honorar auf Basis der Kostenschätzung (§ 6 Abs. 1).“ |
| `TEXTFORM_FEHLT` | Warnung | Satz > 0, Umbau ≠ 20 %, § 8/§ 9/§ 12-Regeln ohne Häkchen „in Textform vereinbart“ | „Ohne Vereinbarung in Textform gilt der Basishonorarsatz (§ 7 Abs. 1).“ |
| `VERBRAUCHERHINWEIS` | Warnung | `verbraucher = true` | „Hinweis nach § 7 Abs. 2 HOAI in Textform vor Vertragsschluss erforderlich.“ (Textbaustein im Angebot) |
| `UMBAU_UEBER_MAX` | Warnung | Umbau-% > Höchstwert des LB | „Zuschlag über dem HOAI-Orientierungswert (… %).“ |
| `ERBRACHT_GT_VEREINBART` | Warnung | erbracht > vereinbart | „Erbrachter Anteil übersteigt den vereinbarten.“ |
| `LPH_SUMME_UNGLEICH_100` | Info | Σ vereinbart ≠ 100 % bei Vollbeauftragung | – |
| `SPANNE_VERLETZT` | Fehler | LPH-% außerhalb `prozent_min/max` | – |
| `INNENRAUM_DOPPELT` | Fehler | § 37 Abs. 2 | „Innenräume beim selben Gebäude-Auftragnehmer nicht gesondert berechnen.“ |
| `FREIANLAGE_KLEIN` | Info | Freianlagen < 7.500 € bei Gebäudeauftrag | „Getrennte Berechnung entfällt (§ 37 Abs. 1).“ |
| `ZONE_PUNKTE_UEBER_MAX` | Fehler | Merkmalpunkte > Maximum | – |

---

## 11. Tests und Testvektoren

Die Werte unten wurden mit der Referenzimplementierung (Anhang C) und den Tafeln aus Anhang A berechnet und stichprobenartig von Hand nachgerechnet. Sie gehören 1:1 in die Unit-Tests.

| Nr. | Eingabe | Erwartet |
|---|---|---|
| T1 | § 35 Gebäude, 400.000 €, Zone III, Basishonorarsatz | **51.440,50 €** |
| T2 | wie T1, Mittelsatz (0,5) | **57.798,50 €** |
| T3 | wie T1, oberer Satz | **64.156,50 €** |
| T4 | § 35, 100.000 €, Zone I, Basis (exakter Tafelwert) | **10.790,00 €** |
| T5 | § 35, 25.000.000 €, Zone V, oberer Satz (Tafelrand) | **3.053.358,00 €** |
| T6 | § 35, 20.000 € | Fehler `AUSSERHALB_TAFEL` |
| T7 | § 35, 30 Mio. €, Zone III, Basis, Extrapolation aktiv | 2.354.793,00 € (Status „oberhalb“, nur Vorschlag) |
| T8 | § 33 Abs. 2: KG 300 = 1.000.000 €, KG 400 = 400.000 € (nicht selbst geplant) | anrechenbar KG 400: **325.000,00 €** |
| T9 | wie T8, KG 400 = 200.000 € | **200.000,00 €** (unter 25-%-Grenze) |
| T10 | T1 mit LPH 1–9 (2/7/15/3/25/10/4/32/2 %) | 1.028,81 · 3.600,84 · 7.716,08 · 1.543,22 · 12.860,13 · 5.144,05 · 2.057,62 · 16.460,96 · 1.028,81; Summe ungerundet **51.440,50 €** (Summe der gerundeten Werte 51.440,52 €, siehe 6.9) |
| T11 | Umbauzuschlag 20 % auf T10 | **10.288,10 €** |
| T12 | § 50 Abs. 1: KG 300 = 1.000.000 €, KG 400 = 400.000 € → 590.000 €; § 52 Zone III Basis | anrechenbar **590.000,00 €**; Honorar **50.669,48 €** |
| T13 | § 56 Abs. 4: Anlagengruppe 300.000 € Zone II + 100.000 € Zone III, Basis | **83.615,70 €** |
| T14 | § 21 Bebauungsplan 12 ha, Zone II, Basis | **51.854,80 €** |
| T15 | Wiederholungsfaktor n = 0…9 | 1 · 0,5 · 0,5 · 0,5 · 0,5 · 0,4 · 0,4 · 0,4 · 0,1 · 0,1 |
| T16 | Gebäude 24 Punkte | Zone **III** |

**Nachrechnung T1:** 300.000 € → 39.981 €; 500.000 € → 62.900 € (Zone III „von“). 39.981 + (62.900 − 39.981) × 100.000 / 200.000 = 51.440,50 €.

**Weitere Testarten**

- **Property-Tests:** Honorar steigt monoton mit Bezugswert, Zone und Satz. Bei exakten Tafelwerten ist das Ergebnis gleich dem Tafelwert.
- **Daten-Tests:** Für jede Tafel gilt: `bis(zone) == von(zone+1)` (HOAI-Konvention) und x streng steigend. Für jedes Leistungsbild ist Σ LPH-% = 100 und Σ Teilleistungen je LPH = LPH-%.
- **Snapshot-Tests:** PDF-relevante Ergebnisstruktur für 3–5 Musterprojekte.

---

## 12. Umsetzungsplan (Checkliste)

**Sprint 1 – Datenbasis**
- [ ] Tabellen aus Kap. 4.1 anlegen (Migration)
- [ ] Seed: `honorartafeln_hoai2021.json` (20 Tafeln) und `teilleistungen_siemon.json` (7 Leistungsbilder) importieren
- [ ] Seed: Leistungsbilder, LPH-Prozente, Spannen, Umbau-Maxima (Kap. 5.1/5.4), Zonenschemata (5.3)
- [ ] Daten-Tests (Kap. 11) grün

**Sprint 2 – Rechenkern**
- [ ] Paket `hoai-core` (Anhang C als Startpunkt) auf Decimal umstellen
- [ ] Kostenregeln `GEB_33`, `FA_38`, `IBW_42`, `VA_46` (inkl. LPH-8-Basis), `TW_50`, `TA_54`
- [ ] Zone, Satz, Interpolation inkl. Außerhalb-Behandlung
- [ ] LPH, Sonderprozente, § 8/§ 9, Teilleistungen
- [ ] Zuschläge (Umbau, § 11, § 12, § 56 Abs. 4), Positionen, Summen, USt, Rundung
- [ ] Hinweis-Engine (Kap. 10)
- [ ] Testvektoren T1–T16 grün

**Sprint 3 – Backend & API**
- [ ] CRUD Ansatz, Leistungsbild, Phasen, Positionen
- [ ] `POST /honorar/berechnen` (zustandslos) und `GET /ergebnis`
- [ ] Beleg-Service mit Nummernkreis, Snapshot, PDF (HTML-Template)

**Sprint 4 – Frontend**
- [ ] Wizard (Kap. 9) mit Live-Vorschau über `hoai-core` im Browser
- [ ] Leistungsbildübersicht/Matrix, Rechenweg-Panel
- [ ] Angebots-PDF mit Interpolation, Zone und Phasentabelle

**Sprint 5 – Abrechnung**
- [ ] Rechnungsmodus, kumulativer Abzug, Sicherheitseinbehalt, Storno, Zahlungseingänge
- [ ] Zahlungsübersicht / Offene Posten

**Sprint 6 – Integration ProjectPulse**
- [ ] LPH-Honorare → Budget je Projektphase (Controlling)
- [ ] Zeiterfassung → Zeithonorar, Reisekosten → Nebenkosten (mit Übernahme-Zeitstempel)

---

## 13. Spätere Erweiterungen

- **Weitere Regelwerke** über dieselben Tabellen: HOAI 2013 (für Altverträge vor 2021, § 57), AHO-Hefte (Projektsteuerung Heft 9, SiGeKo Heft 15, Brandschutz Heft 17, Energie Heft 23, Barrierefreiheit Heft 40), eigene Bürotafeln.
- **Freie Leistungsbilder** (ohne Tafel, nur Positionen) für Gutachten, Beratung, Pauschalaufträge.
- **Planungsänderungen** nach § 10 (Varianten A–C der Funktionsübersicht, Kap. 17).
- **DIN 276:2018 → 2008-Konvertierung**, GAEB-Import (X82) für Kostenermittlungen.
- **Honorarstatistik** über alle Projekte (vereinbart vs. erbracht vs. Ist-Stunden) für die Nachkalkulation.
- **XRechnung/ZUGFeRD**, GoBD-Export, Mahnwesen.

---

## Anhang A – Honorartafeln HOAI 2021 (Orientierungswerte, Euro netto)

> Je Zone zwei Spalten: **von** = Basishonorarsatz, **bis** = oberer Honorarsatz. Zwischenwerte: lineare Interpolation (§ 13). Die Werte liegen zusätzlich maschinenlesbar in `honorartafeln_hoai2021.json` vor (gleiche Struktur wie im Datenmodell, Kap. 4).

### §20 – Honorare für Grundleistungen bei Flächennutzungsplänen

`id: §20` · Bezugsgröße: Fläche [ha] · 3 Honorarzonen

| Fläche [ha] | I von | I bis | II von | II bis | III von | III bis |
|---:|---:|---:|---:|---:|---:|---:|
| 1.000 | 70.439 | 85.269 | 85.269 | 100.098 | 100.098 | 114.927 |
| 1.250 | 78.957 | 95.579 | 95.579 | 112.202 | 112.202 | 128.824 |
| 1.500 | 86.492 | 104.700 | 104.700 | 122.909 | 122.909 | 141.118 |
| 1.750 | 93.260 | 112.894 | 112.894 | 132.527 | 132.527 | 152.161 |
| 2.000 | 99.407 | 120.334 | 120.334 | 141.262 | 141.262 | 162.190 |
| 2.500 | 111.311 | 134.745 | 134.745 | 158.178 | 158.178 | 181.612 |
| 3.000 | 121.868 | 147.525 | 147.525 | 173.181 | 173.181 | 198.838 |
| 3.500 | 131.387 | 159.047 | 159.047 | 186.707 | 186.707 | 214.367 |
| 4.000 | 140.069 | 169.557 | 169.557 | 199.045 | 199.045 | 228.533 |
| 5.000 | 155.461 | 188.190 | 188.190 | 220.918 | 220.918 | 253.647 |
| 6.000 | 168.813 | 204.352 | 204.352 | 239.892 | 239.892 | 275.431 |
| 7.000 | 180.589 | 218.607 | 218.607 | 256.626 | 256.626 | 294.645 |
| 8.000 | 191.097 | 231.328 | 231.328 | 271.559 | 271.559 | 311.790 |
| 9.000 | 200.556 | 242.779 | 242.779 | 285.001 | 285.001 | 327.224 |
| 10.000 | 209.126 | 253.153 | 253.153 | 297.179 | 297.179 | 341.206 |
| 11.000 | 216.893 | 262.555 | 262.555 | 308.217 | 308.217 | 353.878 |
| 12.000 | 223.912 | 271.052 | 271.052 | 318.191 | 318.191 | 365.331 |
| 13.000 | 230.331 | 278.822 | 278.822 | 327.313 | 327.313 | 375.804 |
| 14.000 | 236.214 | 285.944 | 285.944 | 335.673 | 335.673 | 385.402 |
| 15.000 | 241.614 | 292.480 | 292.480 | 343.346 | 343.346 | 394.213 |

### §21 – Honorare für Grundleistungen bei Bebauungsplänen

`id: §21` · Bezugsgröße: Fläche [ha] · 3 Honorarzonen

| Fläche [ha] | I von | I bis | II von | II bis | III von | III bis |
|---:|---:|---:|---:|---:|---:|---:|
| 0,5 | 5.000 | 5.335 | 5.335 | 7.838 | 7.838 | 10.341 |
| 1 | 5.000 | 8.799 | 8.799 | 12.926 | 12.926 | 17.054 |
| 2 | 7.699 | 14.502 | 14.502 | 21.305 | 21.305 | 28.109 |
| 3 | 10.306 | 19.413 | 19.413 | 28.521 | 28.521 | 37.628 |
| 4 | 12.669 | 23.866 | 23.866 | 35.062 | 35.062 | 46.258 |
| 5 | 14.864 | 28.000 | 28.000 | 41.135 | 41.135 | 54.271 |
| 6 | 16.931 | 31.893 | 31.893 | 46.856 | 46.856 | 61.818 |
| 7 | 18.896 | 35.595 | 35.595 | 52.294 | 52.294 | 68.992 |
| 8 | 20.776 | 39.137 | 39.137 | 57.497 | 57.497 | 75.857 |
| 9 | 22.584 | 42.542 | 42.542 | 62.501 | 62.501 | 82.459 |
| 10 | 24.330 | 45.830 | 45.830 | 67.331 | 67.331 | 88.831 |
| 15 | 32.325 | 60.892 | 60.892 | 89.458 | 89.458 | 118.025 |
| 20 | 39.427 | 74.270 | 74.270 | 109.113 | 109.113 | 143.956 |
| 25 | 46.385 | 87.376 | 87.376 | 128.366 | 128.366 | 169.357 |
| 30 | 52.975 | 99.791 | 99.791 | 146.606 | 146.606 | 193.422 |
| 40 | 65.342 | 123.086 | 123.086 | 180.830 | 180.830 | 238.574 |
| 50 | 76.901 | 144.860 | 144.860 | 212.819 | 212.819 | 280.778 |
| 60 | 87.599 | 165.012 | 165.012 | 242.425 | 242.425 | 319.838 |
| 80 | 107.471 | 202.445 | 202.445 | 297.419 | 297.419 | 392.393 |
| 100 | 125.791 | 236.955 | 236.955 | 348.119 | 348.119 | 459.282 |

### §28 – Honorare für Grundleistungen bei Landschaftsplänen

`id: §28` · Bezugsgröße: Fläche [ha] · 3 Honorarzonen

| Fläche [ha] | I von | I bis | II von | II bis | III von | III bis |
|---:|---:|---:|---:|---:|---:|---:|
| 1.000 | 23.403 | 27.963 | 27.963 | 32.826 | 32.826 | 37.385 |
| 1.250 | 26.560 | 31.735 | 31.735 | 37.254 | 37.254 | 42.428 |
| 1.500 | 29.445 | 35.182 | 35.182 | 41.300 | 41.300 | 47.036 |
| 1.750 | 32.119 | 38.375 | 38.375 | 45.049 | 45.049 | 51.306 |
| 2.000 | 34.620 | 41.364 | 41.364 | 48.558 | 48.558 | 55.302 |
| 2.500 | 39.212 | 46.851 | 46.851 | 54.999 | 54.999 | 62.638 |
| 3.000 | 43.374 | 51.824 | 51.824 | 60.837 | 60.837 | 69.286 |
| 3.500 | 47.199 | 56.393 | 56.393 | 66.201 | 66.201 | 75.396 |
| 4.000 | 50.747 | 60.633 | 60.633 | 71.178 | 71.178 | 81.064 |
| 5.000 | 57.180 | 68.319 | 68.319 | 80.200 | 80.200 | 91.339 |
| 6.000 | 63.562 | 75.944 | 75.944 | 89.151 | 89.151 | 101.533 |
| 7.000 | 69.505 | 83.045 | 83.045 | 97.487 | 97.487 | 111.027 |
| 8.000 | 75.095 | 89.724 | 89.724 | 105.329 | 105.329 | 119.958 |
| 9.000 | 80.394 | 96.055 | 96.055 | 112.761 | 112.761 | 128.422 |
| 10.000 | 85.445 | 102.090 | 102.090 | 119.845 | 119.845 | 136.490 |
| 11.000 | 89.986 | 107.516 | 107.516 | 126.214 | 126.214 | 143.744 |
| 12.000 | 94.309 | 112.681 | 112.681 | 132.278 | 132.278 | 150.650 |
| 13.000 | 98.438 | 117.615 | 117.615 | 138.069 | 138.069 | 157.246 |
| 14.000 | 102.392 | 122.339 | 122.339 | 143.615 | 143.615 | 163.562 |
| 15.000 | 106.187 | 126.873 | 126.873 | 148.938 | 148.938 | 169.623 |

### §29 – Honorare für Grundleistungen bei Grünordnungsplänen

`id: §29` · Bezugsgröße: Fläche [ha] · 3 Honorarzonen

| Fläche [ha] | I von | I bis | II von | II bis | III von | III bis |
|---:|---:|---:|---:|---:|---:|---:|
| 1,5 | 5.219 | 6.067 | 6.067 | 6.980 | 6.980 | 7.828 |
| 2 | 6.008 | 6.985 | 6.985 | 8.036 | 8.036 | 9.013 |
| 3 | 7.450 | 8.661 | 8.661 | 9.965 | 9.965 | 11.175 |
| 4 | 8.770 | 10.195 | 10.195 | 11.730 | 11.730 | 13.155 |
| 5 | 10.006 | 11.632 | 11.632 | 13.383 | 13.383 | 15.009 |
| 10 | 15.445 | 17.955 | 17.955 | 20.658 | 20.658 | 23.167 |
| 15 | 20.183 | 23.462 | 23.462 | 26.994 | 26.994 | 30.274 |
| 20 | 24.513 | 28.496 | 28.496 | 32.785 | 32.785 | 36.769 |
| 25 | 28.560 | 33.201 | 33.201 | 38.199 | 38.199 | 42.840 |
| 30 | 32.394 | 37.658 | 37.658 | 43.326 | 43.326 | 48.590 |
| 40 | 39.580 | 46.011 | 46.011 | 52.938 | 52.938 | 59.370 |
| 50 | 46.282 | 53.803 | 53.803 | 61.902 | 61.902 | 69.423 |
| 75 | 61.579 | 71.586 | 71.586 | 82.362 | 82.362 | 92.369 |
| 100 | 75.430 | 87.687 | 87.687 | 100.887 | 100.887 | 113.145 |
| 125 | 88.255 | 102.597 | 102.597 | 118.042 | 118.042 | 132.383 |
| 150 | 100.288 | 116.585 | 116.585 | 134.136 | 134.136 | 150.433 |
| 175 | 111.675 | 129.822 | 129.822 | 149.366 | 149.366 | 167.513 |
| 200 | 122.516 | 142.425 | 142.425 | 163.866 | 163.866 | 183.774 |
| 225 | 133.555 | 155.258 | 155.258 | 178.630 | 178.630 | 200.333 |
| 250 | 144.284 | 167.730 | 167.730 | 192.980 | 192.980 | 216.426 |

### §30 – Honorare für Grundleistungen bei Landschaftsrahmenplänen

`id: §30` · Bezugsgröße: Fläche [ha] · 3 Honorarzonen

| Fläche [ha] | I von | I bis | II von | II bis | III von | III bis |
|---:|---:|---:|---:|---:|---:|---:|
| 5.000 | 61.880 | 71.935 | 71.935 | 82.764 | 82.764 | 92.820 |
| 6.000 | 67.933 | 78.973 | 78.973 | 90.861 | 90.861 | 101.900 |
| 7.000 | 73.473 | 85.413 | 85.413 | 98.270 | 98.270 | 110.210 |
| 8.000 | 78.600 | 91.373 | 91.373 | 105.128 | 105.128 | 117.901 |
| 9.000 | 83.385 | 96.936 | 96.936 | 111.528 | 111.528 | 125.078 |
| 10.000 | 87.880 | 102.161 | 102.161 | 117.540 | 117.540 | 131.820 |
| 12.000 | 96.149 | 111.773 | 111.773 | 128.599 | 128.599 | 144.223 |
| 14.000 | 103.631 | 120.471 | 120.471 | 138.607 | 138.607 | 155.447 |
| 16.000 | 110.477 | 128.430 | 128.430 | 147.763 | 147.763 | 165.716 |
| 18.000 | 116.791 | 135.769 | 135.769 | 156.208 | 156.208 | 175.186 |
| 20.000 | 122.649 | 142.580 | 142.580 | 164.043 | 164.043 | 183.974 |
| 25.000 | 138.047 | 160.480 | 160.480 | 184.638 | 184.638 | 207.070 |
| 30.000 | 152.052 | 176.761 | 176.761 | 203.370 | 203.370 | 228.078 |
| 40.000 | 177.097 | 205.875 | 205.875 | 236.867 | 236.867 | 265.645 |
| 50.000 | 199.330 | 231.721 | 231.721 | 266.604 | 266.604 | 298.995 |
| 60.000 | 219.553 | 255.230 | 255.230 | 293.652 | 293.652 | 329.329 |
| 70.000 | 238.243 | 276.958 | 276.958 | 318.650 | 318.650 | 357.365 |
| 80.000 | 253.946 | 295.212 | 295.212 | 339.652 | 339.652 | 380.918 |
| 90.000 | 268.420 | 312.038 | 312.038 | 359.011 | 359.011 | 402.630 |
| 100.000 | 281.843 | 327.643 | 327.643 | 376.965 | 376.965 | 422.765 |

### §31 – Honorare für Grundleistungen bei Landschaftspflegerischen Begleitplänen

`id: §31` · Bezugsgröße: Fläche [ha] · 3 Honorarzonen

| Fläche [ha] | I von | I bis | II von | II bis | III von | III bis |
|---:|---:|---:|---:|---:|---:|---:|
| 6 | 5.324 | 6.189 | 6.189 | 7.121 | 7.121 | 7.986 |
| 8 | 6.130 | 7.126 | 7.126 | 8.199 | 8.199 | 9.195 |
| 12 | 7.600 | 8.836 | 8.836 | 10.166 | 10.166 | 11.401 |
| 16 | 8.947 | 10.401 | 10.401 | 11.966 | 11.966 | 13.420 |
| 20 | 10.207 | 11.866 | 11.866 | 13.652 | 13.652 | 15.311 |
| 40 | 15.755 | 18.315 | 18.315 | 21.072 | 21.072 | 23.632 |
| 100 | 29.126 | 33.859 | 33.859 | 38.956 | 38.956 | 43.689 |
| 200 | 47.180 | 54.846 | 54.846 | 63.103 | 63.103 | 70.769 |
| 300 | 62.748 | 72.944 | 72.944 | 83.925 | 83.925 | 94.121 |
| 400 | 76.829 | 89.314 | 89.314 | 102.759 | 102.759 | 115.244 |
| 500 | 89.855 | 104.456 | 104.456 | 120.181 | 120.181 | 134.782 |
| 600 | 102.062 | 118.647 | 118.647 | 136.508 | 136.508 | 153.093 |
| 700 | 113.602 | 132.062 | 132.062 | 151.942 | 151.942 | 170.402 |
| 800 | 124.575 | 144.819 | 144.819 | 166.620 | 166.620 | 186.863 |
| 1.200 | 167.729 | 194.985 | 194.985 | 224.338 | 224.338 | 251.594 |
| 1.600 | 207.279 | 240.961 | 240.961 | 277.235 | 277.235 | 310.918 |
| 2.000 | 244.349 | 284.056 | 284.056 | 326.817 | 326.817 | 366.524 |
| 2.400 | 279.559 | 324.987 | 324.987 | 373.910 | 373.910 | 419.338 |
| 3.200 | 343.814 | 399.683 | 399.683 | 459.851 | 459.851 | 515.720 |
| 4.000 | 400.847 | 465.985 | 465.985 | 536.133 | 536.133 | 601.270 |

### §32 – Honorare für Grundleistungen bei Pflege- und Entwicklungsplänen

`id: §32` · Bezugsgröße: Fläche [ha] · 3 Honorarzonen

| Fläche [ha] | I von | I bis | II von | II bis | III von | III bis |
|---:|---:|---:|---:|---:|---:|---:|
| 5 | 3.852 | 7.704 | 7.704 | 11.556 | 11.556 | 15.408 |
| 10 | 4.802 | 9.603 | 9.603 | 14.405 | 14.405 | 19.207 |
| 15 | 5.481 | 10.963 | 10.963 | 16.444 | 16.444 | 21.925 |
| 20 | 6.029 | 12.058 | 12.058 | 18.087 | 18.087 | 24.116 |
| 30 | 6.906 | 13.813 | 13.813 | 20.719 | 20.719 | 27.626 |
| 40 | 7.612 | 15.225 | 15.225 | 22.837 | 22.837 | 30.450 |
| 50 | 8.213 | 16.425 | 16.425 | 24.638 | 24.638 | 32.851 |
| 75 | 9.433 | 18.866 | 18.866 | 28.298 | 28.298 | 37.731 |
| 100 | 10.408 | 20.816 | 20.816 | 31.224 | 31.224 | 41.633 |
| 150 | 11.949 | 23.899 | 23.899 | 35.848 | 35.848 | 47.798 |
| 200 | 13.165 | 26.330 | 26.330 | 39.495 | 39.495 | 52.660 |
| 300 | 15.318 | 30.636 | 30.636 | 45.954 | 45.954 | 61.272 |
| 400 | 17.087 | 34.174 | 34.174 | 51.262 | 51.262 | 68.349 |
| 500 | 18.621 | 37.242 | 37.242 | 55.863 | 55.863 | 74.484 |
| 750 | 21.833 | 43.666 | 43.666 | 65.500 | 65.500 | 87.333 |
| 1.000 | 24.507 | 49.014 | 49.014 | 73.522 | 73.522 | 98.029 |
| 1.500 | 28.966 | 57.932 | 57.932 | 86.898 | 86.898 | 115.864 |
| 2.500 | 36.065 | 72.131 | 72.131 | 108.196 | 108.196 | 144.261 |
| 5.000 | 49.288 | 98.575 | 98.575 | 147.863 | 147.863 | 197.150 |
| 10.000 | 69.015 | 138.029 | 138.029 | 207.044 | 207.044 | 276.058 |

### §35 – Honorare für Grundleistungen bei Gebäuden und Innenräumen

`id: §35` · Bezugsgröße: Anrechenbare Kosten [€] · 5 Honorarzonen

| Anrechenbare Kosten [€] | I von | I bis | II von | II bis | III von | III bis | IV von | IV bis | V von | V bis |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 25.000 | 3.120 | 3.657 | 3.657 | 4.339 | 4.339 | 5.412 | 5.412 | 6.094 | 6.094 | 6.631 |
| 35.000 | 4.217 | 4.942 | 4.942 | 5.865 | 5.865 | 7.315 | 7.315 | 8.237 | 8.237 | 8.962 |
| 50.000 | 5.804 | 6.801 | 6.801 | 8.071 | 8.071 | 10.066 | 10.066 | 11.336 | 11.336 | 12.333 |
| 75.000 | 8.342 | 9.776 | 9.776 | 11.601 | 11.601 | 14.469 | 14.469 | 16.293 | 16.293 | 17.727 |
| 100.000 | 10.790 | 12.644 | 12.644 | 15.005 | 15.005 | 18.713 | 18.713 | 21.074 | 21.074 | 22.928 |
| 150.000 | 15.500 | 18.164 | 18.164 | 21.555 | 21.555 | 26.883 | 26.883 | 30.274 | 30.274 | 32.938 |
| 200.000 | 20.037 | 23.480 | 23.480 | 27.863 | 27.863 | 34.751 | 34.751 | 39.134 | 39.134 | 42.578 |
| 300.000 | 28.750 | 33.692 | 33.692 | 39.981 | 39.981 | 49.864 | 49.864 | 56.153 | 56.153 | 61.095 |
| 500.000 | 45.232 | 53.006 | 53.006 | 62.900 | 62.900 | 78.449 | 78.449 | 88.343 | 88.343 | 96.118 |
| 750.000 | 64.666 | 75.781 | 75.781 | 89.927 | 89.927 | 112.156 | 112.156 | 126.301 | 126.301 | 137.416 |
| 1.000.000 | 83.182 | 97.479 | 97.479 | 115.675 | 115.675 | 144.268 | 144.268 | 162.464 | 162.464 | 176.761 |
| 1.500.000 | 119.307 | 139.813 | 139.813 | 165.911 | 165.911 | 206.923 | 206.923 | 233.022 | 233.022 | 253.527 |
| 2.000.000 | 153.965 | 180.428 | 180.428 | 214.108 | 214.108 | 267.034 | 267.034 | 300.714 | 300.714 | 327.177 |
| 3.000.000 | 220.161 | 258.002 | 258.002 | 306.162 | 306.162 | 381.843 | 381.843 | 430.003 | 430.003 | 467.843 |
| 5.000.000 | 343.879 | 402.984 | 402.984 | 478.207 | 478.207 | 596.416 | 596.416 | 671.640 | 671.640 | 730.744 |
| 7.500.000 | 493.923 | 578.816 | 578.816 | 686.862 | 686.862 | 856.648 | 856.648 | 964.694 | 964.694 | 1.049.587 |
| 10.000.000 | 638.277 | 747.981 | 747.981 | 887.604 | 887.604 | 1.107.012 | 1.107.012 | 1.246.635 | 1.246.635 | 1.356.339 |
| 15.000.000 | 915.129 | 1.072.416 | 1.072.416 | 1.272.601 | 1.272.601 | 1.587.176 | 1.587.176 | 1.787.360 | 1.787.360 | 1.944.648 |
| 20.000.000 | 1.180.414 | 1.383.298 | 1.383.298 | 1.641.513 | 1.641.513 | 2.047.281 | 2.047.281 | 2.305.496 | 2.305.496 | 2.508.380 |
| 25.000.000 | 1.436.874 | 1.683.837 | 1.683.837 | 1.998.153 | 1.998.153 | 2.492.079 | 2.492.079 | 2.806.395 | 2.806.395 | 3.053.358 |

### §40 – Honorare für Grundleistungen bei Freianlagen

`id: §40` · Bezugsgröße: Anrechenbare Kosten [€] · 5 Honorarzonen

| Anrechenbare Kosten [€] | I von | I bis | II von | II bis | III von | III bis | IV von | IV bis | V von | V bis |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 20.000 | 3.643 | 4.348 | 4.348 | 5.229 | 5.229 | 6.521 | 6.521 | 7.403 | 7.403 | 8.108 |
| 25.000 | 4.406 | 5.259 | 5.259 | 6.325 | 6.325 | 7.888 | 7.888 | 8.954 | 8.954 | 9.807 |
| 30.000 | 5.147 | 6.143 | 6.143 | 7.388 | 7.388 | 9.215 | 9.215 | 10.460 | 10.460 | 11.456 |
| 35.000 | 5.870 | 7.006 | 7.006 | 8.426 | 8.426 | 10.508 | 10.508 | 11.928 | 11.928 | 13.064 |
| 40.000 | 6.577 | 7.850 | 7.850 | 9.441 | 9.441 | 11.774 | 11.774 | 13.365 | 13.365 | 14.638 |
| 50.000 | 7.953 | 9.492 | 9.492 | 11.416 | 11.416 | 14.238 | 14.238 | 16.162 | 16.162 | 17.701 |
| 60.000 | 9.287 | 11.085 | 11.085 | 13.332 | 13.332 | 16.627 | 16.627 | 18.874 | 18.874 | 20.672 |
| 75.000 | 11.227 | 13.400 | 13.400 | 16.116 | 16.116 | 20.100 | 20.100 | 22.816 | 22.816 | 24.989 |
| 100.000 | 14.332 | 17.106 | 17.106 | 20.574 | 20.574 | 25.659 | 25.659 | 29.127 | 29.127 | 31.901 |
| 125.000 | 17.315 | 20.666 | 20.666 | 24.855 | 24.855 | 30.999 | 30.999 | 35.188 | 35.188 | 38.539 |
| 150.000 | 20.201 | 24.111 | 24.111 | 28.998 | 28.998 | 36.166 | 36.166 | 41.053 | 41.053 | 44.963 |
| 200.000 | 25.746 | 30.729 | 30.729 | 36.958 | 36.958 | 46.094 | 46.094 | 52.323 | 52.323 | 57.306 |
| 250.000 | 31.053 | 37.063 | 37.063 | 44.576 | 44.576 | 55.594 | 55.594 | 63.107 | 63.107 | 69.117 |
| 350.000 | 41.147 | 49.111 | 49.111 | 59.066 | 59.066 | 73.667 | 73.667 | 83.622 | 83.622 | 91.586 |
| 500.000 | 55.300 | 66.004 | 66.004 | 79.383 | 79.383 | 99.006 | 99.006 | 112.385 | 112.385 | 123.088 |
| 650.000 | 69.114 | 82.491 | 82.491 | 99.212 | 99.212 | 123.736 | 123.736 | 140.457 | 140.457 | 153.834 |
| 800.000 | 82.430 | 98.384 | 98.384 | 118.326 | 118.326 | 147.576 | 147.576 | 167.518 | 167.518 | 183.472 |
| 1.000.000 | 99.578 | 118.851 | 118.851 | 142.942 | 142.942 | 178.276 | 178.276 | 202.368 | 202.368 | 221.641 |
| 1.250.000 | 120.238 | 143.510 | 143.510 | 172.600 | 172.600 | 215.265 | 215.265 | 244.355 | 244.355 | 267.627 |
| 1.500.000 | 140.204 | 167.340 | 167.340 | 201.261 | 201.261 | 251.011 | 251.011 | 284.931 | 284.931 | 312.067 |

### §44 – Honorare für Grundleistungen bei Ingenieurbauwerken

`id: §44` · Bezugsgröße: Anrechenbare Kosten [€] · 5 Honorarzonen

| Anrechenbare Kosten [€] | I von | I bis | II von | II bis | III von | III bis | IV von | IV bis | V von | V bis |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 25.000 | 3.449 | 4.109 | 4.109 | 4.768 | 4.768 | 5.428 | 5.428 | 6.036 | 6.036 | 6.696 |
| 35.000 | 4.475 | 5.331 | 5.331 | 6.186 | 6.186 | 7.042 | 7.042 | 7.831 | 7.831 | 8.687 |
| 50.000 | 5.897 | 7.024 | 7.024 | 8.152 | 8.152 | 9.279 | 9.279 | 10.320 | 10.320 | 11.447 |
| 75.000 | 8.069 | 9.611 | 9.611 | 11.154 | 11.154 | 12.697 | 12.697 | 14.121 | 14.121 | 15.663 |
| 100.000 | 10.079 | 12.005 | 12.005 | 13.932 | 13.932 | 15.859 | 15.859 | 17.637 | 17.637 | 19.564 |
| 150.000 | 13.786 | 16.422 | 16.422 | 19.058 | 19.058 | 21.693 | 21.693 | 24.126 | 24.126 | 26.762 |
| 200.000 | 17.215 | 20.506 | 20.506 | 23.797 | 23.797 | 27.088 | 27.088 | 30.126 | 30.126 | 33.417 |
| 300.000 | 23.534 | 28.033 | 28.033 | 32.532 | 32.532 | 37.031 | 37.031 | 41.185 | 41.185 | 45.684 |
| 500.000 | 34.865 | 41.530 | 41.530 | 48.195 | 48.195 | 54.861 | 54.861 | 61.013 | 61.013 | 67.679 |
| 750.000 | 47.576 | 56.672 | 56.672 | 65.767 | 65.767 | 74.863 | 74.863 | 83.258 | 83.258 | 92.354 |
| 1.000.000 | 59.264 | 70.594 | 70.594 | 81.924 | 81.924 | 93.254 | 93.254 | 103.712 | 103.712 | 115.042 |
| 1.500.000 | 80.998 | 96.482 | 96.482 | 111.967 | 111.967 | 127.452 | 127.452 | 141.746 | 141.746 | 157.230 |
| 2.000.000 | 101.054 | 120.373 | 120.373 | 139.692 | 139.692 | 159.011 | 159.011 | 176.844 | 176.844 | 196.163 |
| 3.000.000 | 137.907 | 164.272 | 164.272 | 190.636 | 190.636 | 217.001 | 217.001 | 241.338 | 241.338 | 267.702 |
| 5.000.000 | 203.584 | 242.504 | 242.504 | 281.425 | 281.425 | 320.345 | 320.345 | 356.272 | 356.272 | 395.192 |
| 7.500.000 | 278.415 | 331.642 | 331.642 | 384.868 | 384.868 | 438.095 | 438.095 | 487.227 | 487.227 | 540.453 |
| 10.000.000 | 347.568 | 414.014 | 414.014 | 480.461 | 480.461 | 546.908 | 546.908 | 608.244 | 608.244 | 674.690 |
| 15.000.000 | 474.901 | 565.691 | 565.691 | 656.480 | 656.480 | 747.270 | 747.270 | 831.076 | 831.076 | 921.866 |
| 20.000.000 | 592.324 | 705.563 | 705.563 | 818.801 | 818.801 | 932.040 | 932.040 | 1.036.568 | 1.036.568 | 1.149.806 |
| 25.000.000 | 702.770 | 837.123 | 837.123 | 971.476 | 971.476 | 1.105.829 | 1.105.829 | 1.229.848 | 1.229.848 | 1.364.201 |

### §48 – Honorare für Grundleistungen bei Verkehrsanlagen

`id: §48` · Bezugsgröße: Anrechenbare Kosten [€] · 5 Honorarzonen

| Anrechenbare Kosten [€] | I von | I bis | II von | II bis | III von | III bis | IV von | IV bis | V von | V bis |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 25.000 | 3.882 | 4.624 | 4.624 | 5.366 | 5.366 | 6.108 | 6.108 | 6.793 | 6.793 | 7.535 |
| 35.000 | 4.981 | 5.933 | 5.933 | 6.885 | 6.885 | 7.837 | 7.837 | 8.716 | 8.716 | 9.668 |
| 50.000 | 6.487 | 7.727 | 7.727 | 8.967 | 8.967 | 10.207 | 10.207 | 11.352 | 11.352 | 12.592 |
| 75.000 | 8.759 | 10.434 | 10.434 | 12.108 | 12.108 | 13.783 | 13.783 | 15.328 | 15.328 | 17.003 |
| 100.000 | 10.839 | 12.911 | 12.911 | 14.983 | 14.983 | 17.056 | 17.056 | 18.968 | 18.968 | 21.041 |
| 150.000 | 14.634 | 17.432 | 17.432 | 20.229 | 20.229 | 23.027 | 23.027 | 25.610 | 25.610 | 28.407 |
| 200.000 | 18.106 | 21.567 | 21.567 | 25.029 | 25.029 | 28.490 | 28.490 | 31.685 | 31.685 | 35.147 |
| 300.000 | 24.435 | 29.106 | 29.106 | 33.778 | 33.778 | 38.449 | 38.449 | 42.761 | 42.761 | 47.433 |
| 500.000 | 35.622 | 42.433 | 42.433 | 49.243 | 49.243 | 56.053 | 56.053 | 62.339 | 62.339 | 69.149 |
| 750.000 | 48.001 | 57.178 | 57.178 | 66.355 | 66.355 | 75.532 | 75.532 | 84.002 | 84.002 | 93.179 |
| 1.000.000 | 59.267 | 70.597 | 70.597 | 81.928 | 81.928 | 93.258 | 93.258 | 103.717 | 103.717 | 115.047 |
| 1.500.000 | 80.009 | 95.305 | 95.305 | 110.600 | 110.600 | 125.896 | 125.896 | 140.015 | 140.015 | 155.311 |
| 2.000.000 | 98.962 | 117.881 | 117.881 | 136.800 | 136.800 | 155.719 | 155.719 | 173.183 | 173.183 | 192.102 |
| 3.000.000 | 133.441 | 158.951 | 158.951 | 184.462 | 184.462 | 209.973 | 209.973 | 233.521 | 233.521 | 259.032 |
| 5.000.000 | 194.094 | 231.200 | 231.200 | 268.306 | 268.306 | 305.412 | 305.412 | 339.664 | 339.664 | 376.770 |
| 7.500.000 | 262.407 | 312.573 | 312.573 | 362.739 | 362.739 | 412.905 | 412.905 | 459.212 | 459.212 | 509.378 |
| 10.000.000 | 324.978 | 387.107 | 387.107 | 449.235 | 449.235 | 511.363 | 511.363 | 568.712 | 568.712 | 630.840 |
| 15.000.000 | 439.179 | 523.140 | 523.140 | 607.101 | 607.101 | 691.062 | 691.062 | 768.564 | 768.564 | 852.525 |
| 20.000.000 | 543.619 | 647.546 | 647.546 | 751.473 | 751.473 | 855.401 | 855.401 | 951.333 | 951.333 | 1.055.260 |
| 25.000.000 | 641.265 | 763.860 | 763.860 | 886.454 | 886.454 | 1.009.049 | 1.009.049 | 1.122.213 | 1.122.213 | 1.244.808 |

### §52 – Honorare für Grundleistungen bei Tragwerksplanungen

`id: §52` · Bezugsgröße: Anrechenbare Kosten [€] · 5 Honorarzonen

| Anrechenbare Kosten [€] | I von | I bis | II von | II bis | III von | III bis | IV von | IV bis | V von | V bis |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 10.000 | 1.461 | 1.624 | 1.624 | 2.064 | 2.064 | 2.575 | 2.575 | 3.015 | 3.015 | 3.178 |
| 15.000 | 2.011 | 2.234 | 2.234 | 2.841 | 2.841 | 3.543 | 3.543 | 4.149 | 4.149 | 4.373 |
| 25.000 | 3.006 | 3.340 | 3.340 | 4.247 | 4.247 | 5.296 | 5.296 | 6.203 | 6.203 | 6.537 |
| 50.000 | 5.187 | 5.763 | 5.763 | 7.327 | 7.327 | 9.139 | 9.139 | 10.703 | 10.703 | 11.279 |
| 75.000 | 7.135 | 7.928 | 7.928 | 10.080 | 10.080 | 12.572 | 12.572 | 14.724 | 14.724 | 15.517 |
| 100.000 | 8.946 | 9.940 | 9.940 | 12.639 | 12.639 | 15.763 | 15.763 | 18.461 | 18.461 | 19.455 |
| 150.000 | 12.303 | 13.670 | 13.670 | 17.380 | 17.380 | 21.677 | 21.677 | 25.387 | 25.387 | 26.754 |
| 250.000 | 18.370 | 20.411 | 20.411 | 25.951 | 25.951 | 32.365 | 32.365 | 37.906 | 37.906 | 39.947 |
| 350.000 | 23.909 | 26.565 | 26.565 | 33.776 | 33.776 | 42.125 | 42.125 | 49.335 | 49.335 | 51.992 |
| 500.000 | 31.594 | 35.105 | 35.105 | 44.633 | 44.633 | 55.666 | 55.666 | 65.194 | 65.194 | 68.705 |
| 750.000 | 43.463 | 48.293 | 48.293 | 61.401 | 61.401 | 76.578 | 76.578 | 89.686 | 89.686 | 94.515 |
| 1.000.000 | 54.495 | 60.550 | 60.550 | 76.984 | 76.984 | 96.014 | 96.014 | 112.449 | 112.449 | 118.504 |
| 1.250.000 | 64.940 | 72.155 | 72.155 | 91.740 | 91.740 | 114.418 | 114.418 | 134.003 | 134.003 | 141.218 |
| 1.500.000 | 74.938 | 83.265 | 83.265 | 105.865 | 105.865 | 132.034 | 132.034 | 154.635 | 154.635 | 162.961 |
| 2.000.000 | 93.923 | 104.358 | 104.358 | 132.684 | 132.684 | 165.483 | 165.483 | 193.808 | 193.808 | 204.244 |
| 3.000.000 | 129.059 | 143.398 | 143.398 | 182.321 | 182.321 | 227.389 | 227.389 | 266.311 | 266.311 | 280.651 |
| 5.000.000 | 192.384 | 213.760 | 213.760 | 271.781 | 271.781 | 338.962 | 338.962 | 396.983 | 396.983 | 418.359 |
| 7.500.000 | 264.487 | 293.874 | 293.874 | 373.640 | 373.640 | 466.001 | 466.001 | 545.767 | 545.767 | 575.154 |
| 10.000.000 | 331.398 | 368.220 | 368.220 | 468.166 | 468.166 | 583.892 | 583.892 | 683.838 | 683.838 | 720.660 |
| 15.000.000 | 455.117 | 505.686 | 505.686 | 642.943 | 642.943 | 801.873 | 801.873 | 939.131 | 939.131 | 989.699 |

### §56 – Honorare für Grundleistungen der Technischen Ausrüstung

`id: §56` · Bezugsgröße: Anrechenbare Kosten [€] · 3 Honorarzonen

| Anrechenbare Kosten [€] | I von | I bis | II von | II bis | III von | III bis |
|---:|---:|---:|---:|---:|---:|---:|
| 5.000 | 2.132 | 2.547 | 2.547 | 2.990 | 2.990 | 3.405 |
| 10.000 | 3.689 | 4.408 | 4.408 | 5.174 | 5.174 | 5.893 |
| 15.000 | 5.084 | 6.075 | 6.075 | 7.131 | 7.131 | 8.122 |
| 25.000 | 7.615 | 9.098 | 9.098 | 10.681 | 10.681 | 12.164 |
| 35.000 | 9.934 | 11.869 | 11.869 | 13.934 | 13.934 | 15.869 |
| 50.000 | 13.165 | 15.729 | 15.729 | 18.465 | 18.465 | 21.029 |
| 75.000 | 18.122 | 21.652 | 21.652 | 25.418 | 25.418 | 28.948 |
| 100.000 | 22.723 | 27.150 | 27.150 | 31.872 | 31.872 | 36.299 |
| 150.000 | 31.228 | 37.311 | 37.311 | 43.800 | 43.800 | 49.883 |
| 250.000 | 46.640 | 55.726 | 55.726 | 65.418 | 65.418 | 74.504 |
| 500.000 | 80.684 | 96.402 | 96.402 | 113.168 | 113.168 | 128.886 |
| 750.000 | 111.105 | 132.749 | 132.749 | 155.836 | 155.836 | 177.480 |
| 1.000.000 | 139.347 | 166.493 | 166.493 | 195.448 | 195.448 | 222.594 |
| 1.250.000 | 166.043 | 198.389 | 198.389 | 232.891 | 232.891 | 265.237 |
| 1.500.000 | 191.545 | 228.859 | 228.859 | 268.660 | 268.660 | 305.974 |
| 2.000.000 | 239.792 | 286.504 | 286.504 | 336.331 | 336.331 | 383.044 |
| 2.500.000 | 285.649 | 341.295 | 341.295 | 400.650 | 400.650 | 456.296 |
| 3.000.000 | 329.420 | 393.593 | 393.593 | 462.044 | 462.044 | 526.217 |
| 3.500.000 | 371.491 | 443.859 | 443.859 | 521.052 | 521.052 | 593.420 |
| 4.000.000 | 412.126 | 492.410 | 492.410 | 578.046 | 578.046 | 658.331 |

### Anl.1.1.2 – Honorare für Grundleistungen bei Umweltverträglichkeitsstudien

`id: Anl.1.1.2_ha` · Bezugsgröße: Fläche [ha] · 3 Honorarzonen

| Fläche [ha] | I von | I bis | II von | II bis | III von | III bis |
|---:|---:|---:|---:|---:|---:|---:|
| 50 | 10.176 | 12.862 | 12.862 | 15.406 | 15.406 | 18.091 |
| 100 | 14.972 | 18.923 | 18.923 | 22.666 | 22.666 | 26.617 |
| 150 | 18.942 | 23.940 | 23.940 | 28.676 | 28.676 | 33.674 |
| 200 | 22.454 | 28.380 | 28.380 | 33.994 | 33.994 | 39.919 |
| 300 | 28.644 | 36.203 | 36.203 | 43.364 | 43.364 | 50.923 |
| 400 | 34.117 | 43.120 | 43.120 | 51.649 | 51.649 | 60.653 |
| 500 | 39.110 | 49.431 | 49.431 | 59.209 | 59.209 | 69.530 |
| 750 | 50.211 | 63.461 | 63.461 | 76.014 | 76.014 | 89.264 |
| 1.000 | 60.004 | 75.838 | 75.838 | 90.839 | 90.839 | 106.674 |
| 1.500 | 77.182 | 97.550 | 97.550 | 116.846 | 116.846 | 137.213 |
| 2.000 | 92.278 | 116.629 | 116.629 | 139.698 | 139.698 | 164.049 |
| 2.500 | 105.963 | 133.925 | 133.925 | 160.416 | 160.416 | 188.378 |
| 3.000 | 118.598 | 149.895 | 149.895 | 179.544 | 179.544 | 210.841 |
| 4.000 | 141.533 | 178.883 | 178.883 | 214.266 | 214.266 | 251.615 |
| 5.000 | 162.148 | 204.937 | 204.937 | 245.474 | 245.474 | 288.263 |
| 6.000 | 182.186 | 230.263 | 230.263 | 275.810 | 275.810 | 323.887 |
| 7.000 | 201.072 | 254.133 | 254.133 | 304.401 | 304.401 | 357.461 |
| 8.000 | 218.466 | 276.117 | 276.117 | 330.734 | 330.734 | 388.384 |
| 9.000 | 234.394 | 296.247 | 296.247 | 354.846 | 354.846 | 416.700 |
| 10.000 | 249.492 | 315.330 | 315.330 | 377.704 | 377.704 | 443.542 |

### Anl.1.2.3 – Honorare für Grundleistungen für Wärmeschutz und Energiebilanzierung

`id: Anl.1.2.3_kosten` · Bezugsgröße: Anrechenbare Kosten [€] · 5 Honorarzonen

| Anrechenbare Kosten [€] | I von | I bis | II von | II bis | III von | III bis | IV von | IV bis | V von | V bis |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 250.000 | 1.757 | 2.023 | 2.023 | 2.395 | 2.395 | 2.928 | 2.928 | 3.300 | 3.300 | 3.566 |
| 275.000 | 1.789 | 2.061 | 2.061 | 2.440 | 2.440 | 2.982 | 2.982 | 3.362 | 3.362 | 3.633 |
| 300.000 | 1.821 | 2.097 | 2.097 | 2.484 | 2.484 | 3.036 | 3.036 | 3.422 | 3.422 | 3.698 |
| 350.000 | 1.883 | 2.168 | 2.168 | 2.567 | 2.567 | 3.138 | 3.138 | 3.537 | 3.537 | 3.822 |
| 400.000 | 1.941 | 2.235 | 2.235 | 2.647 | 2.647 | 3.235 | 3.235 | 3.646 | 3.646 | 3.941 |
| 500.000 | 2.049 | 2.359 | 2.359 | 2.793 | 2.793 | 3.414 | 3.414 | 3.849 | 3.849 | 4.159 |
| 600.000 | 2.146 | 2.471 | 2.471 | 2.926 | 2.926 | 3.576 | 3.576 | 4.031 | 4.031 | 4.356 |
| 750.000 | 2.273 | 2.617 | 2.617 | 3.099 | 3.099 | 3.788 | 3.788 | 4.270 | 4.270 | 4.614 |
| 1.000.000 | 2.440 | 2.809 | 2.809 | 3.327 | 3.327 | 4.066 | 4.066 | 4.583 | 4.583 | 4.953 |
| 1.250.000 | 2.748 | 3.164 | 3.164 | 3.747 | 3.747 | 4.579 | 4.579 | 5.162 | 5.162 | 5.579 |
| 1.500.000 | 3.050 | 3.512 | 3.512 | 4.159 | 4.159 | 5.083 | 5.083 | 5.730 | 5.730 | 6.192 |
| 2.000.000 | 3.639 | 4.190 | 4.190 | 4.962 | 4.962 | 6.065 | 6.065 | 6.837 | 6.837 | 7.388 |
| 2.500.000 | 4.213 | 4.851 | 4.851 | 5.745 | 5.745 | 7.022 | 7.022 | 7.916 | 7.916 | 8.554 |
| 3.500.000 | 5.329 | 6.136 | 6.136 | 7.266 | 7.266 | 8.881 | 8.881 | 10.012 | 10.012 | 10.819 |
| 5.000.000 | 6.944 | 7.996 | 7.996 | 9.469 | 9.469 | 11.573 | 11.573 | 13.046 | 13.046 | 14.098 |
| 7.500.000 | 9.532 | 10.977 | 10.977 | 12.999 | 12.999 | 15.887 | 15.887 | 17.909 | 17.909 | 19.354 |
| 10.000.000 | 12.033 | 13.856 | 13.856 | 16.408 | 16.408 | 20.055 | 20.055 | 22.607 | 22.607 | 24.430 |
| 15.000.000 | 16.856 | 19.410 | 19.410 | 22.986 | 22.986 | 28.094 | 28.094 | 31.670 | 31.670 | 34.224 |
| 20.000.000 | 21.516 | 24.776 | 24.776 | 29.339 | 29.339 | 35.859 | 35.859 | 40.423 | 40.423 | 43.683 |
| 25.000.000 | 26.056 | 30.004 | 30.004 | 35.531 | 35.531 | 43.427 | 43.427 | 48.954 | 48.954 | 52.902 |

### Anl.1.2.4 – Honorare für Grundleistungen der Bauakustik

`id: Anl.1.2.4_kosten` · Bezugsgröße: Anrechenbare Kosten [€] · 3 Honorarzonen

| Anrechenbare Kosten [€] | I von | I bis | II von | II bis | III von | III bis |
|---:|---:|---:|---:|---:|---:|---:|
| 250.000 | 1.729 | 1.985 | 1.985 | 2.284 | 2.284 | 2.625 |
| 275.000 | 1.840 | 2.113 | 2.113 | 2.431 | 2.431 | 2.794 |
| 300.000 | 1.948 | 2.237 | 2.237 | 2.574 | 2.574 | 2.959 |
| 350.000 | 2.156 | 2.475 | 2.475 | 2.847 | 2.847 | 3.273 |
| 400.000 | 2.353 | 2.701 | 2.701 | 3.108 | 3.108 | 3.573 |
| 500.000 | 2.724 | 3.127 | 3.127 | 3.598 | 3.598 | 4.136 |
| 600.000 | 3.069 | 3.524 | 3.524 | 4.055 | 4.055 | 4.661 |
| 750.000 | 3.553 | 4.080 | 4.080 | 4.694 | 4.694 | 5.396 |
| 1.000.000 | 4.291 | 4.927 | 4.927 | 5.669 | 5.669 | 6.516 |
| 1.250.000 | 4.968 | 5.704 | 5.704 | 6.563 | 6.563 | 7.544 |
| 1.500.000 | 5.599 | 6.429 | 6.429 | 7.397 | 7.397 | 8.503 |
| 2.000.000 | 6.763 | 7.765 | 7.765 | 8.934 | 8.934 | 10.270 |
| 2.500.000 | 7.830 | 8.990 | 8.990 | 10.343 | 10.343 | 11.890 |
| 3.500.000 | 9.766 | 11.213 | 11.213 | 12.901 | 12.901 | 14.830 |
| 5.000.000 | 12.345 | 14.174 | 14.174 | 16.307 | 16.307 | 18.746 |
| 7.500.000 | 16.114 | 18.502 | 18.502 | 21.287 | 21.287 | 24.470 |
| 10.000.000 | 19.470 | 22.354 | 22.354 | 25.719 | 25.719 | 29.565 |
| 15.000.000 | 25.422 | 29.188 | 29.188 | 33.582 | 33.582 | 38.604 |
| 20.000.000 | 30.722 | 35.273 | 35.273 | 40.583 | 40.583 | 46.652 |
| 25.000.000 | 35.585 | 40.857 | 40.857 | 47.008 | 47.008 | 54.037 |

### Anl.1.2.5 – Honorare für Grundleistungen der Raumakustik

`id: Anl.1.2.5_kosten` · Bezugsgröße: Anrechenbare Kosten [€] · 5 Honorarzonen

| Anrechenbare Kosten [€] | I von | I bis | II von | II bis | III von | III bis | IV von | IV bis | V von | V bis |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 50.000 | 1.714 | 2.226 | 2.226 | 2.737 | 2.737 | 3.279 | 3.279 | 3.790 | 3.790 | 4.301 |
| 75.000 | 1.805 | 2.343 | 2.343 | 2.882 | 2.882 | 3.452 | 3.452 | 3.990 | 3.990 | 4.528 |
| 100.000 | 1.892 | 2.457 | 2.457 | 3.021 | 3.021 | 3.619 | 3.619 | 4.183 | 4.183 | 4.748 |
| 150.000 | 2.061 | 2.676 | 2.676 | 3.291 | 3.291 | 3.942 | 3.942 | 4.557 | 4.557 | 5.171 |
| 200.000 | 2.225 | 2.888 | 2.888 | 3.551 | 3.551 | 4.254 | 4.254 | 4.917 | 4.917 | 5.581 |
| 250.000 | 2.384 | 3.095 | 3.095 | 3.806 | 3.806 | 4.558 | 4.558 | 5.269 | 5.269 | 5.980 |
| 300.000 | 2.540 | 3.297 | 3.297 | 4.055 | 4.055 | 4.857 | 4.857 | 5.614 | 5.614 | 6.371 |
| 400.000 | 2.844 | 3.693 | 3.693 | 4.541 | 4.541 | 5.439 | 5.439 | 6.287 | 6.287 | 7.136 |
| 500.000 | 3.141 | 4.078 | 4.078 | 5.015 | 5.015 | 6.007 | 6.007 | 6.944 | 6.944 | 7.881 |
| 750.000 | 3.860 | 5.011 | 5.011 | 6.163 | 6.163 | 7.382 | 7.382 | 8.533 | 8.533 | 9.684 |
| 1.000.000 | 4.555 | 5.913 | 5.913 | 7.272 | 7.272 | 8.710 | 8.710 | 10.069 | 10.069 | 11.427 |
| 1.500.000 | 5.896 | 7.655 | 7.655 | 9.413 | 9.413 | 11.275 | 11.275 | 13.034 | 13.034 | 14.792 |
| 2.000.000 | 7.193 | 9.338 | 9.338 | 11.483 | 11.483 | 13.755 | 13.755 | 15.900 | 15.900 | 18.045 |
| 2.500.000 | 8.457 | 10.979 | 10.979 | 13.501 | 13.501 | 16.172 | 16.172 | 18.694 | 18.694 | 21.217 |
| 3.000.000 | 9.696 | 12.588 | 12.588 | 15.479 | 15.479 | 18.541 | 18.541 | 21.433 | 21.433 | 24.325 |
| 4.000.000 | 12.115 | 15.729 | 15.729 | 19.342 | 19.342 | 23.168 | 23.168 | 26.781 | 26.781 | 30.395 |
| 5.000.000 | 14.474 | 18.791 | 18.791 | 23.108 | 23.108 | 27.679 | 27.679 | 31.996 | 31.996 | 36.313 |
| 6.000.000 | 16.786 | 21.793 | 21.793 | 26.799 | 26.799 | 32.100 | 32.100 | 37.107 | 37.107 | 42.113 |
| 7.000.000 | 19.060 | 24.744 | 24.744 | 30.429 | 30.429 | 36.448 | 36.448 | 42.133 | 42.133 | 47.817 |
| 7.500.000 | 20.184 | 26.204 | 26.204 | 32.224 | 32.224 | 38.598 | 38.598 | 44.618 | 44.618 | 50.638 |

### Anl.1.3.4 – Honorare Geotechnik

`id: Anl.1.3.4_kosten` · Bezugsgröße: Anrechenbare Kosten [€] · 5 Honorarzonen

| Anrechenbare Kosten [€] | I von | I bis | II von | II bis | III von | III bis | IV von | IV bis | V von | V bis |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 50.000 | 789 | 1.222 | 1.222 | 1.654 | 1.654 | 2.105 | 2.105 | 2.537 | 2.537 | 2.970 |
| 75.000 | 951 | 1.472 | 1.472 | 1.993 | 1.993 | 2.537 | 2.537 | 3.058 | 3.058 | 3.579 |
| 100.000 | 1.086 | 1.681 | 1.681 | 2.276 | 2.276 | 2.896 | 2.896 | 3.491 | 3.491 | 4.086 |
| 125.000 | 1.204 | 1.863 | 1.863 | 2.522 | 2.522 | 3.210 | 3.210 | 3.869 | 3.869 | 4.528 |
| 150.000 | 1.309 | 2.026 | 2.026 | 2.742 | 2.742 | 3.490 | 3.490 | 4.207 | 4.207 | 4.924 |
| 200.000 | 1.494 | 2.312 | 2.312 | 3.130 | 3.130 | 3.984 | 3.984 | 4.802 | 4.802 | 5.621 |
| 300.000 | 1.800 | 2.786 | 2.786 | 3.772 | 3.772 | 4.800 | 4.800 | 5.786 | 5.786 | 6.772 |
| 400.000 | 2.054 | 3.179 | 3.179 | 4.304 | 4.304 | 5.478 | 5.478 | 6.603 | 6.603 | 7.728 |
| 500.000 | 2.276 | 3.522 | 3.522 | 4.768 | 4.768 | 6.069 | 6.069 | 7.315 | 7.315 | 8.561 |
| 750.000 | 2.740 | 4.241 | 4.241 | 5.741 | 5.741 | 7.307 | 7.307 | 8.808 | 8.808 | 10.308 |
| 1.000.000 | 3.125 | 4.836 | 4.836 | 6.548 | 6.548 | 8.334 | 8.334 | 10.045 | 10.045 | 11.756 |
| 1.500.000 | 3.765 | 5.827 | 5.827 | 7.889 | 7.889 | 10.041 | 10.041 | 12.103 | 12.103 | 14.165 |
| 2.000.000 | 4.297 | 6.650 | 6.650 | 9.003 | 9.003 | 11.459 | 11.459 | 13.812 | 13.812 | 16.165 |
| 3.000.000 | 5.175 | 8.009 | 8.009 | 10.842 | 10.842 | 13.799 | 13.799 | 16.633 | 16.633 | 19.467 |
| 5.000.000 | 6.535 | 10.114 | 10.114 | 13.693 | 13.693 | 17.428 | 17.428 | 21.007 | 21.007 | 24.586 |
| 7.500.000 | 7.878 | 12.192 | 12.192 | 16.506 | 16.506 | 21.007 | 21.007 | 25.321 | 25.321 | 29.635 |
| 10.000.000 | 8.994 | 13.919 | 13.919 | 18.844 | 18.844 | 23.983 | 23.983 | 28.909 | 28.909 | 33.834 |
| 15.000.000 | 10.839 | 16.775 | 16.775 | 22.711 | 22.711 | 28.905 | 28.905 | 34.840 | 34.840 | 40.776 |
| 20.000.000 | 12.373 | 19.148 | 19.148 | 25.923 | 25.923 | 32.993 | 32.993 | 39.769 | 39.769 | 46.544 |
| 25.000.000 | 13.708 | 21.215 | 21.215 | 28.722 | 28.722 | 36.556 | 36.556 | 44.063 | 44.063 | 51.570 |

### Anl.1.4.8 (VE) – Honorare für Grundleistungen bei der Ingenieurvermessung

`id: Anl.1.4.8_ve` · Bezugsgröße: Verrechnungseinheiten [VE] · 5 Honorarzonen

| Verrechnungseinheiten [VE] | I von | I bis | II von | II bis | III von | III bis | IV von | IV bis | V von | V bis |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 6 | 658 | 777 | 777 | 914 | 914 | 1.051 | 1.051 | 1.170 | 1.170 | 1.289 |
| 20 | 953 | 1.123 | 1.123 | 1.306 | 1.306 | 1.489 | 1.489 | 1.659 | 1.659 | 1.828 |
| 50 | 1.480 | 1.740 | 1.740 | 2.000 | 2.000 | 2.260 | 2.260 | 2.520 | 2.520 | 2.780 |
| 103 | 2.225 | 2.616 | 2.616 | 3.007 | 3.007 | 3.399 | 3.399 | 3.790 | 3.790 | 4.182 |
| 188 | 3.325 | 3.826 | 3.826 | 4.327 | 4.327 | 4.829 | 4.829 | 5.330 | 5.330 | 5.831 |
| 278 | 4.320 | 4.931 | 4.931 | 5.542 | 5.542 | 6.153 | 6.153 | 6.765 | 6.765 | 7.376 |
| 359 | 5.156 | 5.826 | 5.826 | 6.547 | 6.547 | 7.217 | 7.217 | 7.939 | 7.939 | 8.609 |
| 435 | 5.881 | 6.656 | 6.656 | 7.437 | 7.437 | 8.212 | 8.212 | 8.994 | 8.994 | 9.768 |
| 506 | 6.547 | 7.383 | 7.383 | 8.219 | 8.219 | 9.055 | 9.055 | 9.892 | 9.892 | 10.728 |
| 659 | 7.867 | 8.859 | 8.859 | 9.815 | 9.815 | 10.809 | 10.809 | 11.765 | 11.765 | 12.757 |
| 822 | 9.187 | 10.299 | 10.299 | 11.413 | 11.413 | 12.513 | 12.513 | 13.625 | 13.625 | 14.737 |
| 1.105 | 11.332 | 12.667 | 12.667 | 14.002 | 14.002 | 15.336 | 15.336 | 16.672 | 16.672 | 18.006 |
| 1.400 | 13.525 | 14.977 | 14.977 | 16.532 | 16.532 | 18.086 | 18.086 | 19.642 | 19.642 | 21.196 |
| 2.033 | 17.714 | 19.597 | 19.597 | 21.592 | 21.592 | 23.586 | 23.586 | 25.582 | 25.582 | 27.576 |
| 2.713 | 21.894 | 24.217 | 24.217 | 26.652 | 26.652 | 29.086 | 29.086 | 31.522 | 31.522 | 33.956 |
| 3.430 | 26.074 | 28.837 | 28.837 | 31.712 | 31.712 | 34.586 | 34.586 | 37.462 | 37.462 | 40.336 |
| 4.949 | 34.434 | 38.077 | 38.077 | 41.832 | 41.832 | 45.586 | 45.586 | 49.342 | 49.342 | 53.096 |
| 7.385 | 46.974 | 51.937 | 51.937 | 57.012 | 57.012 | 62.086 | 62.086 | 67.162 | 67.162 | 72.236 |
| 11.726 | 67.874 | 75.037 | 75.037 | 82.312 | 82.312 | 89.586 | 89.586 | 96.862 | 96.862 | 104.136 |

*Hinweis: Die Quelle enthält für diese Tafel 19 Tafelwerte (bis 11.726 VE).*

### Anl.1.4.8 – Honorare für Grundleistungen bei der Ingenieurvermessung

`id: Anl.1.4.8_kosten` · Bezugsgröße: Anrechenbare Kosten [€] · 5 Honorarzonen

| Anrechenbare Kosten [€] | I von | I bis | II von | II bis | III von | III bis | IV von | IV bis | V von | V bis |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 50.000 | 4.282 | 4.782 | 4.782 | 5.283 | 5.283 | 5.839 | 5.839 | 6.339 | 6.339 | 6.840 |
| 75.000 | 4.648 | 5.191 | 5.191 | 5.734 | 5.734 | 6.338 | 6.338 | 6.881 | 6.881 | 7.424 |
| 100.000 | 5.002 | 5.586 | 5.586 | 6.171 | 6.171 | 6.820 | 6.820 | 7.405 | 7.405 | 7.989 |
| 150.000 | 5.684 | 6.349 | 6.349 | 7.013 | 7.013 | 7.751 | 7.751 | 8.416 | 8.416 | 9.080 |
| 200.000 | 6.344 | 7.086 | 7.086 | 7.827 | 7.827 | 8.651 | 8.651 | 9.393 | 9.393 | 10.134 |
| 250.000 | 6.987 | 7.804 | 7.804 | 8.621 | 8.621 | 9.528 | 9.528 | 10.345 | 10.345 | 11.162 |
| 300.000 | 7.618 | 8.508 | 8.508 | 9.399 | 9.399 | 10.388 | 10.388 | 11.278 | 11.278 | 12.169 |
| 400.000 | 8.848 | 9.883 | 9.883 | 10.917 | 10.917 | 12.066 | 12.066 | 13.100 | 13.100 | 14.134 |
| 500.000 | 10.048 | 11.222 | 11.222 | 12.397 | 12.397 | 13.702 | 13.702 | 14.876 | 14.876 | 16.051 |
| 600.000 | 11.223 | 12.535 | 12.535 | 13.847 | 13.847 | 15.304 | 15.304 | 16.616 | 16.616 | 17.928 |
| 750.000 | 12.950 | 14.464 | 14.464 | 15.978 | 15.978 | 17.659 | 17.659 | 19.173 | 19.173 | 20.687 |
| 1.000.000 | 15.754 | 17.596 | 17.596 | 19.437 | 19.437 | 21.483 | 21.483 | 23.325 | 23.325 | 25.166 |
| 1.500.000 | 21.165 | 23.639 | 23.639 | 26.113 | 26.113 | 28.862 | 28.862 | 31.336 | 31.336 | 33.810 |
| 2.000.000 | 26.393 | 29.478 | 29.478 | 32.563 | 32.563 | 35.990 | 35.990 | 39.075 | 39.075 | 42.160 |
| 2.500.000 | 31.488 | 35.168 | 35.168 | 38.849 | 38.849 | 42.938 | 42.938 | 46.619 | 46.619 | 50.299 |
| 3.000.000 | 36.480 | 40.744 | 40.744 | 45.008 | 45.008 | 49.745 | 49.745 | 54.009 | 54.009 | 58.273 |
| 4.000.000 | 46.224 | 51.626 | 51.626 | 57.029 | 57.029 | 63.032 | 63.032 | 68.435 | 68.435 | 73.838 |
| 5.000.000 | 55.720 | 62.232 | 62.232 | 68.745 | 68.745 | 75.981 | 75.981 | 82.494 | 82.494 | 89.007 |
| 7.500.000 | 78.690 | 87.888 | 87.888 | 97.085 | 97.085 | 107.305 | 107.305 | 116.502 | 116.502 | 125.700 |
| 10.000.000 | 100.876 | 112.667 | 112.667 | 124.458 | 124.458 | 137.559 | 137.559 | 149.350 | 149.350 | 161.140 |

## Anhang B – Teilleistungsbewertung (Bewertungstabellen nach Siemon, Anlagenband 2016)

> Empfehlungswerte zur Bewertung einzelner Grundleistungen in **Prozent des Gesamthonorars** (100 % = alle LPH). Die Summe je LPH entspricht der HOAI-Phasenbewertung. Texte gekürzt; maßgeblich ist der Wortlaut der jeweiligen HOAI-Anlage. Maschinenlesbar in `teilleistungen_siemon.json`.

### B.1 Gebäude (Anlage 1.1)

| LPH | Nr. | Grundleistung (gekürzt) | Bewertung |
|---|---|---|---:|
| 1 | a) | Klären der Aufgabenstellung auf Grundlage der Vorgaben oder der Bedarfsplanung des Auftraggebers | 0,75 % |
| 1 | b) | Ortsbesichtigung | 0,10 % |
| 1 | c) | Beraten zum gesamten Leistungs- und Untersuchungsbedarf | 0,75 % |
| 1 | d) | Formulieren der Entscheidungshilfen für die Auswahl anderer an der Planung fachlich Beteiligter | 0,25 % |
| 1 | e) | Zusammenfassen, Erläutern und Dokumentieren der Ergebnisse | 0,15 % |
| **1** | | **Summe LPH 1** | **2,00 %** |
| 2 | a) | Analysieren der Grundlagen, Abstimmen der Leistungen mit den fachlich an der Planung Beteiligten | 0,50 % |
| 2 | b) | Abstimmen der Zielvorstellungen, Hinweisen auf Zielkonflikte | 0,10 % |
| 2 | c) | Erarbeiten der Vorplanung, Untersuchen, Darstellen und Bewerten von Varianten nach gleichen Anforderungen, … | 3,00 % |
| 2 | d) | Klären und Erläutern der wesentlichen Zusammenhänge, Vorgaben und Bedingungen (z.B. städtebauliche, … | 0,85 % |
| 2 | e) | Bereitstellen der Arbeitsergebnisse als Grundlage für die anderen an der Planung fachlich Beteiligten … | 0,50 % |
| 2 | f) | Vorverhandlungen über die Genehmigungsfähigkeit | 0,30 % |
| 2 | g) | Kostenschätzung nach DIN 276, Vergleich mit den finanziellen Rahmenbedingungen | 1,00 % |
| 2 | h) | Erstellen eines Terminplans mit den wesentlichen Vorgängen des Planungs- und Bauablaufs | 0,50 % |
| 2 | i) | Zusammenfassen, Erläutern und Dokumentieren der Ergebnisse | 0,25 % |
| **2** | | **Summe LPH 2** | **7,00 %** |
| 3 | a) | Erarbeiten der Entwurfsplanung, unter weiterer Berücksichtigung der wesentlichen Zusammenhänge, Vorgaben … | 11,00 % |
| 3 | b) | Bereitstellen der Arbeitsergebnisse als Grundlage für die anderen an der Planung fachlich Beteiligten … | 1,15 % |
| 3 | c) | Objektbeschreibung | 0,40 % |
| 3 | d) | Verhandlungen über die Genehmigungsfähigkeit | 0,20 % |
| 3 | e) | Kostenberechnung nach DIN 276 und Vergleich mit der Kostenschätzung | 1,25 % |
| 3 | f) | Fortschreiben des Terminplans | 0,35 % |
| 3 | g) | Zusammenfassen, Erläutern und Dokumentieren der Ergebnisse | 0,65 % |
| **3** | | **Summe LPH 3** | **15,00 %** |
| 4 | a) | Erarbeiten und Zusammenstellen der Vorlagen und Nachweise für öffentlich-rechtliche Genehmigungen oder … | 2,50 % |
| 4 | b) | Einreichen der Vorlagen | 0,25 % |
| 4 | c) | Ergänzen und Anpassen der Planungsunterlagen, Beschreibungen und Berechnungen | 0,25 % |
| **4** | | **Summe LPH 4** | **3,00 %** |
| 5 | a) | Erarbeiten der Ausführungsplanung mit allen für die Ausführung notwendigen Einzelangaben (zeichnerisch und … | 10,00 % |
| 5 | b) | Ausführungs-, Detail- und Konstruktionszeichnungen nach Art und Größe des Objekts im erforderlichen Umfang … | 9,50 % |
| 5 | c) | Bereitstellen der Arbeitsergebnisse als Grundlage für die anderen an der Planung fachlich Beteiligten, … | 3,00 % |
| 5 | d) | Fortschreiben des Terminplans | 0,85 % |
| 5 | e) | Fortschreiben der Ausführungsplanung aufgrund der gewerkeorientierten Bearbeitung während der Objektausführung | 0,40 % |
| 5 | f) | Überprüfen erforderlicher Montagepläne der vom Objektplaner geplanten Baukonstruktionen und … | 1,25 % |
| **5** | | **Summe LPH 5** | **25,00 %** |
| 6 | a) | Aufstellen eines Vergabeterminplans | 0,20 % |
| 6 | b) | Aufstellen von Leistungsbeschreibungen mit Leistungsverzeichnissen nach Leistungsbereichen, Ermitteln und … | 7,60 % |
| 6 | c) | Abstimmen und Koordinieren der Schnittstellen zu den Leistungsbeschreibungen der an der Planung fachlich … | 0,35 % |
| 6 | d) | Ermitteln der Kosten auf Grundlage vom Planer bepreister Leistungsverzeichnisse | 1,50 % |
| 6 | e) | Kostenkontrolle durch Vergleich der vom Planer bepreisten Leistungsverzeichnisse mit der Kostenberechnung | 0,25 % |
| 6 | f) | Zusammenstellen der Vergabeunterlagen für alle Leistungsbereiche | 0,10 % |
| **6** | | **Summe LPH 6** | **10,00 %** |
| 7 | a) | Koordinieren der Vergaben der Fachplaner | 0,25 % |
| 7 | b) | Einholen von Angeboten | 0,10 % |
| 7 | c) | Prüfen und Werten der Angebote einschließlich Aufstellen eines Preisspiegels nach Einzelpositionen oder … | 2,00 % |
| 7 | d) | Führen von Bietergesprächen | 0,25 % |
| 7 | e) | Erstellen der Vergabevorschläge, Dokumentation des Vergabeverfahrens | 0,80 % |
| 7 | f) | Zusammenstellen der Vertragsunterlagen für alle Leistungsbereiche | 0,10 % |
| 7 | g) | Vergleichen der Ausschreibungsergebnisse mit den vom Planer bepreisten Leistungsverzeichnissen oder der … | 0,25 % |
| 7 | h) | Mitwirken bei der Auftragserteilung | 0,25 % |
| **7** | | **Summe LPH 7** | **4,00 %** |
| 8 | a) | Überwachen der Ausführung des Objektes auf Übereinstimmung mit der öffentlich-rechtlichen Genehmigung oder … | 18,00 % |
| 8 | b) | Überwachen der Ausführung von Tragwerken mit sehr geringen und geringen Planungsanforderungen auf … | 0,10 % |
| 8 | c) | Koordinieren der an der Objektüberwachung fachlich Beteiligten | 1,50 % |
| 8 | d) | Aufstellen, Fortschreiben und Überwachen eines Terminplans (Balkendiagramm) | 1,60 % |
| 8 | e) | Dokumentation des Bauablaufs (z.B. Bautagebuch) | 0,75 % |
| 8 | f) | Gemeinsames Aufmaß mit den ausführenden Unternehmen | 1,00 % |
| 8 | g) | Rechnungsprüfung einschließlich Prüfen der Aufmaße der bauausführenden Unternehmen | 3,75 % |
| 8 | h) | Vergleich der Ergebnisse der Rechnungsprüfungen mit den Auftragssummen einschließlich Nachträgen | 0,25 % |
| 8 | i) | Kostenkontrolle durch Überprüfen der Leistungsabrechnung der bauausführenden Unternehmen im Vergleich zu … | 0,85 % |
| 8 | j) | Kostenfeststellung, z.B. nach DIN 276 | 1,00 % |
| 8 | k) | Organisation der Abnahme der Bauleistungen unter Mitwirkung anderer an der Planung und Objektüberwachung … | 1,50 % |
| 8 | l) | Antrag auf öffentlich-rechtliche Abnahmen und Teilnahme daran | 0,10 % |
| 8 | m) | Systematische Zusammenstellung der Dokumentation, zeichnerischen Darstellungen und rechnerischen … | 0,25 % |
| 8 | n) | Übergabe des Objekts | 0,25 % |
| 8 | o) | Auflisten der Verjährungsfristen für Mängelansprüche | 0,10 % |
| 8 | p) | Überwachen der Beseitigung der bei der Abnahme festgestellten Mängel | 1,00 % |
| **8** | | **Summe LPH 8** | **32,00 %** |
| 9 | a) | Fachliche Bewertung der innerhalb der Verjährungsfristen für Gewährleistungsansprüche festgestellten … | 1,00 % |
| 9 | b) | Objektbegehung zur Mängelfeststellung vor Ablauf der Verjährungsfristen für Mängelansprüche gegenüber den … | 0,80 % |
| 9 | c) | Mitwirken bei der Freigabe von Sicherheitsleistungen | 0,20 % |
| **9** | | **Summe LPH 9** | **2,00 %** |

### B.2 Innenräume (Anlage 1.2)

| LPH | Nr. | Grundleistung (gekürzt) | Bewertung |
|---|---|---|---:|
| 1 | a) | Klären der Aufgabenstellung auf Grundlage der Vorgaben oder der Bedarfsplanung des Auftraggebers | 0,75 % |
| 1 | b) | Ortsbesichtigung | 0,10 % |
| 1 | c) | Beraten zum gesamten Leistungs- und Untersuchungsbedarf | 0,75 % |
| 1 | d) | Formulieren der Entscheidungshilfen für die Auswahl anderer an der Planung fachlich Beteiligter | 0,25 % |
| 1 | e) | Zusammenfassen, Erläutern und Dokumentieren der Ergebnisse | 0,15 % |
| **1** | | **Summe LPH 1** | **2,00 %** |
| 2 | a) | Analysieren der Grundlagen, Abstimmen der Leistungen mit den fachlich an der Planung Beteiligten | 0,50 % |
| 2 | b) | Abstimmen der Zielvorstellungen, Hinweisen auf Zielkonflikte | 0,10 % |
| 2 | c) | Erarbeiten der Vorplanung, Untersuchen, Darstellen und Bewerten von Varianten nach gleichen Anforderungen, … | 3,25 % |
| 2 | d) | Klären und Erläutern der wesentlichen Zusammenhänge, Vorgaben und Bedingungen (z.B. städtebauliche, … | 1,00 % |
| 2 | e) | Bereitstellen der Arbeitsergebnisse als Grundlage für die anderen an der Planung fachlich Beteiligten … | 0,50 % |
| 2 | f) | Vorverhandlungen über die Genehmigungsfähigkeit | 0,25 % |
| 2 | g) | Kostenschätzung nach DIN 276, Vergleich mit den finanziellen Rahmenbedingungen | 0,90 % |
| 2 | h) | Erstellen eines Terminplans mit den wesentlichen Vorgängen des Planungs- und Bauablaufs | 0,25 % |
| 2 | i) | Zusammenfassen, Erläutern und Dokumentieren der Ergebnisse | 0,25 % |
| **2** | | **Summe LPH 2** | **7,00 %** |
| 3 | a) | Erarbeiten der Entwurfsplanung, unter weiterer Berücksichtigung der wesentlichen Zusammenhänge, Vorgaben … | 11,00 % |
| 3 | b) | Bereitstellen der Arbeitsergebnisse als Grundlage für die anderen an der Planung fachlich Beteiligten … | 1,50 % |
| 3 | c) | Objektbeschreibung | 0,50 % |
| 3 | d) | Verhandlungen über die Genehmigungsfähigkeit | 0,25 % |
| 3 | e) | Kostenberechnung nach DIN 276 und Vergleich mit der Kostenschätzung | 1,25 % |
| 3 | f) | Fortschreiben des Terminplans | 0,20 % |
| 3 | g) | Zusammenfassen, Erläutern und Dokumentieren der Ergebnisse | 0,30 % |
| **3** | | **Summe LPH 3** | **15,00 %** |
| 4 | a) | Erarbeiten und Zusammenstellen der Vorlagen und Nachweise für öffentlich-rechtliche Genehmigungen oder … | 1,80 % |
| 4 | b) | Einreichen der Vorlagen | 0,10 % |
| 4 | c) | Ergänzen und Anpassen der Planungsunterlagen, Beschreibungen und Berechnungen | 0,10 % |
| **4** | | **Summe LPH 4** | **2,00 %** |
| 5 | a) | Erarbeiten der Ausführungsplanung mit allen für die Ausführung notwendigen Einzelangaben (zeichnerisch und … | 13,75 % |
| 5 | b) | Ausführungs-, Detail- und Konstruktionszeichnungen nach Art und Größe des Objekts im erforderlichen Umfang … | 13,00 % |
| 5 | c) | Bereitstellen der Arbeitsergebnisse als Grundlage für die anderen an der Planung fachlich Beteiligten, … | 1,25 % |
| 5 | d) | Fortschreiben des Terminplans | 0,50 % |
| 5 | e) | Fortschreiben der Ausführungsplanung aufgrund der gewerkeorientierten Bearbeitung während der Objektausführung | 1,00 % |
| 5 | f) | Überprüfen erforderlicher Montagepläne der vom Objektplaner geplanten Baukonstruktionen und … | 0,50 % |
| **5** | | **Summe LPH 5** | **30,00 %** |
| 6 | a) | Aufstellen eines Vergabeterminplans | 0,10 % |
| 6 | b) | Aufstellen von Leistungsbeschreibungen mit Leistungsverzeichnissen nach Leistungsbereichen, Ermitteln und … | 5,50 % |
| 6 | c) | Abstimmen und Koordinieren der Schnittstellen zu den Leistungsbeschreibungen der an der Planung fachlich … | 0,25 % |
| 6 | d) | Ermitteln der Kosten auf Grundlage vom Planer bepreister Leistungsverzeichnisse | 0,80 % |
| 6 | e) | Kostenkontrolle durch Vergleich der vom Planer bepreisten Leistungsverzeichnisse mit der Kostenberechnung | 0,20 % |
| 6 | f) | Zusammenstellen der Vergabeunterlagen für alle Leistungsbereiche | 0,15 % |
| **6** | | **Summe LPH 6** | **7,00 %** |
| 7 | a) | Koordinieren der Vergaben der Fachplaner | 0,20 % |
| 7 | b) | Einholen von Angeboten | 0,10 % |
| 7 | c) | Prüfen und Werten der Angebote einschließlich Aufstellen eines Preisspiegels nach Einzelpositionen oder … | 2,00 % |
| 7 | d) | Führen von Bietergesprächen | 0,10 % |
| 7 | e) | Erstellen der Vergabevorschläge, Dokumentation des Vergabeverfahrens | 0,25 % |
| 7 | f) | Zusammenstellen der Vertragsunterlagen für alle Leistungsbereiche | 0,10 % |
| 7 | g) | Vergleichen der Ausschreibungsergebnisse mit den vom Planer bepreisten Leistungsverzeichnissen oder der … | 0,10 % |
| 7 | h) | Mitwirken bei der Auftragserteilung | 0,15 % |
| **7** | | **Summe LPH 7** | **3,00 %** |
| 8 | a) | Überwachen der Ausführung des Objektes auf Übereinstimmung mit der öffentlich-rechtlichen Genehmigung oder … | 18,00 % |
| 8 | b) | Überwachen der Ausführung von Tragwerken mit sehr geringen und geringen Planungsanforderungen auf … | 0,10 % |
| 8 | c) | Koordinieren der an der Objektüberwachung fachlich Beteiligten | 1,25 % |
| 8 | d) | Aufstellen, Fortschreiben und Überwachen eines Terminplans (Balkendiagramm) | 1,25 % |
| 8 | e) | Dokumentation des Bauablaufs (z.B. Bautagebuch) | 0,75 % |
| 8 | f) | Gemeinsames Aufmaß mit den ausführenden Unternehmen | 1,00 % |
| 8 | g) | Rechnungsprüfung einschließlich Prüfen der Aufmaße der bauausführenden Unternehmen | 3,75 % |
| 8 | h) | Vergleich der Ergebnisse der Rechnungsprüfungen mit den Auftragssummen einschließlich Nachträgen | 1,00 % |
| 8 | i) | Kostenkontrolle durch Überprüfen der Leistungsabrechnung der bauausführenden Unternehmen im Vergleich zu … | 0,70 % |
| 8 | j) | Kostenfeststellung, z.B. nach DIN 276 | 1,00 % |
| 8 | k) | Organisation der Abnahme der Bauleistungen unter Mitwirkung anderer an der Planung und Objektüberwachung … | 1,50 % |
| 8 | l) | Antrag auf öffentlich-rechtliche Abnahmen und Teilnahme daran | 0,10 % |
| 8 | m) | Systematische Zusammenstellung der Dokumentation, zeichnerischen Darstellungen und rechnerischen … | 0,25 % |
| 8 | n) | Übergabe des Objekts | 0,25 % |
| 8 | o) | Auflisten der Verjährungsfristen für Mängelansprüche | 0,10 % |
| 8 | p) | Überwachen der Beseitigung der bei der Abnahme festgestellten Mängel | 1,00 % |
| **8** | | **Summe LPH 8** | **32,00 %** |
| 9 | a) | Fachliche Bewertung der innerhalb der Verjährungsfristen für Gewährleistungsansprüche festgestellten … | 1,00 % |
| 9 | b) | Objektbegehung zur Mängelfeststellung vor Ablauf der Verjährungsfristen für Mängelansprüche gegenüber den … | 0,80 % |
| 9 | c) | Mitwirken bei der Freigabe von Sicherheitsleistungen | 0,20 % |
| **9** | | **Summe LPH 9** | **2,00 %** |

### B.3 Freianlagen (Anlage 1.3)

| LPH | Nr. | Grundleistung (gekürzt) | Bewertung |
|---|---|---|---:|
| 1 | a) | Klären der Aufgabenstellung auf Grund der Vorgaben oder der Bedarfsplanung des Auftraggebers oder … | 1,50 % |
| 1 | b) | Ortsbesichtigung | 0,20 % |
| 1 | c) | Beraten zum gesamten Leistungs- und Untersuchungsbedarf | 0,50 % |
| 1 | d) | Formulieren von Entscheidungshilfen für die Auswahl anderer an der Planung fachlich Beteiligter | 0,50 % |
| 1 | e) | Zusammenfassen, Erläutern und Dokumentieren der Ergebnisse | 0,30 % |
| **1** | | **Summe LPH 1** | **3,00 %** |
| 2 | a) | Analysieren der Grundlagen, Abstimmen der Leistungen mit den fachlich an der Planung Beteiligten | 0,50 % |
| 2 | b) | Abstimmen der Zielvorstellungen | 0,25 % |
| 2 | c) | Erfassen, Bewerten und Erläutern der Wechselwirkungen im Ökosystem | 1,00 % |
| 2 | d) | Erarbeiten eines Planungskonzeptes einschließlich Untersuchen und Bewerten von Varianten nach gleichen … | 4,25 % |
| 2 | e) | Darstellen des Vorentwurfs mit Erläuterungen und Angaben zum terminlichen Ablauf | 2,75 % |
| 2 | f) | Kostenschätzung nach DIN 276, Vergleich mit den finanziellen Rahmenbedingungen | 1,00 % |
| 2 | g) | Zusammenfassen, Erläutern und Dokumentieren der Vorplanungsergebnisse | 0,25 % |
| **2** | | **Summe LPH 2** | **10,00 %** |
| 3 | a) | Erarbeiten der Entwurfsplanung auf Grundlage der Vorplanung unter Vertiefung zum Beispiel der … | 6,75 % |
| 3 | b) | Abstimmen der Planung mit zu beteiligenden Stellen und Behörden | 0,50 % |
| 3 | c) | Darstellen des Entwurfs zum Beispiel im Maßstab 1:500 bis 1:100, mit erforderlichen Angaben insbesondere - … | 5,50 % |
| 3 | d) | Objektbeschreibung mit Erläuterung von Ausgleichs und Ersatzmaßnahmen nach Maßgabe der … | 1,00 % |
| 3 | e) | Kostenberechnung, zum Beispiel nach DIN 276 einschließlich zugehöriger Mengenermittlung | 1,50 % |
| 3 | f) | Vergleich der Kostenberechnung mit der Kostenschätzung | 0,25 % |
| 3 | g) | Zusammenfassen, Erläutern und Dokumentieren der Entwurfsplanungsergebnisse | 0,50 % |
| **3** | | **Summe LPH 3** | **16,00 %** |
| 4 | a) | Erarbeiten und Zusammenstellen der Vorlagen und Nachweise für öffentlich-rechtliche Genehmigungen oder … | 3,65 % |
| 4 | b) | Einreichen der Vorlagen | 0,10 % |
| 4 | c) | Ergänzen und Anpassen der Planungsunterlagen, Beschreibungen und Berechnungen | 0,25 % |
| **4** | | **Summe LPH 4** | **4,00 %** |
| 5 | a) | Erarbeiten der Ausführungsplanung auf Grundlage der Entwurfs- und Genehmigungsplanung bis zur … | 7,50 % |
| 5 | b) | Erstellen von Plänen oder Beschreibungen, je nach Art des Bauvorhabens zum Beispiel im Maßstab 1:200 bis 1:50 | 7,50 % |
| 5 | c) | Abstimmen oder Koordinieren unter Integration der Beiträge anderer an der Planung fachlich Beteiligter | 1,00 % |
| 5 | d) | Darstellen der Freianlagen mit den für die Ausführung notwendigen Angaben, Detail- oder … | 8,50 % |
| 5 | e) | Fortschreiben der Angaben zum terminlichen Ablauf | 0,25 % |
| 5 | f) | Fortschreiben der Ausführungsplanung während der Objektausführung | 0,25 % |
| **5** | | **Summe LPH 5** | **25,00 %** |
| 6 | a) | Aufstellen von Leistungsbeschreibungen mit Leistungsverzeichnissen | 3,00 % |
| 6 | b) | Ermitteln und Zusammenstellen von Mengen auf Grundlage der Ausführungsplanung | 1,50 % |
| 6 | c) | Abstimmen oder Koordinieren der Leistungsbeschreibungen mit den an der Planung fachlich Beteiligten | 0,25 % |
| 6 | d) | Aufstellen eines Terminplans unter Berücksichtigung jahreszeitlicher, bauablaufbedingter und … | 0,50 % |
| 6 | e) | Ermitteln der Kosten auf Grundlage der vom Planer bepreisten Leistungsverzeichnisse | 1,40 % |
| 6 | f) | Kostenkontrolle durch Vergleich der vom Planer bepreisten Leistungsverzeichnisse mit der Kostenberechnung | 0,25 % |
| 6 | g) | Zusammenstellen der Vergabeunterlagen | 0,10 % |
| **6** | | **Summe LPH 6** | **7,00 %** |
| 7 | a) | Einholen von Angeboten | 0,10 % |
| 7 | b) | Prüfen und Werten der Angebote einschließlich Aufstellen eines Preisspiegels nach Einzelpositionen oder … | 1,75 % |
| 7 | c) | Führen von Bietergesprächen | 0,20 % |
| 7 | d) | Erstellen der Vergabevorschläge, Dokumentation des Vergabeverfahrens | 0,25 % |
| 7 | e) | Zusammenstellen der Vertragsunterlagen | 0,10 % |
| 7 | f) | Kostenkontrolle durch Vergleichen der Ausschreibungsergebnisse mit den vom Planer bepreisten … | 0,50 % |
| 7 | g) | Mitwirken bei der Auftragserteilung | 0,10 % |
| **7** | | **Summe LPH 7** | **3,00 %** |
| 8 | a) | Überwachen der Ausführung des Objekts auf Übereinstimmung mit der Genehmigung oder Zustimmung, den … | 18,00 % |
| 8 | b) | Überprüfen von Pflanzen- und Materiallieferungen | 1,40 % |
| 8 | c) | Abstimmen mit den oder Koordinieren der an der Objektüberwachung fachlich Beteiligten | 0,75 % |
| 8 | d) | Fortschreiben und Überwachen des Terminplans unter Berücksichtigung jahreszeitlicher, bauablaufbedingter … | 0,60 % |
| 8 | e) | Dokumentation des Bauablaufes (zum Beispiel Bautagebuch), Feststellen des Anwuchsergebnisses | 0,75 % |
| 8 | f) | Mitwirken beim Aufmaß mit den bauausführenden Unternehmen | 1,00 % |
| 8 | g) | Rechnungsprüfung einschließlich Prüfen der Aufmaße der ausführenden Unternehmen | 2,75 % |
| 8 | h) | Vergleich der Ergebnisse der Rechnungsprüfungen mit den Auftragssummen einschließlich Nachträgen | 0,75 % |
| 8 | i) | Organisation der Abnahme der Bauleistungen unter Mitwirkung anderer an der Planung und Objektüberwachung … | 0,50 % |
| 8 | j) | Antrag auf öffentlich-rechtliche Abnahmen und Teilnahme daran | 0,25 % |
| 8 | k) | Übergabe des Objekts | 0,25 % |
| 8 | l) | Überwachen der Beseitigung der bei der Abnahme festgestellten Mängel | 0,50 % |
| 8 | m) | Auflisten der Verjährungsfristen für Mängelansprüche | 0,25 % |
| 8 | n) | Überwachen der Fertigstellungspflege bei vegetationstechnischen Maßnahmen | 0,50 % |
| 8 | o) | Kostenkontrolle durch Überprüfen der Leistungsabrechnung der bauausführenden Unternehmen im Vergleich zu … | 0,50 % |
| 8 | p) | Kostenfeststellung, zum Beispiel nach DIN 276 | 1,00 % |
| 8 | q) | Systematische Zusammenstellung der Dokumentation, zeichnerischen Darstellungen und rechnerischen … | 0,25 % |
| **8** | | **Summe LPH 8** | **30,00 %** |
| 9 | a) | Fachliche Bewertung der innerhalb der Verjährungsfristen für Gewährleistungsansprüche festgestellten … | 1,00 % |
| 9 | b) | Objektbegehung zur Mängelfeststellung vor Ablauf der Verjährungsfristen für Mängelansprüche gegenüber den … | 0,80 % |
| 9 | c) | Mitwirken bei der Freigabe von Sicherheitsleistungen | 0,20 % |
| **9** | | **Summe LPH 9** | **2,00 %** |

### B.4 Ingenieurbauwerke (Anlage 1.4)

| LPH | Nr. | Grundleistung (gekürzt) | Bewertung |
|---|---|---|---:|
| 1 | a) | Klären der Aufgabenstellung aufgrund der Vorgaben oder der Bedarfsplanung des Auftraggebers | 1,00 % |
| 1 | b) | Ermitteln der Planungsrandbedingungen sowie Beraten zum gesamten Leistungsbedarf | 0,60 % |
| 1 | c) | Formulieren von Entscheidungshilfen für die Auswahl anderer an der Planung fachlich Beteiligter | 0,10 % |
| 1 | d) | bei Objekten nach § 41 Nummer 6 und 7, die eine Tragwerksplanung erfordern: Klären der Aufgabenstellung … | 0,05 % |
| 1 | e) | Ortsbesichtigung | 0,05 % |
| 1 | f) | Zusammenfassen, Erläutern und Dokumentieren der Ergebnisse | 0,20 % |
| **1** | | **Summe LPH 1** | **2,00 %** |
| 2 | a) | Analysieren der Grundlagen | 1,00 % |
| 2 | b) | Abstimmen der Zielvorstellungen auf die öffentlich-rechtlichen Randbedingungen sowie Planungen Dritter | 0,20 % |
| 2 | c) | Untersuchen von Lösungsmöglichkeiten mit ihren Einflüssen auf bauliche und konstruktive Gestaltung, … | 2,50 % |
| 2 | d) | Beschaffen und Auswerten amtlicher Karten | 0,10 % |
| 2 | e) | Erarbeiten eines Planungskonzepts einschließlich Untersuchung der alternativen Lösungsmöglichkeiten nach … | 10,00 % |
| 2 | f) | Klären und Erläutern der wesentlichen fachspezifischen Zusammenhänge, Vorgänge und Bedingungen | 2,50 % |
| 2 | g) | Vorabstimmen mit Behörden und anderen an der Planung fachlich Beteiligten über die Genehmigungsfähigkeit, … | 1,50 % |
| 2 | h) | Mitwirken beim Erläutern des Planungskonzepts gegenüber Dritten an bis zu 2 Terminen, | 0,50 % |
| 2 | i) | Überarbeiten des Planungskonzepts nach Bedenken und Anregungen | 0,50 % |
| 2 | j) | Kostenschätzung, Vergleich mit den finanziellen Rahmenbedingungen | 1,00 % |
| 2 | k) | Zusammenfassen, Erläutern und Dokumentieren der Ergebnisse | 0,20 % |
| **2** | | **Summe LPH 2** | **20,00 %** |
| 3 | a) | Erarbeiten des Entwurfs auf Grundlage der Vorplanung durch zeichnerische Darstellung im erforderlichen … | 18,85 % |
| 3 | b) | Erläuterungsbericht unter Verwendung der Beiträge anderer an der Planung fachlich Beteiligter | 1,00 % |
| 3 | c) | fachspezifische Berechnungen, ausgenommen Berechnungen aus anderen Leistungsbildern | 1,25 % |
| 3 | d) | Ermitteln und Begründen der zuwendungsfähigen Kosten, Mitwirken beim Aufstellen des Finanzierungsplans … | 0,50 % |
| 3 | e) | Mitwirken beim Erläutern des vorläufigen Entwurfs gegenüber Dritten an bis zu 3 Terminen, Überarbeiten des … | 0,50 % |
| 3 | f) | Vorabstimmen der Genehmigungsfähigkeit mit Behörden und anderen an der Planung fachlich Beteiligten | 0,50 % |
| 3 | g) | Kostenberechnung einschließlich zugehöriger Mengenermittlung, Vergleich der Kostenberechnung mit der … | 1,50 % |
| 3 | h) | Ermitteln der wesentlichen Bauphasen unter Berücksichtigung der Verkehrslenkung und der Aufrechterhaltung … | 0,25 % |
| 3 | i) | Bauzeiten- und Kostenplan | 0,25 % |
| 3 | j) | Zusammenfassen, Erläutern und Dokumentieren der Ergebnisse | 0,40 % |
| **3** | | **Summe LPH 3** | **25,00 %** |
| 4 | a) | Erarbeiten und Zusammenstellen der Unterlagen für die erforderlichen öffentlich-rechtlichen Verfahren oder … | 3,50 % |
| 4 | b) | Erstellen des Grunderwerbsplanes und des Grunderwerbsverzeichnisses unter Verwendung der Beiträge anderer … | 0,25 % |
| 4 | c) | Vervollständigen und Anpassen der Planungsunterlagen, Beschreibungen und Berechnungen unter Verwendung der … | 0,25 % |
| 4 | d) | Abstimmen mit Behörden | 0,25 % |
| 4 | e) | Mitwirken in Genehmigungsverfahren einschließlich der Teilnahme an bis zu 4 Erläuterungs-, Erörterungsterminen | 0,50 % |
| 4 | f) | Mitwirken beim Abfassen von Stellungnahmen zu Bedenken und Anregungen in bis zu 10 Kategorien | 0,25 % |
| **4** | | **Summe LPH 4** | **5,00 %** |
| 5 | a) | Erarbeiten der Ausführungsplanung auf Grundlage der Ergebnisse der Leistungsphasen 3 und 4 unter … | 6,50 % |
| 5 | b) | Zeichnerische Darstellung, Erläuterungen und zur Objektplanung gehörige Berechnungen mit allen für die … | 7,00 % |
| 5 | c) | Bereitstellen der Arbeitsergebnisse als Grundlage für die anderen an der Planung fachlich Beteiligten und … | 1,00 % |
| 5 | d) | Vervollständigen der Ausführungsplanung während der Objektausführung | 0,50 % |
| **5** | | **Summe LPH 5** | **15,00 %** |
| 6 | a) | Ermitteln von Mengen nach Einzelpositionen unter Verwendung der Beiträge anderer an der Planung fachlich … | 4,75 % |
| 6 | b) | Aufstellen der Vergabeunterlagen, insbesondere Anfertigen der Leistungsbeschreibungen mit … | 5,50 % |
| 6 | c) | Abstimmen und Koordinieren der Schnittstellen zu den Leistungsbeschreibungen der anderen an der Planung … | 0,75 % |
| 6 | d) | Festlegen der wesentlichen Ausführungsphasen | 0,25 % |
| 6 | e) | Ermitteln der Kosten auf Grundlage der vom Planer (Entwurfsverfasser) bepreisten Leistungsverzeichnisse | 1,25 % |
| 6 | f) | Kostenkontrolle durch Vergleich der vom Planer (Entwurfsverfasser) bepreisten Leistungsverzeichnisse mit … | 0,25 % |
| 6 | g) | Zusammenstellen der Vergabeunterlagen | 0,25 % |
| **6** | | **Summe LPH 6** | **13,00 %** |
| 7 | a) | Einholen von Angeboten | 0,10 % |
| 7 | b) | Prüfen und Werten der Angebote, Aufstellen des Preisspiegels | 2,25 % |
| 7 | c) | Abstimmen und Zusammenstellen der Leistungen der fachlich Beteiligten, die an der Vergabe mitwirken | 0,40 % |
| 7 | d) | Führen von Bietergesprächen | 0,25 % |
| 7 | e) | Erstellen der Vergabevorschläge, Dokumentation des Vergabeverfahrens | 0,50 % |
| 7 | f) | Zusammenstellen der Vertragsunterlagen | 0,10 % |
| 7 | g) | Vergleichen der Ausschreibungsergebnisse mit den vom Planer bepreisten Leistungsverzeichnissen und der … | 0,25 % |
| 7 | h) | Mitwirken bei der Auftragserteilung | 0,15 % |
| **7** | | **Summe LPH 7** | **4,00 %** |
| 8 | a) | Aufsicht über die örtliche Bauüberwachung, Koordinierung der an der Objektüberwachung fachlich … | 8,25 % |
| 8 | b) | Aufstellen, Fortschreiben und Überwachen eines Terminplans (Balkendiagramm) | 0,75 % |
| 8 | c) | Veranlassen und Mitwirken beim Inverzugsetzen der ausführenden Unternehmen | 0,25 % |
| 8 | d) | Kostenfeststellung, Vergleich der Kostenfeststellung mit der Auftragssumme | 1,25 % |
| 8 | e) | Abnahme von Bauleistungen, Leistungen und Lieferungen unter Mitwirkung der örtlichen Bauüberwachung und … | 2,50 % |
| 8 | f) | Überwachen der Prüfungen der Funktionsfähigkeit der Anlagenteile und der Gesamtanlage | 0,50 % |
| 8 | g) | Antrag auf behördliche Abnahmen und Teilnahme daran | 0,50 % |
| 8 | h) | Übergabe des Objekts | 0,50 % |
| 8 | i) | Auflisten der Verjährungsfristen der Mängelansprüche | 0,25 % |
| 8 | j) | Zusammenstellen und Übergeben der Dokumentation des Bauablaufs, der Bestandsunterlagen und der … | 0,25 % |
| **8** | | **Summe LPH 8** | **15,00 %** |
| 9 | a) | Fachliche Bewertung der innerhalb der Verjährungsfristen für Gewährleistungsansprüche festgestellten … | 0,80 % |
| 9 | b) | Objektbegehung zur Mängelfeststellung vor Ablauf der Verjährungsfristen für Mängelansprüche gegenüber den … | 0,10 % |
| 9 | c) | Mitwirken bei der Freigabe von Sicherheitsleistungen | 0,10 % |
| **9** | | **Summe LPH 9** | **1,00 %** |

### B.5 Verkehrsanlagen (Anlage 1.5)

| LPH | Nr. | Grundleistung (gekürzt) | Bewertung |
|---|---|---|---:|
| 1 | a) | Klären der Aufgabenstellung aufgrund der Vorgaben oder der Bedarfsplanung des Auftraggebers | 1,00 % |
| 1 | b) | Ermitteln der Planungsrandbedingungen sowie Beraten zum gesamten Leistungsbedarf | 0,65 % |
| 1 | c) | Formulieren von Entscheidungshilfen für die Auswahl anderer an der Planung fachlich Beteiligter | 0,10 % |
| 1 | d) | Ortsbesichtigung | 0,05 % |
| 1 | e) | Zusammenfassen, Erläutern und Dokumentieren der Ergebnisse | 0,20 % |
| **1** | | **Summe LPH 1** | **2,00 %** |
| 2 | a) | Beschaffen und Auswerten amtlicher Karten | 0,10 % |
| 2 | b) | Analysieren der Grundlagen | 0,50 % |
| 2 | c) | Abstimmen der Zielvorstellungen auf die öffentlich-rechtlichen Randbedingungen sowie Planungen Dritter | 0,30 % |
| 2 | d) | Untersuchen von Lösungsmöglichkeiten mit ihren Einflüssen auf bauliche und konstruktive Gestaltung, … | 2,00 % |
| 2 | e) | Erarbeiten eines Planungskonzepts einschließlich Untersuchung von bis zu 3 Varianten nach gleichen … | 11,00 % |
| 2 | f) | Klären und Erläutern der wesentlichen fachspezifischen Zusammenhänge, Vorgänge und Bedingungen | 2,50 % |
| 2 | g) | Vorabstimmen mit Behörden und anderen an der Planung fachlich Beteiligten über die Genehmigungsfähigkeit, … | 1,00 % |
| 2 | h) | Mitwirken bei Erläutern des Planungskonzepts gegenüber Dritten an bis zu 2 Terminen, | 0,50 % |
| 2 | i) | Überarbeiten des Planungskonzepts nach Bedenken und Anregungen | 0,50 % |
| 2 | j) | Bereitstellen von Unterlagen als Auszüge aus der Voruntersuchung zur Verwendung für ein Raumordnungsverfahren | 0,25 % |
| 2 | k) | Kostenschätzung, Vergleich mit den finanziellen Rahmenbedingungen | 1,00 % |
| 2 | l) | Zusammenfassen, Erläutern und Dokumentieren | 0,35 % |
| **2** | | **Summe LPH 2** | **20,00 %** |
| 3 | a) | Erarbeiten des Entwurfs auf Grundlage der Vorplanung durch zeichnerische Darstellung im erforderlichen … | 18,35 % |
| 3 | b) | Erläuterungsbericht unter Verwendung der Beiträge anderer an der Planung fachlich Beteiligter | 0,65 % |
| 3 | c) | Fachspezifische Berechnungen, ausgenommen Berechnungen aus anderen Leistungsbildern | 1,00 % |
| 3 | d) | Ermitteln der zuwendungsfähigen Kosten, Mitwirken beim Aufstellen des Finanzierungsplans sowie Vorbereiten … | 0,50 % |
| 3 | e) | Mitwirken beim Erläutern des vorläufigen Entwurfs gegenüber Dritten an bis zu 3 Terminen, Überarbeiten des … | 0,50 % |
| 3 | f) | Vorabstimmen der Genehmigungsfähigkeit mit Behörden und anderen an der Planung fachlich Beteiligten | 0,50 % |
| 3 | g) | Kostenberechnung einschließlich zugehöriger Mengenermittlung, Vergleich der Kostenberechnung mit der … | 0,75 % |
| 3 | h) | Überschlägige Festlegung der Abmessungen von Ingenieurbauwerken | 0,55 % |
| 3 | i) | Ermitteln der Schallimmisionen von der Verkehrsanlage nach Tabellenwerten; Festlegen der erforderlichen … | 0,50 % |
| 3 | j) | Rechnerische Festlegung des Objekts | 0,50 % |
| 3 | k) | Darlegen der Auswirkungen auf Zwangspunkte | 0,10 % |
| 3 | l) | Nachweis der Lichtraumprofile | 0,10 % |
| 3 | m) | Ermitteln der wesentlichen Bauphasen unter Berücksichtigung der Verkehrslenkung und der Aufrechterhaltung … | 0,50 % |
| 3 | n) | Bauzeiten- und Kostenplan | 0,25 % |
| 3 | o) | Zusammenfassen, Erläutern und Dokumentieren der Ergebnisse | 0,25 % |
| **3** | | **Summe LPH 3** | **25,00 %** |
| 4 | a) | Erarbeiten und Zusammenstellen der Unterlagen für die erforderlichen öffentlich-rechtlichen Verfahren oder … | 5,75 % |
| 4 | b) | Erstellen des Grunderwerbsplanes und des Grunderwerbsverzeichnisses unter Verwendung der Beiträge anderer … | 0,50 % |
| 4 | c) | Vervollständigen und Anpassen der Planungsunterlagen, Beschreibungen und Berechnungen unter Verwendung der … | 0,25 % |
| 4 | d) | Abstimmen mit Behörden | 0,75 % |
| 4 | e) | Mitwirken in Genehmigungsverfahren einschließlich der Teilnahme an bis zu 4 Erläuterungs-, Erörterungsterminen | 0,50 % |
| 4 | f) | Mitwirken beim Abfassen von Stellungnahmen zu Bedenken und Anregungen in bis zu 10 Kategorien | 0,25 % |
| **4** | | **Summe LPH 4** | **8,00 %** |
| 5 | a) | Erarbeiten der Ausführungsplanung auf Grundlage der Ergebnisse der Leistungsphasen 3 und 4 unter … | 6,50 % |
| 5 | b) | Zeichnerische Darstellung, Erläuterungen und zur Objektplanung gehörige Berechnungen mit allen für die … | 7,00 % |
| 5 | c) | Bereitstellen der Arbeitsergebnisse als Grundlage für die anderen an der Planung fachlich Beteiligten und … | 1,00 % |
| 5 | d) | Vervollständigen der Ausführungsplanung während der Objektausführung | 0,50 % |
| **5** | | **Summe LPH 5** | **15,00 %** |
| 6 | a) | Ermitteln von Mengen nach Einzelpositionen unter Verwendung der Beiträge anderer an der Planung fachlich … | 4,00 % |
| 6 | b) | Aufstellen der Vergabeunterlagen, insbesondere Anfertigen der Leistungsbeschreibungen mit … | 4,50 % |
| 6 | c) | Abstimmen und Koordinieren der Schnittstellen zu den Leistungsbeschreibungen der anderen an der Planung … | 0,50 % |
| 6 | d) | Festlegen der wesentlichen Ausführungsphasen | 0,25 % |
| 6 | e) | Ermitteln der Kosten auf Grundlage der vom Planer (Entwurfsverfasser) bepreisten Leistungsverzeichnisse | 0,50 % |
| 6 | f) | Kostenkontrolle durch Vergleich der vom Planer (Entwurfsverfasser) bepreisten Leistungsverzeichnisse mit … | 0,15 % |
| 6 | g) | Zusammenstellen der Vergabeunterlagen | 0,10 % |
| **6** | | **Summe LPH 6** | **10,00 %** |
| 7 | a) | Einholen von Angeboten | 0,10 % |
| 7 | b) | Prüfen und Werten der Angebote, Aufstellen des Preisspiegels | 2,25 % |
| 7 | c) | Abstimmen und Zusammenstellen der Leistungen der fachlich Beteiligten, die an der Vergabe mitwirken | 0,40 % |
| 7 | d) | Führen von Bietergesprächen | 0,25 % |
| 7 | e) | Erstellen der Vergabevorschläge, Dokumentation des Vergabeverfahrens | 0,50 % |
| 7 | f) | Zusammenstellen der Vertragsunterlagen | 0,10 % |
| 7 | g) | Vergleichen der Ausschreibungsergebnisse mit den vom Planer bepreisten Leistungsverzeichnissen und der … | 0,25 % |
| 7 | h) | Mitwirken bei der Auftragserteilung | 0,15 % |
| **7** | | **Summe LPH 7** | **4,00 %** |
| 8 | a) | Aufsicht über die örtliche Bauüberwachung, Koordinierung der an der Objektüberwachung fachlich … | 8,25 % |
| 8 | b) | Aufstellen, Fortschreiben und Überwachen eines Terminplans (Balkendiagramm) | 0,70 % |
| 8 | c) | Veranlassen und Mitwirken daran, die ausführenden Unternehmen in Verzug zu setzen | 0,25 % |
| 8 | d) | Kostenfeststellung, Vergleich der Kostenfeststellung mit der Auftragssumme | 1,25 % |
| 8 | e) | Abnahme von Bauleistungen, Leistungen und Lieferungen unter Mitwirkung der örtlichen Bauüberwachung und … | 2,50 % |
| 8 | f) | Antrag auf behördliche Abnahmen und Teilnahme daran | 0,40 % |
| 8 | g) | Überwachen der Prüfungen der Funktionsfähigkeit der Anlagenteile und der Gesamtanlage | 0,40 % |
| 8 | h) | Übergabe des Objekts | 0,35 % |
| 8 | i) | Auflisten der Verjährungsfristen der Mängelansprüche | 0,15 % |
| 8 | j) | Zusammenstellen und Übergeben der Dokumentation des Bauablaufs, der Bestandsunterlagen und der … | 0,75 % |
| **8** | | **Summe LPH 8** | **15,00 %** |
| 9 | a) | Fachliche Bewertung der innerhalb der Verjährungsfristen für Gewährleistungsansprüche festgestellten … | 0,80 % |
| 9 | b) | Objektbegehung zur Mängelfeststellung vor Ablauf der Verjährungsfristen für Mängelansprüche gegenüber den … | 0,10 % |
| 9 | c) | Mitwirken bei der Freigabe von Sicherheitsleistungen | 0,10 % |
| **9** | | **Summe LPH 9** | **1,00 %** |

### B.6 Tragwerksplanung (Anlage 1.6)

| LPH | Nr. | Grundleistung (gekürzt) | Bewertung |
|---|---|---|---:|
| 1 | a) | Klären der Aufgabenstellung aufgrund der Vorgaben oder der Bedarfsplanung des Auftraggebers im Benehmen … | 2,60 % |
| 1 | b) | Zusammenstellen der die Aufgabe beeinflussenden Planungsabsichten | 0,25 % |
| 1 | c) | Zusammenfassen, Erläutern und Dokumentieren der Ergebnisse | 0,15 % |
| **1** | | **Summe LPH 1** | **3,00 %** |
| 2 | a) | Analysieren der Grundlagen | 0,10 % |
| 2 | b) | Beraten in statisch-konstruktiver Hinsicht unter Berücksichtigung der Belange der Standsicherheit, der … | 0,50 % |
| 2 | c) | Mitwirken bei dem Erarbeiten eines Planungskonzepts einschließlich Untersuchung der Lösungsmöglichkeiten … | 8,00 % |
| 2 | d) | Mitwirken bei Vorverhandlungen mit Behörden und anderen an der Planung fachlich Beteiligten über die … | 0,50 % |
| 2 | e) | Mitwirken bei der Kostenschätzung und bei der Terminplanung | 0,65 % |
| 2 | f) | Zusammenfassen, Erläutern und Dokumentieren der Ergebnisse | 0,25 % |
| **2** | | **Summe LPH 2** | **10,00 %** |
| 3 | a) | Erarbeiten der Tragwerkslösung, unter Beachtung der durch die Objektplanung integrierten Fachplanungen, … | 8,50 % |
| 3 | b) | Überschlägige statische Berechnung und Bemessung | 1,50 % |
| 3 | c) | Grundlegende Festlegungen der konstruktiven Details und Hauptabmessungen des Tragwerks für zum Beispiel … | 2,25 % |
| 3 | d) | Überschlägiges Ermitteln der Betonstahlmengen im Stahlbetonbau, der Stahlmengen im Stahlbau und der … | 1,00 % |
| 3 | e) | Mitwirken bei der Objektbeschreibung bzw. beim Erläuterungsbericht | 0,50 % |
| 3 | f) | Mitwirken bei Verhandlungen mit Behörden und anderen an der Planung fachlich Beteiligten über die … | 0,25 % |
| 3 | g) | Mitwirken bei der Kostenberechnung und bei der Terminplanung | 0,50 % |
| 3 | h) | Mitwirken beim Vergleich der Kostenberechnung mit der Kostenschätzung | 0,25 % |
| 3 | i) | Zusammenfassen, Erläutern und Dokumentieren der Ergebnisse | 0,25 % |
| **3** | | **Summe LPH 3** | **15,00 %** |
| 4 | a) | Aufstellen der prüffähigen statischen Berechnungen für das Tragwerk unter Berücksichtigung der … | 21,00 % |
| 4 | b) | Bei Ingenieurbauwerken: Erfassen von normalen Bauzuständen | 1,00 % |
| 4 | c) | Anfertigen der Positionspläne für das Tragwerk oder Eintragen der statischen Positionen, der … | 7,00 % |
| 4 | d) | Zusammenstellen der Unterlagen der Tragwerksplanung zur Genehmigung | 0,25 % |
| 4 | e) | Abstimmen mit Prüfämtern und Prüfingenieuren oder Eigenkontrolle | 0,50 % |
| 4 | f) | Vervollständigen und Berichtigen der Berechnungen und Pläne | 0,25 % |
| **4** | | **Summe LPH 4** | **30,00 %** |
| 5 | a) | Durcharbeiten der Ergebnisse der Leistungsphasen 3 und 4 unter Beachtung der durch die Objektplanung … | 7,00 % |
| 5 | b) | Anfertigen der Schalpläne in Ergänzung der fertig gestellten Ausführungspläne des Objektplaners | 12,00 % |
| 5 | c) | Zeichnerische Darstellung der Konstruktionen mit Einbau- und Verlegeanweisungen, zum Beispiel … | 18,00 % |
| 5 | d) | Aufstellen von Stahl- oder Stücklisten als Ergänzung zur zeichnerischen Darstellung der Konstruktionen mit … | 2,50 % |
| 5 | e) | Fortführen der Abstimmung mit Prüfämtern und Prüfingenieuren oder Eigenkontrolle | 0,50 % |
| **5** | | **Summe LPH 5** | **40,00 %** |
| 6 | a) | Ermitteln der Betonstahlmengen im Stahlbetonbau, der Stahlmengen in Stahlbau und der Holzmengen im … | 1,00 % |
| 6 | b) | Überschlägiges Ermitteln der Mengen der konstruktiven Stahlteile und statisch erforderlichen Verbindungs- … | 0,50 % |
| 6 | c) | Mitwirken beim Erstellen der Leistungsbeschreibung als Ergänzung zu den Mengenermittlungen als Grundlage … | 0,50 % |
| **6** | | **Summe LPH 6** | **2,00 %** |

### B.7 Technische Ausrüstung (Anlage 1.7)

| LPH | Nr. | Grundleistung (gekürzt) | Bewertung |
|---|---|---|---:|
| 1 | a) | Klären der Aufgabenstellung aufgrund der Vorgaben oder der Bedarfsplanung des Auftraggebers im Benehmen … | 1,50 % |
| 1 | b) | Ermitteln der Planungsrandbedingungen und Beraten zum Leistungsbedarf und ggf. zur technischen Erschließung | 0,30 % |
| 1 | c) | Zusammenfassen, Erläutern und Dokumentieren der Ergebnisse | 0,20 % |
| **1** | | **Summe LPH 1** | **2,00 %** |
| 2 | a) | Analysieren der Grundlagen, Mitwirken beim Abstimmen der Leistungen mit den Planungsbeteiligten | 0,80 % |
| 2 | b) | Erarbeiten eines Planungskonzepts, dazu gehören z.B.: Vordimensionieren der Systeme und maßbestimmenden … | 5,25 % |
| 2 | c) | Aufstellen eines Funktionsschemas bzw. Prinzipschaltbildes für jede Anlage | 1,00 % |
| 2 | d) | Klären und Erläutern der wesentlichen fachübergreifenden Prozesse, Randbedingungen und Schnittstellen, … | 0,80 % |
| 2 | e) | Vorverhandlungen mit Behörden über die Genehmigungsfähigkeit und mit den zu beteiligenden Stellen zur … | 0,20 % |
| 2 | f) | Kostenschätzung nach DIN 276 (2.Ebene) und bei der Terminplanung | 0,70 % |
| 2 | g) | Zusammenfassen, Erläutern und Dokumentieren der Ergebnisse | 0,25 % |
| **2** | | **Summe LPH 2** | **9,00 %** |
| 3 | a) | Durcharbeiten des Planungskonzepts (stufenweise Erarbeitung einer Lösung) unter Berücksichtigung aller … | 5,50 % |
| 3 | b) | Festlegen aller Systeme und Anlagenteile | 0,25 % |
| 3 | c) | Berechnen und Bemessen der technischen Anlagen und Anlagenteile, Abschätzen von jährlichen Bedarfswerten … | 9,95 % |
| 3 | d) | Übergeben der Berechnungsergebnisse an andere Planungsbeteiligte zum Aufstellen vorgeschriebener … | 0,25 % |
| 3 | e) | Verhandlungen mit Behörden und mit anderen zu beteiligenden Stellen über die Genehmigungsfähigkeit | 0,15 % |
| 3 | f) | Kostenberechnung nach DIN 276 (3.Ebene) und bei der Terminplanung | 0,65 % |
| 3 | g) | Kostenkontrolle durch Vergleich der Kostenberechnung mit der Kostenschätzung | 0,10 % |
| 3 | h) | Zusammenfassen, Erläutern und Dokumentieren der Ergebnisse | 0,15 % |
| **3** | | **Summe LPH 3** | **17,00 %** |
| 4 | a) | Erarbeiten und Zusammenstellen der Vorlagen und Nachweise für öffentlich-rechtliche Genehmigungen oder … | 1,75 % |
| 4 | b) | Vervollständigen und Anpassen der Planungsunterlagen, Beschreibungen und Berechnungen | 0,25 % |
| **4** | | **Summe LPH 4** | **2,00 %** |
| 5 | a) | Erarbeiten der Ausführungsplanung auf Grundlage der Ergebnisse der Leistungsphasen 3 und 4 (stufenweise … | 4,50 % |
| 5 | b) | Fortschreiben der Berechnungen und Bemessungen zur Auslegung der technischen Anlagen und Anlagenteile … | 8,50 % |
| 5 | c) | Anfertigen von Schlitz- und Durchbruchsplänen | 4,00 % |
| 5 | d) | Fortschreibung des Terminplans | 0,50 % |
| 5 | e) | Fortschreiben der Ausführungsplanung auf den Stand der Ausschreibungsergebnisse und der dann vorliegenden … | 0,50 % |
| 5 | f) | Prüfen und Anerkennen der Montage- und Werkstattpläne der ausführenden Unternehmen auf Übereinstimmung mit … | 4,00 % |
| **5** | | **Summe LPH 5** | **22,00 %** |
| 6 | a) | Ermitteln von Mengen als Grundlage für das Aufstellen von Leistungsverzeichnissen in Abstimmung mit … | 2,90 % |
| 6 | b) | Aufstellen der Vergabeunterlagen, insbesondere mit Leistungsverzeichnissen nach Leistungsbereichen, … | 3,05 % |
| 6 | c) | Mitwirken beim Abstimmen der Schnittstellen zu den Leistungsbeschreibungen der anderen an der Planung … | 0,10 % |
| 6 | d) | Ermitteln der Kosten auf Grundlage der vom Planer bepreisten Leistungsverzeichnisse | 0,75 % |
| 6 | e) | Kostenkontrolle durch Vergleich der vom Planer bepreisten Leistungsverzeichnisse mit der Kostenberechnung | 0,10 % |
| 6 | f) | Zusammenstellen der Vergabeunterlagen | 0,10 % |
| **6** | | **Summe LPH 6** | **7,00 %** |
| 7 | a) | Einholen von Angeboten | 0,10 % |
| 7 | b) | Prüfen und Werten der Angebote, Aufstellen der Preisspiegel nach Einzelpositionen, Prüfen und Werten der … | 3,50 % |
| 7 | c) | Führen von Bietergesprächen | 0,50 % |
| 7 | d) | Vergleichen der Ausschreibungsergebnisse mit den vom Planer bepreisten Leistungsverzeichnissen und der … | 0,25 % |
| 7 | e) | Erstellen der Vergabevorschläge, Mitwirken bei der Dokumentation der Vergabeverfahren | 0,50 % |
| 7 | f) | Zusammenstellen der Vertragsunterlagen und bei der Auftragserteilung | 0,15 % |
| **7** | | **Summe LPH 7** | **5,00 %** |
| 8 | a) | Überwachen der Ausführung des Objekts auf Übereinstimmung mit der öffentlich-rechtlichen Genehmigung oder … | 17,50 % |
| 8 | b) | Mitwirken bei der Koordination der am Projekt Beteiligten | 0,30 % |
| 8 | c) | Aufstellen, Fortschreiben und Überwachen des Terminplans (Balkendiagramm) | 0,65 % |
| 8 | d) | Dokumentation des Bauablaufs (Bautagebuch) | 0,50 % |
| 8 | e) | Prüfen und Bewerten der Notwendigkeit geänderter oder zusätzlicher Leistungen der Unternehmer und der … | 0,10 % |
| 8 | f) | Gemeinsames Aufmaß mit den ausführenden Unternehmen | 2,25 % |
| 8 | g) | Rechnungsprüfung in rechnerischer und fachlicher Hinsicht mit Prüfen und Bescheinigen des Leistungsstandes … | 6,50 % |
| 8 | h) | Kostenkontrolle durch Überprüfen der Leistungsabrechnungen der ausführenden Unternehmen im Vergleich zu … | 0,85 % |
| 8 | i) | Kostenfeststellung | 0,80 % |
| 8 | j) | Mitwirken bei Leistungs- u. Funktionsprüfungen | 0,50 % |
| 8 | k) | fachtechnische Abnahme der Leistungen auf Grundlage der vorgelegten Dokumentation, Erstellung eines … | 2,50 % |
| 8 | l) | Antrag auf behördliche Abnahmen und Teilnahme daran | 0,10 % |
| 8 | m) | Prüfung der übergebenen Revisionsunterlagen auf Vollzähligkeit, Vollständigkeit und stichprobenartige … | 0,75 % |
| 8 | n) | Auflisten der Verjährungsfristen der Ansprüche auf Mängelbeseitigung | 0,10 % |
| 8 | o) | Überwachen der Beseitigung der bei der Abnahme festgestellten Mängel | 1,50 % |
| 8 | p) | Systematische Zusammenstellung der Dokumentation, der zeichnerischen Darstellungen und rechnerischen … | 0,10 % |
| **8** | | **Summe LPH 8** | **35,00 %** |
| 9 | a) | Fachliche Bewertung der innerhalb der Verjährungsfristen für Gewährleistungsansprüche festgestellten … | 0,50 % |
| 9 | b) | Objektbegehung zur Mängelfeststellung vor Ablauf der Verjährungsfristen für Mängelansprüche gegenüber den … | 0,40 % |
| 9 | c) | Mitwirken bei der Freigabe von Sicherheitsleistungen | 0,10 % |
| **9** | | **Summe LPH 9** | **1,00 %** |


## Anhang C – Referenzimplementierung Rechenkern (TypeScript)

> Abhängigkeitsfrei, lauffähig mit `node --experimental-strip-types`. Erzeugt die Testvektoren aus Kap. 11. Für den Produktivbetrieb Geldbeträge auf Decimal umstellen (Kap. 3).

```ts
// HOAI-2021-Rechenkern – Referenzimplementierung (ohne Abhängigkeiten)
// Alle Beträge in Euro (netto). Rundung erst am Ende auf Cent.

export type Bezugsgroesse = 'kosten' | 'flaeche_ha' | 'verrechnungseinheiten';

export interface TafelZeile {
  x: number;                     // anrechenbare Kosten / Fläche / VE
  werte: [number, number][];     // je Zone [von, bis]
}

export interface Honorartafel {
  id: string;                    // z. B. "HOAI2021_§35"
  bezugsgroesse: Bezugsgroesse;
  zonen: number;                 // 3 oder 5
  zeilen: TafelZeile[];          // aufsteigend nach x sortiert
}

export type TafelStatus = 'innerhalb' | 'unterhalb' | 'oberhalb';

export interface InterpolationsErgebnis {
  honorar: number;               // Grundhonorar 100 % (vor Phasen)
  status: TafelStatus;
  rechenweg: {
    uw: number; ow: number;      // unterer/oberer Tafelwert (x)
    huw: number; how: number;    // Honorar am unteren/oberen Tafelwert
  };
}

export const runden = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;

/** Honorarsatz 0 = Basishonorarsatz ("von"), 1 = oberer Honorarsatz ("bis"). */
export function interpoliere(
  t: Honorartafel, x: number, zone: number, satz: number,
  optionen: { ausserhalb: 'fehler' | 'extrapolieren' } = { ausserhalb: 'fehler' },
): InterpolationsErgebnis {
  if (zone < 1 || zone > t.zonen) throw new Error(`Zone ${zone} gibt es in ${t.id} nicht`);
  if (satz < 0 || satz > 1) throw new Error('Honorarsatz muss zwischen 0 und 1 liegen');
  const z = t.zeilen;
  const wert = (i: number) => {
    const [von, bis] = z[i].werte[zone - 1];
    return von + (bis - von) * satz;
  };
  let i: number;
  let status: TafelStatus = 'innerhalb';
  if (x < z[0].x) { status = 'unterhalb'; i = 0; }
  else if (x > z[z.length - 1].x) { status = 'oberhalb'; i = z.length - 2; }
  else { i = 0; while (i < z.length - 2 && z[i + 1].x <= x) i++; }
  if (status !== 'innerhalb' && optionen.ausserhalb === 'fehler') {
    throw new Error(`${x} liegt ${status} der Tafel ${t.id} – Honorar frei vereinbaren`);
  }
  // exakte Tafelwerte direkt zurückgeben
  const exakt = z.findIndex((r) => r.x === x);
  if (exakt >= 0) {
    const h = wert(exakt);
    return { honorar: h, status, rechenweg: { uw: x, ow: x, huw: h, how: h } };
  }
  const uw = z[i].x, ow = z[i + 1].x, huw = wert(i), how = wert(i + 1);
  const honorar = huw + (how - huw) * (x - uw) / (ow - uw); // § 13 HOAI
  return { honorar, status, rechenweg: { uw, ow, huw, how } };
}

/** § 33 Abs. 2 / § 42 Abs. 2 / § 46 Abs. 2: nicht selbst geplante Technische Anlagen */
export function anrechenbarTechnikMitverarbeitet(sonstige: number, technik: number): number {
  const grenze = 0.25 * sonstige;
  return technik <= grenze ? technik : grenze + (technik - grenze) / 2;
}

/** Punktbewertung → Honorarzone. grenzen = Obergrenzen je Zone, z. B. [10,18,26,34,42] */
export function zoneAusPunkten(punkte: number, grenzen: number[]): number {
  const idx = grenzen.findIndex((g) => punkte <= g);
  if (idx < 0) throw new Error('Punktzahl über Maximum');
  return idx + 1;
}

/** § 11 Abs. 3: Minderung der LPH 1–6 bei Wiederholungen (n = 1 → erste Wiederholung) */
export function wiederholungsfaktor(n: number): number {
  if (n <= 0) return 1;       // Erstplanung
  if (n <= 4) return 0.5;     // 1.–4. Wiederholung: −50 %
  if (n <= 7) return 0.4;     // 5.–7. Wiederholung: −60 %
  return 0.1;                 // ab 8. Wiederholung: −90 %
}

/** § 56 Abs. 4: Anlagengruppe mit Anlagen in verschiedenen Honorarzonen */
export function tgaMehrereZonen(
  t: Honorartafel, anteile: { zone: number; kosten: number }[], satz: number,
): number {
  const summe = anteile.reduce((s, a) => s + a.kosten, 0);
  return anteile.reduce((h, a) => {
    const voll = interpoliere(t, summe, a.zone, satz).honorar;
    return h + voll * (a.kosten / summe);
  }, 0);
}

export interface PhasenPosition { lph: number; prozent: number }

/** Summe der Phasenhonorare; prozent = vereinbarter (Angebot) oder erbrachter (Rechnung) Anteil */
export function phasenhonorar(grundhonorar: number, phasen: PhasenPosition[]) {
  const zeilen = phasen.map((p) => ({ ...p, betrag: grundhonorar * p.prozent / 100 }));
  return { zeilen, summe: zeilen.reduce((s, z) => s + z.betrag, 0) };
}
```

**Laden der Tafeln aus `honorartafeln_hoai2021.json`:**

```ts
import tafeln from './honorartafeln_hoai2021.json' with { type: 'json' };
const t35 = tafeln.find((t) => t.id === '§35')!;
interpoliere(t35, 400_000, 3, 0).honorar; // 51440.5
```
