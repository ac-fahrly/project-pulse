-- 2.4 Kataloge des Honorarmoduls (Spec-Update 25.11.2026, Stufe 2b): RLS je Mandant (1.5.1).
SELECT pulse_enable_tenant_rls('fee_catalog_override');
SELECT pulse_enable_tenant_rls('fee_rule_set');
SELECT pulse_enable_tenant_rls('fee_rule_profile');
SELECT pulse_enable_tenant_rls('fee_text_template');
