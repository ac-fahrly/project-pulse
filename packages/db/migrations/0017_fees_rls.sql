-- Honorarmodul (4.2): RLS für Ansätze, Positionen und Kostenermittlung (1.5.1); GoBD-Sperre auch für den Einbehalt.
SELECT pulse_enable_tenant_rls('fee_calculation');
SELECT pulse_enable_tenant_rls('fee_position');
SELECT pulse_enable_tenant_rls('cost_estimate');
SELECT pulse_enable_tenant_rls('cost_estimate_line', true, false);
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
    OR NOT (NEW.status = OLD.status OR (OLD.status = 'released' AND NEW.status = 'cancelled'))) THEN
    RAISE EXCEPTION 'Freigegebene Rechnungen sind gesperrt (GoBD, 7.5).' USING CONSTRAINT = 'invoice_locked';
  END IF;
  RETURN NEW;
END $$;
