# Audit – Komponentensystem

**Datum:** 2026-11-27
**Auditor:** Claude (Rolle laut `docs/auditor.md`)
**Umfang:** Design-Tokens (`apps/web/src/index.css`), UI-Primitives (`apps/web/src/components/ui/*`), Shell (`apps/web/src/components/shell/*`), Querschnittskomponenten (`documents.tsx`).
**Gegen:** `docs/design.md` (Nordstern Linear.app).

## Nachgang 2026-11-27 – Umsetzung

Fixes im Anschluss an diesen Audit umgesetzt (Status in der Tabelle unten mit ✅ markiert):

- **Tokens:** Primary auf Linear-Indigo `oklch(0.55 0.17 273)` / dunkel `oklch(0.68 0.14 273)`; `--success`, `--warning` eingeführt; Motion-Tokens `--motion-fast/base/slow`, `--ease-out`; Hintergrund neutral, kein Blau-Tint; Accent neutral (kein Hue).
- **Button:** `shadow-xs` entfernt (default, outline); Größenskala auf 24/28/32 px verdichtet (`xs`, `sm`, `default`, `lg`); `icon-xs` ergänzt.
- **Input/Select/Card:** `shadow-xs` entfernt; Card-Padding auf 16 px (p-4), Radius auf Standard; JSDoc-Hinweis an `Card` („nur Hero-KPIs“).
- **Badge:** `default` auf neutralen Muted-Look vereinheitlicht (kein Primary-Tint). Alt-Aufrufe tragen weiter.
- **Status:** neues Primitive `<Status tone="success|warning|danger|muted">` (Text + Punkt) in `basics.tsx`.
- **Textarea:** harte Mindesthöhe entfernt; JS-Autogrow via `useLayoutEffect`; `rows={1}`-Start.
- **Table:** Karten-Rahmen entfernt; `Th` ohne Flächenfüllung; Zeilen-Hover auf Accent neutral; EmptyState bekommt `action`-Slot.
- **FormDialog:** `size="sm"|"md"|"lg"` (480/640/800 px, Backcompat `wide` → `lg`); destruktiver Slot links; ⌘/Ctrl+Enter löst Primär aus; Content-fit statt `top-%`; Buttonlabel „Wird gespeichert“.
- **Overlays:** `shadow-lg/md` ersetzt durch dezenten weichen Schatten; Tooltip bekommt Haarlinie + Popover-Hintergrund; Dropdown- und Dialog-Content tragen `border-border`.
- **Sidebar:** aktives Item + Zähler auf neutral (`bg-accent`/`bg-muted` ohne Hue); Phase-Label auf `text-xs` gehoben.
- **Shell-Header:** Höhe von `h-14` (56 px) auf `h-12` (48 px) – im 8-px-Raster.
- **CommandPalette:** neue Gruppe „Aktionen“ mit sechs Verben (Projekt/Rechnung/Angebot anlegen, Zeit erfassen, Abwesenheit beantragen, Reisekosten erfassen) – gefiltert nach Rechten.
- **Documents:** Karten-Rahmen entfernt, flache Zeilen mit Hover-Enthüllung des Lösch-Buttons.

Typecheck grün (`pnpm --filter @pulse/web typecheck`). HMR-Reloads sauber.

Nicht gemacht (bewusst offen):
- Konsumenten-Seiten (Badges auf `<Status>` umstellen, Tabellen-Wrapper angleichen) – separater Durchgang.
- Dark-Mode-Kontrastmessung (WCAG AA) – eigener Audit-Lauf.
- Skelett-Lade-Zustände statt Shimmer in Listen – noch keine Shimmer vorhanden, erst bei Bedarf.

## Zusammenfassung

Die Shell (Sidebar, ⌘K-Palette, Kopfzeile, Theme) sitzt sehr nah am Nordstern: 32-px-Zeilen, `⌘K`, Tastaturfokus, deutsche Imperative, Tooltips mit Hotkeys.
Die Primitives weichen an mehreren Stellen vom Nordstern ab, am deutlichsten:

