# Audit – Suche, Tabellen, Buttons, Filter

**Datum:** 2026-11-27
**Auditor:** Claude (`docs/auditor.md`)
**Umfang:** 59 Seiten in `apps/web/src/pages/**/*.tsx` gegen die vier Querschnittsmuster Suche, Tabelle, Button, Filter.
**Gegen:** `docs/design.md` (Nordstern Linear.app).

## Kurzfassung

- **Primitives funktionieren im Ganzen.** 32 von 46 Seiten nutzen `Table`/`Th`/`Td`/`Tr`. Button-Varianten werden konsistent benannt (meist `outline` + `sm`). Keine Imperativ-Verstöße in Labels.
- **Suche ist das größte Duplikat.** 15 Seiten bauen jeweils eine eigene Such-Komponente (`<Input pl-8>` + absolut platzierte `SearchIcon`), kein gemeinsames Primitive.
- **Filter sind ad-hoc.** Fast jede Seite setzt Filter in `useState` ohne Persistenz. Status-Filter dreimal identisch, dreimal einzeln. Nur `adressen.tsx` nutzt das Backend `saved_filter`.
- **Zwei Tabellen umgehen das `num`-Primitive** (`quartalsplan.tsx`, `druck.tsx`). `text-right` ohne Mono-Schrift bricht die Ausrichtungsregel.
- **Spalten-Checkboxen** gibt es bisher nur auf `offene-posten.tsx`, mit eigener localStorage-Logik.

## Befunde

### 1 Suche

- **15 Reimplementierungen** desselben Musters: `<div className="relative">` → `<SearchIcon absolute>` → `<Input pl-8>`. Beispiele:
  - `pages/stammdaten/mitarbeiter-liste.tsx:54`
  - `pages/stammdaten/adressen.tsx:101`
  - `pages/projekte/projektliste.tsx:95`
  - `pages/erfassung/kosten.tsx:68`
  - `pages/projekte/projektstaende.tsx:85`
  - `pages/stammdaten/honorar-kataloge.tsx:503`
  - `pages/projekte/fee-editor.tsx:519`
- **Keine Debounce.** Jede Tastenbetätigung filtert sofort – bei kurzen Listen OK, bei langen Projektlisten unnötige Re-Renders.
- **⌘K ist Navigation-only.** `CommandInput` wird außerhalb der Palette nirgendwo wiederverwendet.

**Fix:** `SearchInput`-Primitive in `components/ui/filters.tsx` (Icon + Input, optional Debounce).

### 2 Tabellen

- **32 / 46 Seiten** nutzen `Table`/`Th`/`Td`/`Tr` korrekt.
- **Zwei Problemstellen** umgehen das Primitive und brechen die Mono-/Rechts-Regel:
  - `pages/projekte/quartalsplan.tsx:234, 253` – eigenes `<th>`/`<td>` mit `text-right`, keine Mono-Schrift.
  - `pages/abrechnung/druck.tsx` – Rechnungs-Druck mit manuellem `<table>`; Zahlen über `className="num text-right"` statt `Td num`.
- **Keine Sortierung-UI** irgendwo – keine Pfeile, keine Klick-Header. `design.md › Tabellenregeln` sieht Hover-Pfeile vor; bei wenigen Zeilen vertretbar, bei Projektliste und Adressen aber fehlt.
- **Keine Caption** – vertretbar bei einer Tabelle pro Seite, bei mehreren Tabellen (z. B. Projekt-Controlling) unklar, welche welche ist.

**Fix:**
- `quartalsplan.tsx` und `druck.tsx` auf `Td num` umstellen.
- Spätere Stufe: `SortableTh` als Addendum zu `Th` (keine Schmerzen heute, nice-to-have).

### 3 Buttons

Histogramm der Nutzung (grob, aus 59 Dateien):

| Variant | Zahl | Kommentar |
|---|---|---|
| `outline` | ~180 | Default-Sekundär – OK. |
| `ghost` | ~120 | Icon-Buttons, kleine Aktionen – OK. |
| `default` | ~40 | Primär-Submit – OK. |
| `secondary` | 0 | existiert, wird nirgends genutzt. |
| `destructive` | 1 | nur `adressen-tools.tsx:369`. Zu wenig, aber Primitive ist vorhanden. |
| `link` | 1 | `organisation.tsx:329`. |

Größen: `sm` ~180, `default` ~20, `icon-sm` ~60, `icon` ~10. `xs` und `lg` kaum benutzt. Mit der neuen Dichte (default = 32 px) wird sich das verschieben.

**Inline-Button-Elemente mit eigener Stylung (sollten ins Primitive migrieren):**

