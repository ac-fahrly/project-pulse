# Design – ProjectPulse

Nordstern: **Linear.app**. Dichte, tastatur-zuerst, ruhig, inhaltszentriert.
Dieses Dokument ist verbindlich. Abweichungen nur mit Begründung.

## Prinzipien

1. **Inhalt vor Chrom.** Keine Kästen, Schatten oder Verzierungen, die keinen Informationsnutzen haben. Rahmen nur haarlinig (1 px), Flächen flach.
2. **Dichte vor Luft.** Zielbaseline 13 px Text, Zeilenhöhe 20 px, Zeilenhöhe Tabellen 32 px. Lieber eine weitere Spalte als ein Icon.
3. **Tastatur zuerst.** Jede wiederholt genutzte Aktion hat einen Shortcut. `⌘K` öffnet die Befehlsleiste; Shortcuts erscheinen beim Hover neben dem Label.
4. **Hover enthüllt.** Sekundäraktionen erscheinen beim Hover auf der Zeile, nicht dauerhaft. Primäraktion bleibt sichtbar.
5. **Eine Akzentfarbe.** Alles andere ist neutral. Status wird über Textfarbe und Punktsymbole gezeigt, nicht über großflächige Füllungen.
6. **Ruhige Bewegung.** 120–180 ms, `ease-out`. Kein Hüpfen, kein Shimmer-Loader auf Datenwechseln – Skelett-Zeilen genügen.
7. **Deutsch (11.1).** UI-Texte knapp, Imperativ (z. B. „Freigeben“, nicht „Freigabe erteilen“). Fehlertexte nennen den Grund, keine Höflichkeiten.

## Tokens

### Typografie

| Token | Wert | Verwendung |
|---|---|---|
| `font-sans` | Inter | Alles außer Zahlen |
| `font-mono` | JetBrains Mono | Zahlen, Beträge, Projektnummern, Stunden (immer `tabular-nums`) |
| `text-xs` | 12 / 16 | Hilfstexte, Chips |
| `text-sm` | 13 / 20 | **Standard-Body und Tabellenzellen** |
| `text-base` | 14 / 22 | Formular-Labels |
| `text-lg` | 16 / 24 | Seitentitel |
| `text-xl` | 20 / 28 | Hero-Zahlen Dashboard |

Zahlen immer `font-mono tabular-nums`, Werte mit Einheit „Zahl Leerzeichen Einheit“ (european). Zahlen ≥ 1 000 kompakt mit `k`, `m`, `b`, `t`.

### Farbe

Nur neutral + ein Akzent. Kein zusätzliches Blau, Grün, Lila.

| Token | Hell | Dunkel |
|---|---|---|
| `bg` | `#FFFFFF` | `#0A0A0A` |
| `bg-elev` | `#FAFAFA` | `#111111` |
| `fg` | `#111111` | `#F5F5F5` |
| `fg-muted` | `#6B6B6B` | `#9A9A9A` |
| `border` | `#EBEBEB` | `#1F1F1F` |
| `accent` | `#5E6AD2` (Linear-Indigo) | `#7B88E6` |
| `success` | Textfarbe `#10794B` / Punkt | Punkt `#2FBE7C` |
| `warning` | Textfarbe `#915A00` / Punkt | Punkt `#F0A82B` |
| `danger` | Textfarbe `#A3341F` / Punkt | Punkt `#E5564C` |

Hintergrundfüllung nur für ausgewählte Zeile (`bg-elev`) und Hover-Zeile (`#F5F5F5` / `#141414`). **Nie** für Statusbadges.

### Raum & Rhythmus

8-px-Raster. Zulässige Werte: 4, 8, 12, 16, 24, 32, 48. Alles andere ist falsch.

- Seitenpadding: 24 px
- Tabellenzellen: 8 px horizontal, 6 px vertikal
- Formularzeilen: 12 px vertikal
- Modalbreite: 480 / 640 / 800 px (xs/s/m), nie dazwischen

### Motion

| Wechsel | Dauer | Easing |
|---|---|---|
| Hover-Hervorhebung | 80 ms | linear |
| Modal/Popover | 120 ms | ease-out |
| Seitenwechsel | nein (SPA sofort) | – |
| Zahlenwechsel | nein | – |

## Tabellenregeln

- Zahlen, Beträge, Prozente, Datum, Uhrzeit → **rechtsbündig**, immer.
- Text, Kennungen → linksbündig.
- Haarlinige Trennung zwischen Zeilen, **nicht** zwischen Spalten.
- Sortier-Pfeile nur beim Hover; die aktive Sortierung bleibt sichtbar.
- Primär-Spalte (meist Name/Nummer) wird nicht umgebrochen; der Rest schon.

## Formulare

- Ein Feld pro Zeile, Label links oben, Hilfstext unten (12 px, `fg-muted`).
- Pflichtfeld markiert durch fehlendes „(optional)“ – kein roter Stern.
- Fehler **unter** dem Feld, einzeilig, nennt die Regel („mindestens 10 Zeichen“).
- Primär-Button rechts unten, sekundär links daneben, destruktiv ganz links.

## Komponentenbar

- **Zeile**, nicht Karte. Karten nur im Dashboard-Hero (Kennzahlen).
- **Popover** statt Dropdown für Mehrfachoptionen.
- **Toast** nur für Hintergrundergebnisse (Speichern bestätigt, Export fertig). Unterbrechend ist Modal.
- **Modal** fit-to-content, innen scrollbar, nie horizontal.

## Gegen-Beispiele

- ❌ Große farbige Status-Pills (lila/grün gefüllt).
- ❌ Icons links neben jedem Menüpunkt auf Seitenebene (nur in Submenüs okay).
- ❌ Zentrierte Fließtexte oder Formulare.
- ❌ Loader-Shimmer bei Filterwechsel – Skelett-Zeilen.
- ❌ Zahlen in Inter, linksbündig, mit Komma + Punkt gemischt.
