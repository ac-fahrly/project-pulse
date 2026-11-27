-- Phase 8 / Punkt 5a Reisekosten (6.4): RLS je Mandant (1.5.1) für Fahrzeugstamm, Länderliste, Reisen und Positionen.
-- Die Inlandssätze der Länderliste legt ensureTravelRates() beim Migrieren an („bitte prüfen“).
SELECT pulse_enable_tenant_rls('vehicle');
--> statement-breakpoint
SELECT pulse_enable_tenant_rls('travel_rate');
--> statement-breakpoint
SELECT pulse_enable_tenant_rls('travel_report');
--> statement-breakpoint
SELECT pulse_enable_tenant_rls('travel_item');
