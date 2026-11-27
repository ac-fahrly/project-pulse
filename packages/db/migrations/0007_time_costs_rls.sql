-- Phase 4: RLS für Erfassung und Hauptbuch (1.5.1); Prüfstufen der Optionen (6.1).
SELECT pulse_enable_tenant_rls('absence_type');
SELECT pulse_enable_tenant_rls('absence');
SELECT pulse_enable_tenant_rls('time_entry');
SELECT pulse_enable_tenant_rls('time_clock', true, false);
SELECT pulse_enable_tenant_rls('timesheet_month');
SELECT pulse_enable_tenant_rls('timesheet_event');
SELECT pulse_enable_tenant_rls('cost_booking');
SELECT pulse_enable_tenant_rls('cost_booking_split', true, false);
-- Hauptbuch wird aus Quellen erzeugt; protokolliert werden die Quellen, nicht jede erzeugte Zeile
SELECT pulse_enable_tenant_rls('posting', false, false);
--> statement-breakpoint
ALTER TABLE tenant_options ADD CONSTRAINT tenant_options_levels_ck
  CHECK (break_check_level IN ('off','warn','block') AND work_time_check_level IN ('off','warn','block'));
ALTER TABLE tenant_options ADD CONSTRAINT tenant_options_worktime_ck
  CHECK (daily_warn_minutes BETWEEN 60 AND 1440 AND daily_max_minutes BETWEEN daily_warn_minutes AND 1440
         AND rest_minutes BETWEEN 0 AND 1440 AND average_weeks BETWEEN 1 AND 52 AND own_entry_edit_days BETWEEN 0 AND 366);
