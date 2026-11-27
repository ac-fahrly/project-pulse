-- Phase 8 / Punkt 7a Periodenabschluss (10.1): RLS je Mandant (1.5.1) für Überstundenmonate und -buchungen.
SELECT pulse_enable_tenant_rls('overtime_month');
--> statement-breakpoint
SELECT pulse_enable_tenant_rls('overtime_adjustment');
