-- Spec-Update 25.11.2026, Stufe 3b: Umsatzsteuersätze (zentrale Vorlage, vorerst Deutschland), USt-Art der Projekte,
-- RLS für durchlaufende Posten und Zahlungsausfälle, GoBD-Sperre um die neuen Rechnungsfelder erweitert.
INSERT INTO vat_rate (country, kind, valid_from, rate_pct) VALUES
  ('DE', 'standard', '2007-01-01', 19), ('DE', 'standard', '2020-07-01', 16), ('DE', 'standard', '2021-01-01', 19),
  ('DE', 'reduced', '1983-07-01', 7), ('DE', 'reduced', '2020-07-01', 5), ('DE', 'reduced', '2021-01-01', 7)
ON CONFLICT DO NOTHING;
--> statement-breakpoint
UPDATE project SET vat_mode = CASE WHEN vat_rate_pct = 19 THEN 'standard' WHEN vat_rate_pct = 7 THEN 'reduced' WHEN vat_rate_pct = 0 THEN 'zero' ELSE 'manual' END;
--> statement-breakpoint
-- bestehende Rechnungen behalten ihren Satz (gilt als von Hand gesetzt)
UPDATE invoice SET vat_manual = true;
--> statement-breakpoint
SELECT pulse_enable_tenant_rls('pass_through_item');
--> statement-breakpoint
SELECT pulse_enable_tenant_rls('invoice_write_off');
--> statement-breakpoint
CREATE OR REPLACE FUNCTION pulse_invoice_lock() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.locked_at IS NOT NULL THEN
      RAISE EXCEPTION 'Freigegebene Rechnungen sind gesperrt (GoBD, 7.5).' USING CONSTRAINT = 'invoice_locked';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.locked_at IS NOT NULL AND (
       NEW.number IS DISTINCT FROM OLD.number OR NEW.net_cents <> OLD.net_cents OR NEW.vat_cents <> OLD.vat_cents
    OR NEW.gross_cents <> OLD.gross_cents OR NEW.vat_rate_pct <> OLD.vat_rate_pct OR NEW.invoice_date <> OLD.invoice_date
    OR NEW.due_date IS DISTINCT FROM OLD.due_date OR NEW.project_id <> OLD.project_id
    OR NEW.client_address_id IS DISTINCT FROM OLD.client_address_id OR NEW.kind <> OLD.kind
    OR NEW.locked_at IS DISTINCT FROM OLD.locked_at OR NEW.intro IS DISTINCT FROM OLD.intro
    OR NEW.retention_pct <> OLD.retention_pct OR NEW.retention_cents <> OLD.retention_cents
    OR NEW.retention_mode <> OLD.retention_mode OR NEW.retention_flat_cents <> OLD.retention_flat_cents
    OR NEW.addendum_id IS DISTINCT FROM OLD.addendum_id
    OR (OLD.recipient IS NOT NULL AND NEW.recipient IS DISTINCT FROM OLD.recipient)
    OR NEW.service_from IS DISTINCT FROM OLD.service_from OR NEW.service_until IS DISTINCT FROM OLD.service_until
    OR NEW.vat_adjustment_cents <> OLD.vat_adjustment_cents OR NEW.gross_adjustment_cents <> OLD.gross_adjustment_cents
    OR NEW.pass_through_cents <> OLD.pass_through_cents OR NEW.is_manual <> OLD.is_manual
    OR NEW.external_number IS DISTINCT FROM OLD.external_number OR NEW.dunning_days IS DISTINCT FROM OLD.dunning_days
    OR NOT (NEW.status = OLD.status OR (OLD.status = 'released' AND NEW.status = 'cancelled'))) THEN
    RAISE EXCEPTION 'Freigegebene Rechnungen sind gesperrt (GoBD, 7.5).' USING CONSTRAINT = 'invoice_locked';
  END IF;
  RETURN NEW;
END $$;
