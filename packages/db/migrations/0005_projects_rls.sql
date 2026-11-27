-- Phase 3: RLS für Projekttabellen (1.5.1), Verweise auf Projekte/Phasen aus Stammdaten, Sync-Helfer.
SELECT pulse_enable_tenant_rls('project');
SELECT pulse_enable_tenant_rls('project_manager_assignment');
SELECT pulse_enable_tenant_rls('project_status_history');
SELECT pulse_enable_tenant_rls('order_intake');
SELECT pulse_enable_tenant_rls('order_intake_line', true, false);
SELECT pulse_enable_tenant_rls('phase');
SELECT pulse_enable_tenant_rls('project_marker', true, false);
SELECT pulse_enable_tenant_rls('phase_marker', true, false);
SELECT pulse_enable_tenant_rls('project_measure', true, false);
SELECT pulse_enable_tenant_rls('progress_entry');
SELECT pulse_enable_tenant_rls('personal_project_filter', false, false);
SELECT pulse_enable_tenant_rls('phase_template');
SELECT pulse_enable_tenant_rls('phase_template_item', true, false);
--> statement-breakpoint
-- 11.1 Persönlicher Projektfilter: zusätzlich nur der eigene Nutzer
CREATE POLICY own_filter ON personal_project_filter AS RESTRICTIVE
  USING (user_id = app_user_id()) WITH CHECK (user_id = app_user_id());
--> statement-breakpoint
-- 2.4 Tätigkeiten je Projekt, 2.1.4 externe Sätze je Projekt/Phase
ALTER TABLE activity ADD CONSTRAINT activity_project_fk
  FOREIGN KEY (tenant_id, project_id) REFERENCES project (tenant_id, id) ON DELETE CASCADE;
ALTER TABLE external_rate ADD CONSTRAINT external_rate_project_fk
  FOREIGN KEY (tenant_id, project_id) REFERENCES project (tenant_id, id) ON DELETE CASCADE;
ALTER TABLE external_rate ADD CONSTRAINT external_rate_phase_fk
  FOREIGN KEY (tenant_id, phase_id) REFERENCES phase (tenant_id, id) ON DELETE CASCADE;
ALTER TABLE team ADD CONSTRAINT team_margin_ck CHECK (margin_pct IS NULL OR margin_pct BETWEEN 0 AND 100);
ALTER TABLE tenant_options ADD CONSTRAINT tenant_options_margin_ck CHECK (default_margin_pct BETWEEN 0 AND 100);
--> statement-breakpoint
-- Höchstens ein Auftragseingang „Beauftragung“ je Projekt (4.3)
CREATE UNIQUE INDEX order_intake_one_commission_uq ON order_intake (tenant_id, project_id) WHERE kind = 'commission';