1. **Akzentfarbe** ist Teal statt Linear-Indigo – Grundwert in `index.css`, zieht sich durch die ganze App.
2. **Flächen tragen Schatten** (`shadow-xs/md/lg`) – Nordstern ist flach mit Haarlinien.
3. **`Badge`-Primitive füllt** per Default – lädt zur gefüllten Status-Pill ein, die `design.md` ausdrücklich verbietet.
4. **`Textarea` hat harte Mindesthöhe** – widerspricht der globalen Autogrow-Regel (siehe Nutzer-Erinnerung).
5. **Tabelle liegt in einer Karte** mit `bg-card`, `rounded-md` und gefülltem Kopf (`bg-muted/50`) – Linear-Tabellen sind rahmen- und füllungsfrei.

Insgesamt: 4 × P1, 10 × P2, 11 × P3. Kein Finding blockiert die Nutzung, aber P1/P2 zusammen definieren den Charakter der Oberfläche und sollten vor dem nächsten Screenshot-Durchgang adressiert werden.

## Befunde

### Tokens – `apps/web/src/index.css`

- **P2 · Akzentfarbe weicht vom Nordstern ab.** `--primary` ist `oklch(0.52 0.1 185)` (Teal). `design.md` nennt Linear-Indigo `#5E6AD2` / dunkel `#7B88E6`. Regel: `design.md › Tokens › Farbe`. Fix beim Designer: `--primary`-Wert ersetzen; `--ring` folgt.
- **P2 · Keine Status-Tokens.** `design.md` definiert `success`, `warning`, `danger` als Textfarbe + Punkt. In `index.css` fehlen sie; es gibt nur `--destructive`. Jede Statusdarstellung muss heute Hex-Werte oder Tailwind-Grundfarben erfinden. Regel: `design.md › Farbe`. Fix: Tokens einführen, `@theme inline` ergänzen.
- **P3 · Hintergrund leicht blau gefärbt.** `--background: oklch(0.985 0.002 247)` – kein reines `#FFFFFF`. `design.md` nennt `#FFFFFF` / `#FAFAFA`. Kein funktionaler Fehler, aber nicht ruhig-neutral.
- **P3 · `--radius-lg` bricht 8-px-Raster.** `--radius: 0.5rem` (8 px) + `--radius-lg = radius + 2px` → 10 px. Zulässig sind 4/8/12/16/24/32/48. Regel: `design.md › Raum & Rhythmus`.
- **P3 · Kein Motion-Token.** `design.md` nennt 80 / 120 / 180 ms, `ease-out`. Komponenten benutzen `transition-colors` ohne Dauer- oder Easing-Steuerung. Fix: `--motion-fast/base` einführen.

### `ui/button.tsx`

- **P2 · Buttons tragen Schatten.** `default` und `outline` setzen `shadow-xs`. `design.md`: „Flächen flach, Rahmen haarlinig.“ Regel: `design.md › Prinzipien 1`.
- **P2 · Keine `xs`-Größe für Zeilenaktionen.** Vorhanden: `default h-9`, `sm h-8`, `lg h-10`, `icon`, `icon-sm`. Für 32-px-Tabellenzeilen gibt es kein passendes Textbutton-Preset – Primitives drücken Autor:innen in `sm` (`text-xs`) oder `ghost`. Regel: `design.md › Tabellenregeln` (Dichte), `designer.md › Hover-Enthüllung`.
- **P3 · `sm` bricht Baseline.** `sm` nutzt `text-xs` (12 px). Baseline ist 13 px (`design.md › Tokens › Typografie`). Fix: `sm` auf `text-sm` heben und über Höhe/Padding komprimieren.
- **P3 · `destructive`-Variante vorhanden, aber ohne Konvention zur Position.** `design.md › Formulare` fordert „destruktiv ganz links“; `FormDialog` setzt sie nicht um (siehe unten).

### `ui/basics.tsx`

