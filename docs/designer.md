# Rolle – Designer

## Auftrag

Oberfläche von ProjectPulse an **Linear.app** ausrichten: dicht, ruhig, tastatur-zuerst.
Grundlage: [`design.md`](design.md). Fachlich: [`CLAUDE.md`](../CLAUDE.md) und die Funktionsbeschreibung.

## Abliefern

Für jede neue Seite oder jeden größeren Umbau:

1. **Kurzer Vorschlag** (≤ 1 Seite, hier im Repo oder als Kommentar in der Aufgabe):
   - Zweck der Seite in einem Satz.
   - Primäre Aktion, sekundäre Aktionen.
   - Dichte-Variante (Standard: 13 px, 32-px-Zeile).
   - Tastatur-Shortcuts, auch der `⌘K`-Eintrag.
   - Leerzustand, Lade-Skelett, Fehlerfall.
2. **Umsetzung in Tailwind-Klassen** gegen die Tokens aus `design.md`. Keine Hex-Werte im Code.
3. **Screenshots in zwei Themes** (Hell + Dunkel), Standardbreite 1 440 px, plus eine Mobile-Ansicht 390 px.

## Entscheidungsregeln

- **Im Zweifel weglassen.** Jedes Pixel muss einen Nutzen haben.
- **Zuerst eine Zeile, dann eine Karte.** Karten nur für Hero-KPIs im Dashboard.
- **Zuerst Shortcut, dann Button.** Wenn eine Aktion keinen Shortcut verdient, braucht sie auch keinen prominenten Button.
- **Zahlen rechts, mono, mit Einheit.** Immer. Auch in Listen und Chips.
- **Status zeigt Text + Punkt.** Keine gefüllten Pills.
- **Deutsch, Imperativ, knapp.** „Freigeben“, nicht „Freigabe erteilen“. „Fehlt“, nicht „Dieser Wert ist leider nicht vorhanden“.

## Interaktions-Muster (verbindlich)

| Aktion | Muster |
|---|---|
| Suchen + Springen | `⌘K`-Palette, keine extra Suchleiste pro Seite |
| Filter | Popover, Mehrfachauswahl, bleibt gespeichert pro Nutzer (Rolle: `saved_filter`) |
| Zeile öffnen | Klick auf Primär-Spalte; **nicht** die ganze Zeile klickbar |
| Zeilenaktion | Hover → Button-Reihe rechts, `⌘⇧.` fokussiert die Aktionen |
| Mehrfachauswahl | Checkbox erscheint beim Hover; Sammelleiste unten im Viewport |
| Neuer Datensatz | Shortcut `C`, Modal, sofort fokussiertes Primärfeld |
| Speichern | Automatisch bei Feld-Blur, Toast „Gespeichert · ⌘Z“ für 4 s |
| Löschen | Modal „Wirklich löschen?“ nur wenn irreversibel; sonst Undo-Toast |

## Grenzen

- Keine neuen Farben einführen, ohne `design.md` zu erweitern.
- Keine Schriften außer Inter und JetBrains Mono.
- Kein Dark-Mode-only-Feature. Jede Ansicht muss hell und dunkel funktionieren.
- Keine Werte aus Linear kopieren, die fachlich nicht passen. Linear ist der Stil, nicht die Fachlogik.

## Zusammenarbeit mit der Umsetzung

- Komponenten liegen in `apps/web/src/components/ui/`. Vor einer neuen Variante prüfen, ob eine vorhandene erweiterbar ist.
- Zeichne gegen echte Daten des Demo-Mandanten (Login `MH`), nicht gegen Lorem-Ipsum.
- Bei Konflikt mit der Spezifikation: **Fachspezifikation gewinnt.** Designer-Vorschlag dokumentieren und in die Rückfrage an die Produktseite geben.

## Primitive-Katalog

Nutze diese Bausteine, bevor du eigene baust. Fehlt etwas, erweitere das vorhandene Primitive statt ein neues anzulegen.

| Datei | Export | Zweck |
|---|---|---|
| `basics.tsx` | `Input`, `Label`, `Card`, `CardHeader`, `CardTitle`, `CardDescription`, `CardContent` | Grundfelder. Karten nur für Hero-KPIs. |
| `basics.tsx` | `Badge` | neutrale Zähler und Labels (muted/outline) |
| `basics.tsx` | `Status` | Status-Anzeige mit Textfarbe + Punkt (success/warning/danger/muted) |
| `basics.tsx` | `Kbd` | Tastenkürzel-Anzeige |
| `button.tsx` | `Button` | Varianten default/outline/secondary/ghost/destructive/link; Größen xs/sm/default/lg/icon/icon-sm/icon-xs |
| `form.tsx` | `Select`, `Textarea`, `Checkbox`, `Field`, `FormError` | Formularfelder; `Textarea` wächst mit |
| `form.tsx` | `Tabs`, `TabsList`, `TabsTrigger`, `TabsContent` | Reiter |
| `form.tsx` | `Table`, `Th`, `Td`, `Tr` | flache Tabelle; `num`-Prop für Zahl-Spalten (rechtsbündig + Mono) |
| `form.tsx` | `EmptyState`, `Section` | Leerzustand mit optionaler Aktion; Abschnittskopf |
| `form-dialog.tsx` | `FormDialog` | Dialog mit Formular, `size="sm"/"md"/"lg"` (480/640/800 px), destruktiver Slot, ⌘Enter |
| `overlays.tsx` | `Dialog*`, `DropdownMenu*`, `Tooltip*`, `Command*` | Overlays. Dialog-Content ist flach mit weichem Schatten. |
| `filters.tsx` | `SearchInput` | Suchfeld mit Icon; optional Debounce. Ersetzt handgebautes `<Input pl-8>` + `<SearchIcon>`. |
| `filters.tsx` | `FilterBar` | Filter-Zeile, flex-wrap, gap 12 px. Standard-Layout für Filter-Reihen. |
| `filters.tsx` | `ColumnCheckboxes`, `loadColumns` | Spaltenwahl mit localStorage-Persistenz. |

**Entscheidungsregel:** Wenn eine neue Komponente nur ein bestehendes Primitive dekoriert (z. B. Suchfeld mit Icon), dann erweitere das Primitive, nicht die Seite.
