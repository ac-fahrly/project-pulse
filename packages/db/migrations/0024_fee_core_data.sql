-- Stufe 2a (Spec-Update 25.11.2026): bestehende Honorarpositionen auf das neue Modell (Berechnungsart, Bezugswert aus
-- Kostenquelle) und die Zuordnungsschlüssel der Phasen von Positionsindex auf Positions-ID umstellen.
UPDATE fee_position SET calc = 'qty', qty = hours, unit_price_cents = rate_cents, unit = 'h' WHERE kind = 'time';
--> statement-breakpoint
UPDATE fee_position SET calc = 'pct', pct = pct_of_fee, pct_basis = 'net_total' WHERE kind = 'additional' AND pct_of_fee IS NOT NULL;
--> statement-breakpoint
UPDATE fee_position SET calc = 'flat' WHERE kind IN ('flat', 'special') OR (kind = 'additional' AND pct_of_fee IS NULL);
--> statement-breakpoint
-- bisherige Ansätze galten als vereinbart (Textform), Bezugswert aus der Kostenermittlung → Kostenquelle
UPDATE fee_position SET basis_mode = CASE basis_source WHEN 'cost_estimate' THEN 'costs' ELSE 'manual' END, text_form = true WHERE kind = 'hoai';
--> statement-breakpoint
-- Zuordnungsschlüssel: „<Ansatz>:<Index>:LP3“ → „<Ansatz>:<Leistungsbild-ID>:LP3“, „<Ansatz>:<Index>“ → „<Ansatz>:item:<ID>“
UPDATE phase ph
SET fee_key = fp.calculation_id::text || ':' || fp.id::text || substr(ph.fee_key, length(fp.calculation_id::text || ':' || fp.sort::text) + 1)
FROM fee_position fp
WHERE fp.kind = 'hoai' AND ph.fee_key LIKE fp.calculation_id::text || ':' || fp.sort::text || ':%';
--> statement-breakpoint
UPDATE phase ph SET fee_key = fp.calculation_id::text || ':group:' || fp.id::text
FROM fee_position fp
WHERE fp.kind = 'hoai' AND ph.fee_key = fp.calculation_id::text || ':group:' || fp.sort::text;
--> statement-breakpoint
UPDATE phase ph SET fee_key = fp.calculation_id::text || ':item:' || fp.id::text
FROM fee_position fp
WHERE fp.kind <> 'hoai' AND ph.fee_key = fp.calculation_id::text || ':' || fp.sort::text;