- **P1 · `Badge` verleitet zu gefüllten Status-Pills.** `default`-Variante: `bg-primary/12 text-primary`, `muted`: `bg-muted text-muted-foreground`. `design.md`: „Status wird über Textfarbe und Punktsymbole gezeigt, nicht über großflächige Füllungen.“ – und explizit im Gegen-Beispiel: „Große farbige Status-Pills“. Ohne Alternative werden Statusse heute sicher so gebaut. Regel: `design.md › Prinzipien 5`, `Gegen-Beispiele`.
- **P2 · Keine Status-Punkt-Komponente.** Es existiert keine `<Status variant="success|warning|danger">` als Text + Punkt. Designer muss sie neu bauen; bis dahin greift jede Seite zum `Badge`. Regel: `design.md › Prinzipien 5`.
- **P2 · `Input` trägt Schatten.** `shadow-xs` im Basis-Style – gleicher Grund wie Button.
- **P2 · `Card`-Paddings brechen Raster.** `CardHeader: p-5 pb-3` (20 / 12), `CardContent: p-5 pt-0` (20) – 20 px ist nicht im Satz {4,8,12,16,24,32,48}. Regel: `design.md › Raum & Rhythmus`.
- **P3 · `Card` global verfügbar lädt zur Überdosis ein.** `design.md`: „Karten nur im Dashboard-Hero (Kennzahlen).“ Primitive selbst ist in Ordnung, aber ohne Nutzungsregel im Kommentar. Fix: Kurzer JSDoc-Hinweis am Export.

### `ui/form.tsx`

- **P1 · `Textarea` hat harte Mindesthöhe `min-h-20`.** Widerspricht der verbindlichen Regel „Any multi-line text input must start at 1 row and expand to fit content via JS auto-resize“ (nutzer-erweiterte Regel, siehe `design.md`-Intention). Ohne JS-Autogrow bleibt die Mindesthöhe sichtbar. Regel: `design.md › Formulare`, Nutzer-Memory „textarea autogrow“.
- **P2 · Tabelle in einer Karte.** `Table` wrappt das Element in `rounded-md border bg-card` + `overflow-x-auto`. Linear-Nordstern: flache Tabelle direkt in der Seite. Regel: `design.md › Komponentenbar` („Zeile, nicht Karte“).
- **P2 · Tabellen-Kopf gefüllt.** `Th` nutzt `bg-muted/50`. Nordstern: dezente `text-muted-foreground`-Zeile ohne Flächenfüllung. Regel: `design.md › Tabellenregeln`.
- **P3 · `Field`-Abstand 6 px (`space-y-1.5`) nicht im Raster.** Zulässig 4 / 8 / 12. Fix: `space-y-1` (4 px) oder `space-y-2` (8 px).
- **P3 · `EmptyState` ohne Aktionsschnittstelle.** Nordstern erklärt „was jetzt zu tun ist, mit genau einer Aktion“; die Komponente nimmt nur `children`. Regel: `auditor.md › Leerzustände`.
- **P3 · `TabsTrigger` nutzt Primary-Border für aktiv.** OK, aber `data-[state=active]:border-primary` färbt in Teal; sobald `--primary` auf Indigo wechselt, dreht sich die Semantik. Reiner Hinweis, kein eigenständiger Fehler.

### `ui/form-dialog.tsx`

- **P2 · Kein destruktiver Slot.** `FormDialog` kennt nur `Abbrechen` + `Submit`. `design.md › Formulare`: „Primär rechts unten, sekundär links daneben, destruktiv ganz links.“ Für Lösch-Modals wird heute ein eigener Dialog gebaut oder die Reihenfolge bricht.
- **P2 · Modalbreiten `max-w-lg` / `max-w-2xl` ≠ 480 / 640 / 800.** `max-w-lg` = 512 px, `max-w-2xl` = 672 px. Regel: `design.md › Raum & Rhythmus`.
- **P3 · Positionierung per `top-[15%]`, `top-[8%]`, `top-[5%]`.** Prozent am Viewport, abhängig von Höhe statt vom Inhalt. `design.md`: „Modal fit-to-content, innen scrollbar.“ Fix: zentrieren mit `max-h`-Deckel, nicht top-%.
- **P3 · Kein `⌘ + Enter` auf Submit.** `design.md › Prinzipien 3`, `designer.md › Shortcut, dann Button`.
- **P3 · Button-Label „Speichern …“ im Pending.** Punkt-Punkt-Punkt mit Leerzeichen davor ist deutsch korrekt, aber `designer.md › knapp`: besser `Speichern` + separater Spinner, oder `Wird gespeichert`.

