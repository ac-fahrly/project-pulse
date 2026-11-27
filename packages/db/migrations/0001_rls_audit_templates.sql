-- 1.5.1 Mandantentrennung per Row-Level-Security, 0.5 Änderungsverfolgung, 2.2 Kostenrahmen-Vorlage (PeP-7).
-- Läuft als pulse_owner. Die API verbindet sich als pulse_app (NOBYPASSRLS, nicht Eigentümerin).

-- Rechte der Laufzeitrolle ------------------------------------------------------------------------
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO pulse_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO pulse_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO pulse_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO pulse_app;
--> statement-breakpoint
-- Zentrale Vorlagen und Kataloge pflegt nur die Plattform (2.4).
REVOKE INSERT, UPDATE, DELETE ON permission, cost_type_template FROM pulse_app;
-- Änderungsprotokoll: nur lesen; geschrieben wird ausschließlich per Trigger.
REVOKE INSERT, UPDATE, DELETE ON audit_log FROM pulse_app;
-- Mandanten werden in Phase 1 nicht über die API angelegt oder gelöscht.
REVOKE INSERT, DELETE ON tenant FROM pulse_app;
--> statement-breakpoint

-- Kontext je Anfrage (transaktionslokal per set_config(..., true)) ----------------------------------
CREATE FUNCTION app_tenant_id() RETURNS uuid
  LANGUAGE sql STABLE
  AS $$ SELECT nullif(current_setting('app.tenant_id', true), '')::uuid $$;
--> statement-breakpoint
CREATE FUNCTION app_user_id() RETURNS uuid
  LANGUAGE sql STABLE
  AS $$ SELECT nullif(current_setting('app.user_id', true), '')::uuid $$;
--> statement-breakpoint

-- Standardspalten created_by/updated_by/updated_at (0.4) -------------------------------------------
CREATE FUNCTION pulse_touch() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.created_by := coalesce(NEW.created_by, app_user_id());
    NEW.updated_by := coalesce(NEW.updated_by, app_user_id());
  ELSE
    NEW.created_at := OLD.created_at;
    NEW.created_by := OLD.created_by;
    NEW.updated_at := now();
    NEW.updated_by := app_user_id();
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint

-- Änderungsverfolgung (0.5). SECURITY DEFINER: schreibt auch, obwohl pulse_app kein INSERT-Recht hat.
-- Der Mandant kommt aus der geänderten Zeile, die ihrerseits die RLS-Prüfung bestanden hat.
CREATE FUNCTION pulse_audit() RETURNS trigger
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
  -- Beim Löschen eines ganzen Mandanten (Kaskade) wird nicht mehr protokolliert.
  IF NOT EXISTS (SELECT 1 FROM tenant WHERE id = tid) THEN RETURN NULL; END IF;
  rid := coalesce(
    rec ->> 'id',
    concat_ws(':', rec ->> 'role_id', rec ->> 'permission_code'),
    rec ->> 'module',
    rec ->> 'tenant_id'
  );
  INSERT INTO audit_log (tenant_id, table_name, row_id, action, old_data, new_data, changed_by, reason)
  VALUES (tid, TG_TABLE_NAME, rid, lower(TG_OP), old_rec, new_rec, app_user_id(),
          nullif(current_setting('app.change_reason', true), ''));
  RETURN NULL;
END $$;
--> statement-breakpoint

-- Helfer: jede mandantenbezogene Tabelle bekommt RLS (ENABLE + FORCE) und die Standard-Policy.
-- Neue Tabellen in späteren Migrationen rufen diese Funktion auf; ein Test prüft die Vollständigkeit.
CREATE FUNCTION pulse_enable_tenant_rls(tbl regclass, with_audit boolean DEFAULT true, with_touch boolean DEFAULT true)
  RETURNS void
  LANGUAGE plpgsql
  AS $$
BEGIN
  EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', tbl);
  EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', tbl);
  EXECUTE format(
    'CREATE POLICY tenant_isolation ON %s USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id())',
    tbl);
  IF with_audit THEN
    EXECUTE format('CREATE TRIGGER audit AFTER INSERT OR UPDATE OR DELETE ON %s FOR EACH ROW EXECUTE FUNCTION pulse_audit()', tbl);
  END IF;
  IF with_touch THEN
    EXECUTE format('CREATE TRIGGER touch BEFORE INSERT OR UPDATE ON %s FOR EACH ROW EXECUTE FUNCTION pulse_touch()', tbl);
  END IF;
