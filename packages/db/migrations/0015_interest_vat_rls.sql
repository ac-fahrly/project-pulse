-- Entscheidungen zu Phase 7: Basiszinssatz je Mandant (Verwaltung pflegt jedes Halbjahr), erste Mahnstufe nach 5 Tagen.
SELECT pulse_enable_tenant_rls('interest_base_rate');
--> statement-breakpoint
-- Startwerte aus der zentralen Vorlage für bestehende Mandanten
INSERT INTO interest_base_rate (tenant_id, valid_from, rate_pct)
SELECT t.id, b.valid_from, b.rate_pct FROM tenant t CROSS JOIN base_interest_rate b
ON CONFLICT DO NOTHING;
--> statement-breakpoint
-- Zahlungserinnerung nach 5 Tagen Zahlungsverzug (nur, wo noch der alte Vorschlag von 7 Tagen steht)
UPDATE dunning_level SET days_after_previous = 5 WHERE level = 1 AND days_after_previous = 7;
