-- Phase 5: RLS für aktive Warnungen (1.5.1); höchstens eine offene Warnung je Projekt, Phase und Ereignis (9.3).
SELECT pulse_enable_tenant_rls('project_warning');
--> statement-breakpoint
CREATE UNIQUE INDEX project_warning_open_uq ON project_warning (tenant_id, project_id, phase_id, kind) NULLS NOT DISTINCT
  WHERE resolved_on IS NULL;
