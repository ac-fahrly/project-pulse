-- Spec-Update 25.11.2026, Stufe 1: Nummernmuster aus dem bisherigen Präfix, Einbehalt „kumuliert“ für bestehende Ansätze,
-- Fremdschlüssel für Nachtrag-Phasen und -Auftragseingang (im Drizzle-Schema wegen des Zyklus fees ↔ projects nicht
-- deklariert), GoBD-Sperre auch für Empfänger-Snapshot, Rechnungsfolge und Einbehaltsart. Die Umstellung bestehender
-- Nachträge auf Nachtrag-Ansätze läuft danach in TypeScript (migrate.ts → convertLegacyAddenda).
UPDATE tenant_options SET invoice_number_pattern = invoice_prefix || '{JJJJ}-{NNNN}';
--> statement-breakpoint
UPDATE fee_calculation SET retention_mode = 'cumulative' WHERE retention_pct > 0;
--> statement-breakpoint
UPDATE invoice SET retention_mode = 'cumulative' WHERE retention_pct > 0 AND status IN ('draft', 'in_approval');
--> statement-breakpoint
ALTER TABLE phase ADD CONSTRAINT phase_addendum_fk FOREIGN KEY (tenant_id, addendum_id) REFERENCES fee_calculation (tenant_id, id);
--> statement-breakpoint
ALTER TABLE order_intake ADD CONSTRAINT order_intake_addendum_fk FOREIGN KEY (tenant_id, addendum_id) REFERENCES fee_calculation (tenant_id, id);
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
    OR NOT (NEW.status = OLD.status OR (OLD.status = 'released' AND NEW.status = 'cancelled'))) THEN
    RAISE EXCEPTION 'Freigegebene Rechnungen sind gesperrt (GoBD, 7.5).' USING CONSTRAINT = 'invoice_locked';
  END IF;
  RETURN NEW;
END $$;