END $$;
--> statement-breakpoint

SELECT pulse_enable_tenant_rls('org_unit');
SELECT pulse_enable_tenant_rls('team');
SELECT pulse_enable_tenant_rls('role');
SELECT pulse_enable_tenant_rls('role_permission', true, false);
SELECT pulse_enable_tenant_rls('role_assignment');
SELECT pulse_enable_tenant_rls('tenant_options');
SELECT pulse_enable_tenant_rls('fiscal_year');
SELECT pulse_enable_tenant_rls('module_activation');
SELECT pulse_enable_tenant_rls('audit_log', false, false);
--> statement-breakpoint

-- Globale Tabellen mit eigenen Policies ------------------------------------------------------------
-- Mandant: sichtbar ist der aktive Mandant und jeder Mandant, in dem der Nutzer Mitglied ist (Firmenwechsler 1.5.2).
ALTER TABLE tenant ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_visible ON tenant FOR SELECT
  USING (id = app_tenant_id()
         OR id IN (SELECT m.tenant_id FROM tenant_membership m WHERE m.user_id = app_user_id() AND m.active));
CREATE POLICY tenant_update_active ON tenant FOR UPDATE
  USING (id = app_tenant_id()) WITH CHECK (id = app_tenant_id());
--> statement-breakpoint
-- Mitgliedschaften: eigene (vor der Mandantenwahl) oder die des aktiven Mandanten; schreiben nur im aktiven Mandanten.
ALTER TABLE tenant_membership ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_membership FORCE ROW LEVEL SECURITY;
CREATE POLICY membership_visible ON tenant_membership FOR SELECT
  USING (user_id = app_user_id() OR tenant_id = app_tenant_id());
CREATE POLICY membership_write ON tenant_membership FOR ALL
  USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());
CREATE TRIGGER audit AFTER INSERT OR UPDATE OR DELETE ON tenant_membership FOR EACH ROW EXECUTE FUNCTION pulse_audit();
--> statement-breakpoint
-- Gespeicherte Ansicht: nur der eigene Nutzer (11.1).
ALTER TABLE user_preference ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_preference FORCE ROW LEVEL SECURITY;
CREATE POLICY own_preference ON user_preference
  USING (user_id = app_user_id()) WITH CHECK (user_id = app_user_id());
--> statement-breakpoint

-- 2.2 Kostenrahmen nach PeP-7 (verbindlich für alle Mandanten) -------------------------------------
INSERT INTO cost_type_template (number, name, parent_number, kpi_type, is_imputed, is_pass_through, excluded_from_rate, note) VALUES
  (1000, 'Personalkosten', NULL, 'personnel', false, false, false, 'Gehalt, gesetzliche und freiwillige Soziallasten'),
  (2000, 'Sachkosten', NULL, 'material', false, false, false, 'Oberbegriff der folgenden Gruppen'),
  (2100, 'Raumnutzung', 2000, 'material', false, false, false, 'u. a. kalkulatorische Miete'),
  (2200, 'Bürobetrieb', 2000, 'material', false, false, false, NULL),
  (2300, 'Fahrzeug', 2000, 'material', false, false, false, NULL),
  (2400, 'Reisekosten', 2000, 'material', false, false, false, NULL),
  (2500, 'Bürosicherung', 2000, 'material', false, false, false, NULL),
  (2600, 'Repräsentation, Akquisition', 2000, 'material', false, false, false, NULL),
  (2700, 'Projektkosten', 2000, 'material', false, false, false, NULL),
  (2800, 'Kalkulatorische Kapitalverzinsung', 2000, 'material', true, false, false, NULL),
  (2900, 'Sonstige Kosten', 2000, 'material', false, false, false, NULL),
  (2998, 'Fremdleister', NULL, 'subcontractor', false, false, true, 'nicht im Stundensatz'),
  (2999, 'Durchlaufende Posten', NULL, 'pass_through', false, true, true, 'nicht im Stundensatz'),
  (3000, 'Leistungen', NULL, 'revenue', false, false, true, NULL),
  (3100, 'Honorare für Projekte', 3000, 'revenue', false, false, true, NULL),
  (3300, 'Sonstige Honorare', 3000, 'revenue', false, false, true, NULL);
