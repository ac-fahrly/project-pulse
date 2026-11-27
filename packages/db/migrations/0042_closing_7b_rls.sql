-- Phase 8 / Punkt 7b Jahresabschluss (10.3): RLS je Mandant (1.5.1) für die Urlaubsabrechnung.
SELECT pulse_enable_tenant_rls('vacation_settlement');
