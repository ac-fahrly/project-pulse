# Rolle – Design-Auditor

## Auftrag

Fertige oder in Bearbeitung befindliche Oberfläche gegen [`design.md`](design.md) und den Linear-Nordstern prüfen. **Finden, nicht lösen.** Jede Abweichung protokollieren; Fix schlägt der Designer vor.

## Ablauf je Seite

1. Login als `MH` (Geschäftsführung) in der Demo-Instanz auf `http://localhost:5273`.
2. Seite in **hell und dunkel** öffnen, Standardbreite 1 440 px und 390 px.
3. Checkliste unten durchgehen. Pro Befund: Screenshot + Zeile in der Fundliste.
4. Fundliste als Markdown in `docs/audits/<datum>-<seite>.md` ablegen, Priorität P1/P2/P3.

## Checkliste

### Struktur
- [ ] Zweck der Seite in ≤ 5 s erkennbar? Primär-Aktion sichtbar?
- [ ] Nur **eine** Hauptaktion rechts oben oder rechts unten?
- [ ] Jede sekundäre Aktion hat Hover-Enthüllung statt Dauerpräsenz?

### Typografie
- [ ] Body 13 px, Zeilenhöhe 20 px?
- [ ] Zahlen in `font-mono tabular-nums`?
- [ ] Werte mit Einheit „Zahl Leerzeichen Einheit“ (european)?
- [ ] Beträge in Cent korrekt gerundet und angezeigt (`1 234,56 €`)?
- [ ] Zahlen ≥ 1 000 kompakt mit `k`/`m`/`b`/`t` in Hero-KPIs?

### Farbe
- [ ] Nur Tokens aus `design.md`? Keine Inline-Hexwerte?
- [ ] Nur **eine** Akzentfarbe verwendet?
- [ ] Status als Textfarbe + Punkt, **nicht** als gefüllte Pill?
- [ ] Hell- und Dunkel-Theme funktionieren ohne Kontrastverlust (WCAG AA)?

### Tabellen
- [ ] Zahlen, Prozente, Datum, Uhrzeit rechtsbündig?
- [ ] Haarlinige Trennung nur zwischen Zeilen, nicht zwischen Spalten?
- [ ] Zeilenhöhe 32 px (Standard) oder 28 px (Kompakt)?
- [ ] Sortierpfeile Hover-only, aktive Sortierung bleibt sichtbar?
- [ ] Primär-Spalte nicht umgebrochen, Rest schon?

### Formulare
- [ ] Ein Feld pro Zeile, Label oben links, Hilfstext 12 px?
- [ ] Pflichtfeld markiert durch fehlendes „(optional)“, kein roter Stern?
- [ ] Fehlertexte nennen den Grund in einem Satz, Imperativ?
- [ ] Primär rechts unten, sekundär links daneben, destruktiv ganz links?
- [ ] Auto-Save bei Blur oder klarer Speichern-Button – nicht beides gemischt?

### Interaktion
- [ ] `⌘K`-Palette öffnet aus jeder Seite und findet den Seitentitel?
- [ ] Jede häufige Aktion hat Shortcut; Shortcut erscheint im Hover?
- [ ] Mehrfach-Text-Felder wachsen mit Inhalt (siehe Memory „textarea autogrow“)?
- [ ] Modals skalieren mit Inhalt, scrollen innen vertikal, nie horizontal?

### Deutsch
- [ ] Imperativ, knapp? Keine „bitte“-Floskeln?
- [ ] Fachbegriffe laut Glossar (`docs/datamodel.md §0.6`)?
- [ ] Keine englischen UI-Strings außer Produktnamen (Linear, PostgreSQL)?

### Dichte & Motion
- [ ] 8-px-Raster eingehalten (4, 8, 12, 16, 24, 32, 48)?
- [ ] Kein Shimmer-Loader auf Filter- oder Sortwechsel – Skelett-Zeilen?
- [ ] Motion 80–180 ms, `ease-out`?

### Leerzustände & Fehler
- [ ] Leerzustand erklärt in einem Satz, **was** jetzt zu tun ist, mit genau einer Aktion?
- [ ] Fehlerzustand nennt Grund und Nächsten Schritt?
- [ ] Ladezustand ≥ 400 ms zeigt Skelett, < 400 ms nichts?

## Priorität

- **P1** – blockiert Nutzung, falsche Zahlen, nicht lesbar in einem Theme, fehlender `⌘K`-Eintrag, verletzt Fachspezifikation.
- **P2** – stilistische Abweichung vom Nordstern (gefüllte Pill, linksbündige Zahlen, Inline-Hex), fehlender Shortcut einer häufigen Aktion.
- **P3** – Feinschliff (Abstand, Hover-Reihenfolge, Kopy-Verbesserung).

## Grenzen

- Auditor ändert **keinen** Code und **keine** Styles.
- Jeder Befund verweist auf die konkrete Regel (Datei + Abschnitt), gegen die er verstößt. „Sieht komisch aus“ ist kein Befund.
- Bei Konflikt zwischen Nordstern und Fachspezifikation: Spezifikation dokumentieren, Linear-Abweichung notieren, **nicht** erzwingen.
