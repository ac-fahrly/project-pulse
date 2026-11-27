-- 4.2.3 Angebotsbelege (Spec-Update 25.11.2026, Stufe 3a): RLS je Mandant (1.5.1) und GoBD-Sperre (7.5).
SELECT pulse_enable_tenant_rls('offer');
--> statement-breakpoint
-- Versendete Angebote sind gesperrt: Nummer, Datum, Beträge, Empfänger, Absender, Inhalt und Kopf bleiben unverändert;
-- fortschreiben lassen sich nur Status, Ergebnis, Entscheidungsdatum/-notiz und „abgeschlossen“. Nicht löschbar.
CREATE OR REPLACE FUNCTION pulse_offer_lock() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.locked_at IS NOT NULL THEN
      RAISE EXCEPTION 'Versendete Angebote sind gesperrt (GoBD, 7.5).' USING CONSTRAINT = 'offer_locked';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.locked_at IS NOT NULL AND (
       NEW.number IS DISTINCT FROM OLD.number OR NEW.offer_date <> OLD.offer_date OR NEW.valid_until <> OLD.valid_until
    OR NEW.title <> OLD.title OR NEW.reference IS DISTINCT FROM OLD.reference OR NEW.intro IS DISTINCT FROM OLD.intro
    OR NEW.closing IS DISTINCT FROM OLD.closing OR NEW.attachments IS DISTINCT FROM OLD.attachments
    OR NEW.extra_fields IS DISTINCT FROM OLD.extra_fields OR NEW.contact_employee_id IS DISTINCT FROM OLD.contact_employee_id
    OR NEW.content IS DISTINCT FROM OLD.content OR NEW.recipient IS DISTINCT FROM OLD.recipient OR NEW.issuer IS DISTINCT FROM OLD.issuer
    OR NEW.net_cents <> OLD.net_cents OR NEW.vat_cents <> OLD.vat_cents OR NEW.gross_cents <> OLD.gross_cents
    OR NEW.print_costs <> OLD.print_costs OR NEW.print_calc_path <> OLD.print_calc_path OR NEW.print_zone <> OLD.print_zone
    OR NEW.project_id <> OLD.project_id OR NEW.calculation_id <> OLD.calculation_id OR NEW.version <> OLD.version
    OR NEW.locked_at IS DISTINCT FROM OLD.locked_at OR NEW.sent_at IS DISTINCT FROM OLD.sent_at
    OR NEW.status = 'draft') THEN
    RAISE EXCEPTION 'Versendete Angebote sind gesperrt (GoBD, 7.5).' USING CONSTRAINT = 'offer_locked';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER offer_lock BEFORE UPDATE OR DELETE ON offer FOR EACH ROW EXECUTE FUNCTION pulse_offer_lock();