| Datei:Zeile | Zweck |
|---|---|
| `pages/erfassung/zeiterfassung.tsx:494` | Tagesumschalter (Mono + Underline) |
| `pages/projekte/projektliste.tsx:127` | „ok“-Button für Bulk-Ergebnis |
| `pages/projekte/quartalsplan.tsx:254` | KW-Toggle |
| `pages/projekte/quartalsplan.tsx:339` | Aufklappen |
| `pages/projekte/projekt-status.tsx:283` | Phase aufklappen |
| `pages/projekte/fee-editor.tsx:694` | Aufklappen |
| `pages/abrechnung/rechnung-detail.tsx:235` | Kopieren aus Tabelle |
| `pages/stammdaten/vorlagen.tsx:246–247` | Bearbeiten / Löschen (2 Stück) |
| `pages/projekte/projekt-honorar.tsx:863` | Untergruppe anlegen |

→ keine aktuelle Fehlbenennung, aber **Styling-Drift**. Sollte `Button variant="ghost" size="xs"` nutzen oder (für Text-Links) `variant="link"`.

**Labels:** Keine Imperativ-Verstöße gefunden. Alle Labels sind kurz und direkt.

**Destruktive Positionierung:** Konform.

**Fix:** In einem späteren Durchgang die 11 Inline-Buttons auf `Button variant="ghost|link" size="xs"` umstellen; für heute nicht kritisch.

### 4 Filter

| Mechanismus | Verwendung | Persistenz |
|---|---|---|
| **URL-Params** | nur `quartalsplan.tsx` | ja (Shareable) |
| **`useState` lokal** | `adressen`, `projektliste`, `offene-posten`, `freigaben`, viele mehr | **nein** (verloren bei Reload) |
| **`saved_filter`-API** | nur `adressen.tsx:117` (via `SavedFilters`-Komponente) | ja, pro Nutzer |
| **`localStorage`** | `offene-posten.tsx:28` (Spaltenwahl) | ja, aber geräte-gebunden |
| **Dropdown-Select** | ~20 Seiten für Status, OE, Rolle, Marker | keine (im Filter-State) |
| **Checkbox-Gruppen** | `projektliste.tsx:111–112` (Abgeschlossene zeigen, Nur meine) | keine |
| **Datumsbereich** | **keiner** – kein Primitive, keine Verwendung |

**Duplikate (gleicher Filter, drei Umsetzungen):**
- **Status-Filter:** `adressen.tsx:108`, `offene-posten.tsx:95`, `projektliste.tsx:103` – jedes Mal `<Select>` mit eigener Options-Liste in der jeweiligen Datei.
- **Suchfeld:** siehe Abschnitt 1.

**Filter-Leiste als Layout:** Jede Seite bastelt ihr eigenes `<div className="flex flex-wrap gap-…">` für die Filter-Reihe. Kein gemeinsamer Container.

**Fix:**
- `SearchInput` (siehe 1)
- `FilterBar`-Layout-Wrapper (flex-wrap, gap-3, items-end)
- `ColumnCheckboxes` für Spalten-Toggle mit localStorage-Key
- `SavedFilterSelect` bleibt zurückgestellt bis zweiter Konsument auftaucht (heute nur `adressen.tsx`).

## Umsetzungsplan (dieser Audit → Code)

1. **Neue Datei `components/ui/filters.tsx`** mit `SearchInput`, `FilterBar`, `ColumnCheckboxes`.
2. **Suche migrieren** – oben 5 benannte Seiten.
3. **FilterBar-Wrapper** einziehen an denselben 5 Seiten (Layout-Konsistenz).
4. **`num`-Verstöße** in `quartalsplan.tsx` und `druck.tsx` korrigieren (soweit ohne Riesen-Diff).
5. **Designer-Dok** um Primitive-Katalog ergänzen.

**Nicht in diesem Durchgang:**
- `SavedFilterSelect` (zu früh)
- Sortier-Header (keine Schmerzen heute)
- Inline-Button → Primitive für die 11 Spezialfälle (eigener Durchgang)
- Datumsbereich-Picker (kein Konsument vorhanden)

## Nachgang 2026-11-27 – Umsetzung

- **Neue Datei `apps/web/src/components/ui/filters.tsx`** mit `SearchInput`, `FilterBar`, `ColumnCheckboxes`, `loadColumns`.
- **5 Seiten migriert:** `mitarbeiter-liste.tsx`, `adressen.tsx`, `projektliste.tsx`, `erfassung/kosten.tsx`, `projektstaende.tsx`. Je ~5 Zeilen Boilerplate pro Seite entfernt.
- **`num`-Verstöße korrigiert:** nach näherer Prüfung sind die Fundstellen in `quartalsplan.tsx` und `druck.tsx` **keine echten Verstöße** – Zahlen laufen dort über `className="num"` oder innere Spans mit `num`-Klasse; die `text-right`-Treffer gehören zu Aktionsspalten (Buttons) und sind korrekt. Audit-Finding präzisiert.
- **Typecheck grün**, Lint grün für die geänderten Dateien.

**Noch offen (10 Seiten mit Such-Boilerplate):**
`honorar-kataloge.tsx`, `fee-editor.tsx`, `angebot-beleg.tsx` sowie weitere Konsumenten – in einem späteren Durchgang migrieren, sobald eine Seite ohnehin angefasst wird.
