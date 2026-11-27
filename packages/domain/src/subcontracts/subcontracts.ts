/**
 * Phase 8 / Punkt 4: Nachunternehmer (5.4). Reine Logik für Auftragsstatus, Abrechnungsstand je Position, Budgetwert je
 * Phase (5.2) und die Freigabestufen der Eingangsrechnungen (5.4.3).
 */

/** 5.4.2 Angebots- und Vertragsstatus eines Nachunternehmer-Auftrags */
export const SUBCONTRACT_STATUSES = ['offer', 'ordered', 'completed', 'cancelled'] as const;
export type SubcontractStatus = (typeof SUBCONTRACT_STATUSES)[number];
export const SUBCONTRACT_STATUS_LABELS: Record<SubcontractStatus, string> = {
  offer: 'Angebot liegt vor',
  ordered: 'beauftragt',
  completed: 'abgeschlossen',
  cancelled: 'storniert',
};

/** zulässige Statuswechsel; ein Auftrag wird nie gelöscht, sobald Rechnungen daran hängen */
export function canChangeSubcontractStatus(from: SubcontractStatus, to: SubcontractStatus): boolean {
  if (from === to) return false;
  switch (from) {
    case 'offer':
      return to === 'ordered' || to === 'cancelled';
    case 'ordered':
      return to === 'completed' || to === 'cancelled';
    case 'completed':
      return to === 'ordered';
    case 'cancelled':
      return to === 'offer';
  }
}

/** 5.4.3 Eingangsrechnung: eingegangen → geprüft → zur Zahlung freigegeben */
export const INCOMING_STATUSES = ['received', 'checked', 'approved'] as const;
export type IncomingStatus = (typeof INCOMING_STATUSES)[number];
export const INCOMING_STATUS_LABELS: Record<IncomingStatus, string> = {
  received: 'eingegangen',
  checked: 'geprüft',
  approved: 'zur Zahlung freigegeben',
};
export const INCOMING_KIND_LABELS = { progress: 'Abschlagsrechnung', final: 'Schlussrechnung' } as const;
export type IncomingKind = keyof typeof INCOMING_KIND_LABELS;

/**
 * Nächster Freigabeschritt (Entscheidung Punkt 4): Der Projektleiter prüft sachlich und gibt frei; ab der Betragsgrenze
 * (netto, Mandantenoption, Start 50.000 €) gibt zusätzlich die Geschäftsführung frei. Nie der Erfasser, und über der
 * Grenze nicht dieselbe Person wie die sachliche Prüfung.
 */
export type IncomingStep = { action: 'check'; nextStatus: 'checked' | 'approved'; permission: 'invoice_in.approve' } | { action: 'approve_large'; nextStatus: 'approved'; permission: 'invoice_in.approve_large' } | null;

export function nextIncomingStep(status: IncomingStatus, netCents: number, limitCents: number): IncomingStep {
  const large = netCents > limitCents;
  if (status === 'received') return { action: 'check', nextStatus: large ? 'checked' : 'approved', permission: 'invoice_in.approve' };
  if (status === 'checked') return { action: 'approve_large', nextStatus: 'approved', permission: 'invoice_in.approve_large' };
  return null;
}

/** Wer darf den nächsten Schritt nicht ausführen? (Vier-Augen-Prinzip) */
export function incomingStepBlocked(step: IncomingStep, userId: string, enteredBy: string | null, checkedBy: string | null): string | null {
  if (!step) return 'Die Rechnung ist bereits zur Zahlung freigegeben.';
  if (enteredBy === userId) return 'Wer die Rechnung erfasst hat, gibt sie nicht selbst frei.';
  if (step.action === 'approve_large' && checkedBy === userId) return 'Über der Betragsgrenze gibt eine zweite Person (Geschäftsführung) frei.';
  return null;
}

export interface SettlementPositionInput {
  positionId: string;
  phaseId: string;
  amountCents: number;
}
export interface SettlementLineInput {
  positionId: string;
  netCents: number;
  status: IncomingStatus;
}
export interface PositionSettlement {
  positionId: string;
  orderedCents: number;
  /** zur Zahlung freigegeben */
  approvedCents: number;
  /** eingegangen oder geprüft, noch nicht freigegeben */
  pendingCents: number;
  /** Restbetrag = Auftrag − freigegeben − in Prüfung (negativ: überzogen) */
  restCents: number;
  overrun: boolean;
}

/** 5.4.3 Abrechnungsstand und Restbetrag je Auftragsposition */
export function positionSettlement(positions: readonly SettlementPositionInput[], lines: readonly SettlementLineInput[]): PositionSettlement[] {
  return positions.map((p) => {
    const own = lines.filter((l) => l.positionId === p.positionId);
    const approvedCents = own.filter((l) => l.status === 'approved').reduce((s, l) => s + l.netCents, 0);
    const pendingCents = own.filter((l) => l.status !== 'approved').reduce((s, l) => s + l.netCents, 0);
    const restCents = p.amountCents - approvedCents - pendingCents;
    return { positionId: p.positionId, orderedCents: p.amountCents, approvedCents, pendingCents, restCents, overrun: restCents < 0 };
  });
}

/**
 * 5.2/5.4.2 Nachunternehmer-Wert je Phase für die Budgetierung = Summe der Positionen nicht stornierter Aufträge
 * (auch „Angebot liegt vor“, damit die Planstunden vor der Vergabe stimmen). Phasen ohne Positionen fehlen in der Map
 * und bleiben von Hand pflegbar.
 */
export function subcontractCentsByPhase(positions: readonly { phaseId: string; amountCents: number; orderStatus: SubcontractStatus }[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const p of positions) {
    if (p.orderStatus === 'cancelled') continue;
    out.set(p.phaseId, (out.get(p.phaseId) ?? 0) + p.amountCents);
  }
  return out;
}

/** Phasen mit Positionen (auch stornierter Aufträge): dort ist der NU-Wert gesperrt. */
export function phasesWithPositions(positions: readonly { phaseId: string }[]): Set<string> {
  return new Set(positions.map((p) => p.phaseId));
}

/**
 * 9.3 Abschlussprüfung „Nachunternehmer abgerechnet“: kein Auftrag mehr „beauftragt“ und keine Eingangsrechnung in
 * Prüfung. Ohne Aufträge erfüllt. Ein offenes Angebot zählt nicht als Auftrag.
 */
export function subcontractorsSettled(orders: readonly { status: SubcontractStatus }[], invoices: readonly { status: IncomingStatus }[]): boolean {
  return !orders.some((o) => o.status === 'ordered') && !invoices.some((i) => i.status !== 'approved');
}

/** Dokumente (Entscheidung Punkt 4): PDF und Bilder bis 10 MB je Datei */
export const DOCUMENT_MAX_BYTES = 10 * 1024 * 1024;
export const DOCUMENT_MIME_TYPES = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp'] as const;
