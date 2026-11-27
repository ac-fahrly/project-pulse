-- Phase 6: RLS für Ziele, Forecast und Angebotsverfolgung (1.5.1).
SELECT pulse_enable_tenant_rls('target_set');
SELECT pulse_enable_tenant_rls('target_per_fte', true, false);
-- Monatsziele und Anpassungsprotokoll entstehen automatisch; das Protokoll ist selbst die Nachvollziehbarkeit (3.4)
SELECT pulse_enable_tenant_rls('team_month_target', false, false);
SELECT pulse_enable_tenant_rls('target_adjustment_log', false, false);
SELECT pulse_enable_tenant_rls('forecast_version');
SELECT pulse_enable_tenant_rls('forecast_line', true, false);
SELECT pulse_enable_tenant_rls('offer_tracking');
