-- Phase 2: Stammdaten absichern (1.5.1 RLS, Grundregel 2 Zeiträume überschneidungsfrei) und
-- Firmenstandard der Wochenarbeitszeit versionieren (2.1.2): Wert aus tenant_options übernehmen.
CREATE EXTENSION IF NOT EXISTS btree_gist;
--> statement-breakpoint
INSERT INTO work_time_standard (tenant_id, valid_from, weekly_minutes)
SELECT o.tenant_id, make_date(coalesce(t.first_fiscal_year, 2000), 1, 1), o.standard_weekly_minutes
  FROM tenant_options o JOIN tenant t ON t.id = o.tenant_id;
--> statement-breakpoint
ALTER TABLE "tenant_options" DROP COLUMN "standard_weekly_minutes";
--> statement-breakpoint

-- Protokoll: Zeilen ohne eigene id (Verknüpfungstabellen) bekommen einen zusammengesetzten Schlüssel.
CREATE OR REPLACE FUNCTION pulse_audit() RETURNS trigger
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  old_rec jsonb;
  new_rec jsonb;
  rec jsonb;
  tid uuid;
  rid text;
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN old_rec := to_jsonb(OLD); END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') THEN new_rec := to_jsonb(NEW); END IF;
  rec := coalesce(new_rec, old_rec);
  tid := (rec ->> 'tenant_id')::uuid;
  IF NOT EXISTS (SELECT 1 FROM tenant WHERE id = tid) THEN RETURN NULL; END IF;
  rid := coalesce(
    rec ->> 'id',
    nullif(concat_ws(':', rec ->> 'role_id', rec ->> 'permission_code', rec ->> 'employee_id', rec ->> 'qualification_group_id'), ''),
    rec ->> 'module',
    rec ->> 'tenant_id'
  );
  INSERT INTO audit_log (tenant_id, table_name, row_id, action, old_data, new_data, changed_by, reason)
  VALUES (tid, TG_TABLE_NAME, rid, lower(TG_OP), old_rec, new_rec, app_user_id(),
          nullif(current_setting('app.change_reason', true), ''));
  RETURN NULL;
END $$;
--> statement-breakpoint

SELECT pulse_enable_tenant_rls('tenant_profile');
SELECT pulse_enable_tenant_rls('bank_account');
SELECT pulse_enable_tenant_rls('work_time_standard');
SELECT pulse_enable_tenant_rls('employee_category');
SELECT pulse_enable_tenant_rls('qualification_group');
SELECT pulse_enable_tenant_rls('employee');
SELECT pulse_enable_tenant_rls('employee_qualification', true, false);
SELECT pulse_enable_tenant_rls('employee_team_assignment');
SELECT pulse_enable_tenant_rls('team_leader_assignment');
SELECT pulse_enable_tenant_rls('employment_period');
SELECT pulse_enable_tenant_rls('salary_period');
SELECT pulse_enable_tenant_rls('freelancer_rate_period');
SELECT pulse_enable_tenant_rls('hourly_rate');
SELECT pulse_enable_tenant_rls('external_rate');
SELECT pulse_enable_tenant_rls('cost_type');
SELECT pulse_enable_tenant_rls('address');
SELECT pulse_enable_tenant_rls('address_contact');
SELECT pulse_enable_tenant_rls('activity');
SELECT pulse_enable_tenant_rls('marker');
--> statement-breakpoint

-- Zeiträume je Mitarbeiter dürfen sich nicht überschneiden (Grundregel 2) ----------------------------
ALTER TABLE employment_period ADD CONSTRAINT employment_period_no_overlap
  EXCLUDE USING gist (tenant_id WITH =, employee_id WITH =, daterange(valid_from, valid_to, '[]') WITH &&);
ALTER TABLE salary_period ADD CONSTRAINT salary_period_no_overlap
  EXCLUDE USING gist (tenant_id WITH =, employee_id WITH =, daterange(valid_from, valid_to, '[]') WITH &&);
ALTER TABLE freelancer_rate_period ADD CONSTRAINT freelancer_rate_period_no_overlap
  EXCLUDE USING gist (tenant_id WITH =, employee_id WITH =, daterange(valid_from, valid_to, '[]') WITH &&);
ALTER TABLE hourly_rate ADD CONSTRAINT hourly_rate_no_overlap
  EXCLUDE USING gist (tenant_id WITH =, employee_id WITH =, kind WITH =,
    (coalesce(org_unit_id, '00000000-0000-0000-0000-000000000000'::uuid)) WITH =,
    daterange(valid_from, valid_to, '[]') WITH &&);
ALTER TABLE external_rate ADD CONSTRAINT external_rate_no_overlap
  EXCLUDE USING gist (tenant_id WITH =, scope WITH =,
    (coalesce(employee_id, '00000000-0000-0000-0000-000000000000'::uuid)) WITH =,
    (coalesce(qualification_group_id, '00000000-0000-0000-0000-000000000000'::uuid)) WITH =,
    (coalesce(project_id, '00000000-0000-0000-0000-000000000000'::uuid)) WITH =,
    (coalesce(phase_id, '00000000-0000-0000-0000-000000000000'::uuid)) WITH =,
    daterange(valid_from, valid_to, '[]') WITH &&);
CREATE UNIQUE INDEX bank_account_one_default_uq ON bank_account (tenant_id) WHERE is_default;
--> statement-breakpoint

-- 2.4 Zentrale Messgrößen -----------------------------------------------------------------------------
REVOKE INSERT, UPDATE, DELETE ON measure_type_template FROM pulse_app;
INSERT INTO measure_type_template (key, name, unit, sort) VALUES
  ('bgf', 'Brutto-Grundfläche (BGF)', 'm²', 10),
  ('bri', 'Brutto-Rauminhalt (BRI)', 'm³', 20),
  ('nrf', 'Netto-Raumfläche (NRF)', 'm²', 30),
  ('nuf', 'Nutzungsfläche (NUF)', 'm²', 40),
  ('wfl', 'Wohnfläche (WFL)', 'm²', 50);
