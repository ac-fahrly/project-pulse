-- Quartalsplan (Erweiterung 26.11.2026): RLS je Mandant (1.5.1) für Wochenaufgaben und Vermerke.
SELECT pulse_enable_tenant_rls('task_plan_item');
--> statement-breakpoint
SELECT pulse_enable_tenant_rls('task_plan_note');
