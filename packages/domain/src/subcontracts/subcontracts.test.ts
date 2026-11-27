import { describe, expect, it } from 'vitest';
import {
  canChangeSubcontractStatus,
  incomingStepBlocked,
  nextIncomingStep,
  phasesWithPositions,
  positionSettlement,
  subcontractCentsByPhase,
  subcontractorsSettled,
} from './subcontracts';

describe('5.4.2 Nachunternehmer-Auftrag: Status', () => {
  it('Angebot → beauftragt → abgeschlossen; Storno und Wiederaufnahme', () => {
    expect(canChangeSubcontractStatus('offer', 'ordered')).toBe(true);
    expect(canChangeSubcontractStatus('offer', 'completed')).toBe(false);
    expect(canChangeSubcontractStatus('ordered', 'completed')).toBe(true);
    expect(canChangeSubcontractStatus('completed', 'ordered')).toBe(true);
    expect(canChangeSubcontractStatus('cancelled', 'offer')).toBe(true);
    expect(canChangeSubcontractStatus('ordered', 'ordered')).toBe(false);
  });
});

describe('5.4.3 Eingangsrechnungen: Freigabestufen', () => {
  const limit = 5_000_000;

  it('bis zur Grenze gibt der Projektleiter in einem Schritt frei', () => {
    expect(nextIncomingStep('received', 5_000_000, limit)).toEqual({ action: 'check', nextStatus: 'approved', permission: 'invoice_in.approve' });
  });

  it('über der Grenze: Projektleiter prüft, Geschäftsführung gibt frei', () => {
    expect(nextIncomingStep('received', 5_000_001, limit)).toMatchObject({ nextStatus: 'checked' });
    expect(nextIncomingStep('checked', 5_000_001, limit)).toMatchObject({ action: 'approve_large', permission: 'invoice_in.approve_large' });
    expect(nextIncomingStep('approved', 1, limit)).toBeNull();
  });

  it('Vier-Augen-Prinzip: nicht der Erfasser, über der Grenze nicht der Prüfer', () => {
    const check = nextIncomingStep('received', 100, limit);
    expect(incomingStepBlocked(check, 'u1', 'u1', null)).toMatch(/erfasst/);
    expect(incomingStepBlocked(check, 'u2', 'u1', null)).toBeNull();
    const large = nextIncomingStep('checked', 9_000_000, limit);
    expect(incomingStepBlocked(large, 'u2', 'u1', 'u2')).toMatch(/zweite Person/);
    expect(incomingStepBlocked(large, 'u3', 'u1', 'u2')).toBeNull();
  });
});

describe('5.4.3 Abrechnungsstand und Restbetrag je Position', () => {
  it('freigegeben, in Prüfung, Rest; Überschreitung erkannt', () => {
    const s = positionSettlement(
      [
        { positionId: 'a', phaseId: 'p1', amountCents: 1_000_000 },
        { positionId: 'b', phaseId: 'p2', amountCents: 200_000 },
      ],
      [
        { positionId: 'a', netCents: 400_000, status: 'approved' },
        { positionId: 'a', netCents: 100_000, status: 'received' },
        { positionId: 'b', netCents: 250_000, status: 'checked' },
      ],
    );
    expect(s[0]).toMatchObject({ approvedCents: 400_000, pendingCents: 100_000, restCents: 500_000, overrun: false });
    expect(s[1]).toMatchObject({ pendingCents: 250_000, restCents: -50_000, overrun: true });
  });
});

describe('5.2 Budgetierung: Nachunternehmer-Positionen fließen automatisch ein', () => {
  it('Summe je Phase ohne stornierte Aufträge; Sperre auch bei stornierten Positionen', () => {
    const positions = [
      { phaseId: 'p1', amountCents: 1_200_000, orderStatus: 'ordered' as const },
      { phaseId: 'p1', amountCents: 300_000, orderStatus: 'offer' as const },
      { phaseId: 'p2', amountCents: 500_000, orderStatus: 'cancelled' as const },
    ];
    const m = subcontractCentsByPhase(positions);
    expect(m.get('p1')).toBe(1_500_000);
    expect(m.has('p2')).toBe(false);
    expect(phasesWithPositions(positions).has('p2')).toBe(true);
  });
});

describe('9.3 Abschlussprüfung: Nachunternehmer abgerechnet', () => {
  it('kein beauftragter Auftrag und keine Rechnung in Prüfung', () => {
    expect(subcontractorsSettled([], [])).toBe(true);
    expect(subcontractorsSettled([{ status: 'ordered' }], [])).toBe(false);
    expect(subcontractorsSettled([{ status: 'completed' }], [{ status: 'checked' }])).toBe(false);
    expect(subcontractorsSettled([{ status: 'completed' }, { status: 'offer' }], [{ status: 'approved' }])).toBe(true);
  });
});
