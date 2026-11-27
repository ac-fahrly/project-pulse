-- Phase 7: RLS für Abrechnung und Zahlung (1.5.1), GoBD-Sperre (7.5), Mahnstufen-Vorschlag (7.4), Basiszinssatz (2.4).
SELECT pulse_enable_tenant_rls('invoice_number_sequence', false, false);
SELECT pulse_enable_tenant_rls('invoice');
SELECT pulse_enable_tenant_rls('invoice_line', true, false);
SELECT pulse_enable_tenant_rls('payment');
SELECT pulse_enable_tenant_rls('payment_allocation', true, false);
SELECT pulse_enable_tenant_rls('bank_balance');
SELECT pulse_enable_tenant_rls('dunning_level', true, false);
SELECT pulse_enable_tenant_rls('dunning');
SELECT pulse_enable_tenant_rls('dunning_block');
--> statement-breakpoint
-- 7.5 GoBD: freigegebene Rechnungen und ihre Zeilen sind unveränderlich; einzig erlaubt ist freigegeben → storniert.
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
    OR NOT (NEW.status = OLD.status OR (OLD.status = 'released' AND NEW.status = 'cancelled'))) THEN
    RAISE EXCEPTION 'Freigegebene Rechnungen sind gesperrt (GoBD, 7.5).' USING CONSTRAINT = 'invoice_locked';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER invoice_lock BEFORE UPDATE OR DELETE ON invoice FOR EACH ROW EXECUTE FUNCTION pulse_invoice_lock();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION pulse_invoice_line_lock() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  inv uuid := COALESCE(NEW.invoice_id, OLD.invoice_id);
BEGIN
  IF EXISTS (SELECT 1 FROM invoice WHERE id = inv AND locked_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Freigegebene Rechnungen sind gesperrt (GoBD, 7.5).' USING CONSTRAINT = 'invoice_locked';
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$;
--> statement-breakpoint
CREATE TRIGGER invoice_line_lock BEFORE INSERT OR UPDATE OR DELETE ON invoice_line FOR EACH ROW EXECUTE FUNCTION pulse_invoice_line_lock();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION pulse_dunning_lock() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Mahnungen sind gesperrt (GoBD, 7.4/7.5).' USING CONSTRAINT = 'dunning_locked';
END $$;
--> statement-breakpoint
CREATE TRIGGER dunning_lock BEFORE UPDATE OR DELETE ON dunning FOR EACH ROW EXECUTE FUNCTION pulse_dunning_lock();
--> statement-breakpoint
-- 7.4 Vorschlag der Mahnstufen (7, 14, 14, 10 Tage) für bestehende Mandanten
INSERT INTO dunning_level (tenant_id, level, days_after_previous, fee_cents)
SELECT t.id, v.level, v.days, v.fee FROM tenant t CROSS JOIN (VALUES (1, 7, 0), (2, 14, 500), (3, 14, 1000), (4, 10, 1500)) AS v(level, days, fee)
ON CONFLICT DO NOTHING;
--> statement-breakpoint
-- Basiszinssatz nach § 247 BGB (Deutsche Bundesbank); weitere Halbjahre in der zentralen Vorlage nachtragen
INSERT INTO base_interest_rate (valid_from, rate_pct) VALUES
  ('2023-01-01', 1.62), ('2023-07-01', 3.12), ('2024-01-01', 3.62), ('2024-07-01', 3.37), ('2025-01-01', 2.27), ('2025-07-01', 1.27)
ON CONFLICT DO NOTHING;
