-- Ersteinrichtung (Betrieb ohne Demodaten, 26.11.2026): pulse_app darf keine Mandanten anlegen (1.5.1).
-- Einzige Ausnahme: die erste Firma einer leeren Installation. Die Funktion läuft mit den Rechten der Eigentümerin
-- und verweigert, sobald es einen Mandanten oder ein Nutzerkonto gibt. Alles Weitere (Organisation, Rollen, erster
-- Zugang) legt die API danach als pulse_app mit gesetztem Mandanten an.
CREATE OR REPLACE FUNCTION pulse_create_first_tenant(p_name text, p_country text, p_region text, p_first_year integer)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  new_id uuid;
BEGIN
  -- Nur ein Aufruf zur Zeit (zwei gleichzeitige Einrichtungen)
  PERFORM pg_advisory_xact_lock(hashtext('pulse_create_first_tenant'));
  IF EXISTS (SELECT 1 FROM tenant) OR EXISTS (SELECT 1 FROM user_account) THEN
    RAISE EXCEPTION 'setup_done' USING ERRCODE = 'P0001', DETAIL = 'Die Installation ist bereits eingerichtet.';
  END IF;
  INSERT INTO tenant (name, country, region, first_fiscal_year, is_demo)
  VALUES (p_name, p_country, p_region, p_first_year, false)
  RETURNING id INTO new_id;
  RETURN new_id;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION pulse_create_first_tenant(text, text, text, integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION pulse_create_first_tenant(text, text, text, integer) TO pulse_app;
--> statement-breakpoint
-- Ist die Installation noch leer? (pulse_app sieht Mandanten nur mit gesetztem Kontext)
CREATE OR REPLACE FUNCTION pulse_setup_required()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT NOT EXISTS (SELECT 1 FROM tenant) AND NOT EXISTS (SELECT 1 FROM user_account);
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION pulse_setup_required() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION pulse_setup_required() TO pulse_app;
