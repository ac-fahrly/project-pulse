-- Nachunternehmer (5.4): RLS für Aufträge, Positionen, Eingangsrechnungen und Dokumente (1.5.1).
-- Dokumente mit eigenem Audit-Trigger ohne den Dateiinhalt (Änderungsprotokoll mit Name, Größe, Prüfsumme).
SELECT pulse_enable_tenant_rls('subcontract_order');
SELECT pulse_enable_tenant_rls('subcontract_order_status', true, false);
SELECT pulse_enable_tenant_rls('subcontract_position');
SELECT pulse_enable_tenant_rls('incoming_invoice');
SELECT pulse_enable_tenant_rls('incoming_invoice_line');
SELECT pulse_enable_tenant_rls('document', false, true);
--> statement-breakpoint
CREATE FUNCTION pulse_audit_document() RETURNS trigger
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  old_rec jsonb;
  new_rec jsonb;
  rec jsonb;
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN old_rec := to_jsonb(OLD) - 'content'; END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') THEN new_rec := to_jsonb(NEW) - 'content'; END IF;
  rec := coalesce(new_rec, old_rec);
  IF NOT EXISTS (SELECT 1 FROM tenant WHERE id = (rec ->> 'tenant_id')::uuid) THEN RETURN NULL; END IF;
  INSERT INTO audit_log (tenant_id, table_name, row_id, action, old_data, new_data, changed_by, reason)
  VALUES ((rec ->> 'tenant_id')::uuid, TG_TABLE_NAME, rec ->> 'id', lower(TG_OP), old_rec, new_rec, app_user_id(),
          nullif(current_setting('app.change_reason', true), ''));
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE TRIGGER audit AFTER INSERT OR UPDATE OR DELETE ON document FOR EACH ROW EXECUTE FUNCTION pulse_audit_document();
--> statement-breakpoint
-- GoBD (7.5): zur Zahlung freigegebene Eingangsrechnungen sind gesperrt; nur „bezahlt am“ und die Notiz bleiben änderbar.
CREATE OR REPLACE FUNCTION pulse_incoming_invoice_lock() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status = 'approved' THEN
      RAISE EXCEPTION 'Freigegebene Eingangsrechnungen sind gesperrt (GoBD, 7.5).' USING CONSTRAINT = 'incoming_invoice_locked';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.status = 'approved' AND (
       NEW.status <> OLD.status OR NEW.order_id <> OLD.order_id OR NEW.address_id <> OLD.address_id
    OR NEW.document_no <> OLD.document_no OR NEW.kind <> OLD.kind OR NEW.invoice_date <> OLD.invoice_date
    OR NEW.received_on <> OLD.received_on OR NEW.due_date IS DISTINCT FROM OLD.due_date
    OR NEW.net_cents <> OLD.net_cents OR NEW.vat_rate_pct <> OLD.vat_rate_pct OR NEW.vat_cents <> OLD.vat_cents
    OR NEW.gross_cents <> OLD.gross_cents OR NEW.checked_by IS DISTINCT FROM OLD.checked_by
    OR NEW.approved_by IS DISTINCT FROM OLD.approved_by OR NEW.approved_at IS DISTINCT FROM OLD.approved_at) THEN
    RAISE EXCEPTION 'Freigegebene Eingangsrechnungen sind gesperrt (GoBD, 7.5).' USING CONSTRAINT = 'incoming_invoice_locked';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER incoming_invoice_lock BEFORE UPDATE OR DELETE ON incoming_invoice FOR EACH ROW EXECUTE FUNCTION pulse_incoming_invoice_lock();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION pulse_incoming_invoice_line_lock() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  inv_id uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.invoice_id ELSE NEW.invoice_id END;
BEGIN
  IF EXISTS (SELECT 1 FROM incoming_invoice WHERE id = inv_id AND status = 'approved') THEN
    RAISE EXCEPTION 'Freigegebene Eingangsrechnungen sind gesperrt (GoBD, 7.5).' USING CONSTRAINT = 'incoming_invoice_locked';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
--> statement-breakpoint
CREATE TRIGGER incoming_invoice_line_lock BEFORE INSERT OR UPDATE OR DELETE ON incoming_invoice_line FOR EACH ROW EXECUTE FUNCTION pulse_incoming_invoice_line_lock();
--> statement-breakpoint
-- Originale freigegebener Eingangsrechnungen: weder ändern noch löschen
CREATE OR REPLACE FUNCTION pulse_document_lock() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.locked_at IS NOT NULL THEN
    RAISE EXCEPTION 'Das Dokument ist archiviert und gesperrt (GoBD, 7.5).' USING CONSTRAINT = 'document_locked';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
--> statement-breakpoint
CREATE TRIGGER document_lock BEFORE UPDATE OR DELETE ON document FOR EACH ROW EXECUTE FUNCTION pulse_document_lock();