### `ui/overlays.tsx`

- **P2 · `DialogContent` default `shadow-lg`.** Modals brauchen Tiefe, aber der doc-Nordstern ist flach + Haarlinie. Kompromiss möglich (Modal bleibt mit Schatten), sollte aber bewusst in `design.md › Tokens` als Ausnahme festgehalten werden. Entweder Dok anpassen oder Schatten reduzieren auf `shadow-sm`.
- **P2 · `DropdownMenuContent` nutzt `shadow-md`.** Gleicher Fall, hier ist Fix einfacher (Haarlinie + sehr dezenter Schatten `shadow-xs`).
- **P3 · `Tooltip` setzt Hintergrund auf `bg-foreground`.** Dunkle Tooltip-Bubble auf dunklem Hintergrund – Nordstern okay, aber im Dark-Mode fehlt Rand/Trennung. Fix: Haarlinie `border border-border`.
- **P3 · `CommandInput` Höhe `h-11`.** 44 px – dichter geht’s noch (`h-10`), wenn ⌘K zur Kernansicht werden soll.

### `shell/app-shell.tsx`

- **P3 · Header-Höhe `h-14` (56 px) nicht im 8-px-Satz {4,8,...,48}.** Regel: `design.md › Raum & Rhythmus`. Fix: `h-12` (48 px) oder `h-16` (64 px).
- **OK · ⌘K/Ctrl+K**-Shortcut global ✅ (`design.md › Prinzipien 3`).
- **OK · Modal-Sidebar** mit `side="left"` auf Mobile ✅.
- **OK · `print:hidden` / Druckpfad** – vorsichtig gedacht, nicht im Scope dieses Audits.

### `shell/sidebar.tsx`

- **P2 · Aktives Element nutzt Accent-Fläche.** `bg-accent font-medium text-accent-foreground`. Im Hell-Mode ist Accent `oklch(0.94 0.012 190)` (farbig-blass). Nordstern: leichte neutrale Hervorhebung ohne Hue. Regel: `design.md › Farbe` („nur neutral + ein Akzent“).
- **P2 · Zähler-Badge mit gefüllter Primary-Pill.** Linear benutzt für Counter zwar teils gefüllte Pills, aber nicht in Primary-Ton – lieber neutral + mono. Fix: `bg-muted text-foreground`. Regel: `design.md › Farbe`.
- **P3 · Phase-Label `P{n}` als `text-[10px]`.** 10 px bricht Typo-Skala. Fix: `text-xs` (12 px), `text-muted-foreground/70` beibehalten.
- **OK · Zeilenhöhe `h-8` (32 px) ✅.**
- **OK · Collapsed-Dropdown je Gruppe ✅, Tooltip-Fallback ✅.**
- **OK · Version `v…` in Mono ✅.**

### `shell/command-palette.tsx`

- **P1 · Nur Navigation + Theme + Tenant + Logout.** Nordstern-⌘K ist verb-reich: „Neues Projekt“, „Rechnung freigeben“, „Mitarbeiter einstellen“. Heute: nur Sprunglinks. Regel: `designer.md › Shortcut, dann Button`, `design.md › Prinzipien 3`. Fix: Aktionsgruppe mit kontextfreien Verben einführen (z. B. `project.create`, `invoice.new`, `absence.request`).
- **P3 · Theme-Eintrag-`value` mischt Sprachen.** `value="Dunkelmodus Hellmodus umschalten Theme"` – OK für Suche, aber unschön. Fix: `keywords`-Prop verwenden statt alles im `value`.
- **OK · `loop`-Modus ✅, Gruppenköpfe ✅.**

