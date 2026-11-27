-- 2.3 Adressdatenbank (Spec-Update 25.11.2026, Stufe 4a): RLS für Projektrollen und gespeicherte Filter (1.5.1).
SELECT pulse_enable_tenant_rls('project_address_role');
--> statement-breakpoint
SELECT pulse_enable_tenant_rls('saved_filter');
--> statement-breakpoint
SELECT pulse_enable_tenant_rls('address_duplicate_ignore');
--> statement-breakpoint
-- Dublettenbereinigung: Beim Zusammenführen zweier Adressen darf der Verweis gesperrter Belege auf die Adresse umgehängt
-- werden (nur mit transaktionslokalem pulse.address_merge = on, gesetzt von der Zusammenführung). Der Beleginhalt bleibt
-- unverändert: Empfänger und Beträge stehen im Snapshot des Belegs; das Änderungsprotokoll hält den Wechsel fest.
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
    OR (NEW.client_address_id IS DISTINCT FROM OLD.client_address_id AND current_setting('pulse.address_merge', true) IS DISTINCT FROM 'on')
    OR NEW.kind <> OLD.kind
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
--> statement-breakpoint
CREATE OR REPLACE FUNCTION pulse_incoming_invoice_lock() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status = 'approved' THEN
      RAISE EXCEPTION 'Freigegebene Eingangsrechnungen sind gesperrt (GoBD, 7.5).' USING CONSTRAINT = 'incoming_invoice_locked';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.status = 'approved' AND (
       NEW.status <> OLD.status OR NEW.order_id <> OLD.order_id OR (NEW.address_id <> OLD.address_id AND current_setting('pulse.address_merge', true) IS DISTINCT FROM 'on')
    OR NEW.document_no <> OLD.document_no OR NEW.kind <> OLD.kind OR NEW.invoice_date <> OLD.invoice_date
    OR NEW.received_on <> OLD.received_on OR NEW.due_date IS DISTINCT FROM OLD.due_date
    OR NEW.net_cents <> OLD.net_cents OR NEW.vat_rate_pct <> OLD.vat_rate_pct OR NEW.vat_cents <> OLD.vat_cents
    OR NEW.gross_cents <> OLD.gross_cents OR NEW.checked_by IS DISTINCT FROM OLD.checked_by
    OR NEW.approved_by IS DISTINCT FROM OLD.approved_by OR NEW.approved_at IS DISTINCT FROM OLD.approved_at) THEN
    RAISE EXCEPTION 'Freigegebene Eingangsrechnungen sind gesperrt (GoBD, 7.5).' USING CONSTRAINT = 'incoming_invoice_locked';
  END IF;
  RETURN NEW;
END $$;