### `documents.tsx` (Querschnitt)

- **P1 · Ganze Liste in gerundetem Rahmen + divide-y, Zeilenhöhe `py-1.5` (6 px) + `text-sm`.** Mischt Card-Rahmen mit sehr enger Zeile (effektiv ~28 px). Entweder flache Liste ohne Rahmen oder Linear-Table-Primitive nutzen. Regel: `design.md › Komponentenbar`.
- **P3 · Größe + Datum in einem Span `size · fmtDate`.** Mono + Muted ✅, aber Tabellen-rechtsbündig wäre ehrlicher. Regel: `design.md › Tabellenregeln`.
- **P3 · Lösch-Button direkt neben Datei immer sichtbar.** Hover-Enthüllung wäre nordstern-näher. Regel: `designer.md › Hover enthüllt`.
- **OK · Lock-Icon für GoBD-Sperre mit Tooltip** – Textfarbe muted ✅.

## Priorität-Zusammenfassung

| # | Priorität | Fundort | Thema | Status |
|---|---|---|---|---|
| 1 | P1 | `basics.tsx › Badge` | gefüllte Status-Pill als Default | ✅ default auf muted vereinheitlicht; neues `<Status>` |
| 2 | P1 | `form.tsx › Textarea` | harte Mindesthöhe, keine Autogrow | ✅ JS-Autogrow, start bei 1 Zeile |
| 3 | P1 | `command-palette.tsx` | kein Verb-Bereich (nur Navigation) | ✅ Gruppe „Aktionen“ mit 6 Verben |
| 4 | P1 | `documents.tsx` | gerahmte Liste statt flacher Zeile | ✅ flache Liste, Hover-Enthüllung |
| 5 | P2 | `index.css` | Akzent Teal statt Linear-Indigo | ✅ Indigo `#5E6AD2` / dunkel `#7B88E6` |
| 6 | P2 | `index.css` | keine Status-Tokens | ✅ `--success`, `--warning` + Dark-Mode |
| 7 | P2 | `button.tsx` | `shadow-xs` auf Default + Outline | ✅ entfernt |
| 8 | P2 | `button.tsx` | fehlende `xs`-Textbutton-Größe | ✅ `xs` + `icon-xs` ergänzt |
| 9 | P2 | `basics.tsx › Input` | `shadow-xs` | ✅ entfernt |
| 10 | P2 | `basics.tsx › Card` | Paddings 20 px außerhalb des Rasters | ✅ auf 16 px (p-4) |
| 11 | P2 | `form.tsx › Table` | Tabellen-Wrapper als Karte | ✅ Karten-Rahmen entfernt |
| 12 | P2 | `form.tsx › Th` | Kopfzeile mit `bg-muted/50` gefüllt | ✅ Füllung entfernt |
| 13 | P2 | `form-dialog.tsx` | kein destruktiver Slot, Breiten ≠ 480/640/800 | ✅ `size`, destruktiver Slot, ⌘Enter |
| 14 | P2 | `overlays.tsx` | `DropdownMenuContent` `shadow-md` | ✅ weicher Schatten + Haarlinie |
| 15 | P2 | `sidebar.tsx` | aktives Item mit Accent-Hue; Counter in Primary | ✅ neutral |
| 16 | P3 | diverse | Raster-/Baseline-Minibrüche | ⚠️ Header `h-12`, Field `space-y-1`, `text-xs`; Rest minor |

## Nicht geprüft

- Seiten (Dashboard, Projektliste, Honorar-Editor, Freigaben) – in dieser Session nicht gegen Demo-Daten angeschaut.
- Dark-Mode-Kontraste (WCAG AA) – gehört in einen separaten Lauf mit Kontrast-Messung.
- Motion-Timing im Browser (nur im Code gelesen).
- Druckpfad (`print:hidden`) – außer Scope.
