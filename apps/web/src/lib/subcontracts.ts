/** Typen und Abfragen für Nachunternehmer (5.4) und Eingangsrechnungen (5.4.3). */
import { queryOptions } from '@tanstack/react-query';
import { api } from './api';

export type SubcontractStatus = 'offer' | 'ordered' | 'completed' | 'cancelled';
export type IncomingStatus = 'received' | 'checked' | 'approved';

export interface DocumentMeta {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  lockedAt: string | null;
  createdAt: string;
}

export interface SubcontractPositionRow {
  id: string;
  phaseId: string;
  phaseCode: string | null;
  phaseName: string;
  description: string;
  amountCents: number;
  orderedCents: number;
  approvedCents: number;
  pendingCents: number;
  restCents: number;
  overrun: boolean;
}

export interface SubcontractOrder {
  id: string;
  projectId: string;
  addressId: string;
  addressName: string;
  contactId: string | null;
  contactName: string | null;
  number: string | null;
  title: string;
  status: SubcontractStatus;
  statusLabel: string;
  vatRatePct: string;
  note: string | null;
  history: { status: SubcontractStatus; label: string; date: string }[];
  positions: SubcontractPositionRow[];
  totals: { orderedCents: number; approvedCents: number; pendingCents: number; restCents: number };
  invoices: { id: string; documentNo: string; kind: string; kindLabel: string; invoiceDate: string; netCents: number; grossCents: number; status: IncomingStatus; statusLabel: string; paidOn: string | null }[];
  documents: DocumentMeta[];
}

export interface ProjectSubcontracts {
  canEdit: boolean;
  canApprove: boolean;
  orders: SubcontractOrder[];
  phases: { id: string; code: string | null; name: string; subcontractorCents: number }[];
  subcontractors: { id: string; name: string; contacts: { id: string; name: string; isPrimary: boolean }[] }[];
}

export interface IncomingStep {
  step: { action: 'check' | 'approve_large'; nextStatus: IncomingStatus; label: string } | null;
  canAdvance: boolean;
  blockedReason: string | null;
  large: boolean;
}

export interface IncomingListRow extends IncomingStep {
  id: string;
  documentNo: string;
  kind: 'progress' | 'final';
  kindLabel: string;
  invoiceDate: string;
  receivedOn: string;
  dueDate: string | null;
  netCents: number;
  grossCents: number;
  status: IncomingStatus;
  statusLabel: string;
  paidOn: string | null;
  overdue: boolean;
  subcontractor: string;
  order: { id: string; title: string; number: string | null };
  project: { id: string; number: string; name: string };
}

export interface IncomingDetail extends IncomingStep {
  id: string;
  orderId: string;
  documentNo: string;
  kind: 'progress' | 'final';
  kindLabel: string;
  invoiceDate: string;
  receivedOn: string;
  dueDate: string | null;
  netCents: number;
  vatRatePct: string;
  vatCents: number;
  grossCents: number;
  status: IncomingStatus;
  statusLabel: string;
  returnComment: string | null;
  paidOn: string | null;
  note: string | null;
  enteredByName: string | null;
  checkedByName: string | null;
  checkedAt: string | null;
  approvedByName: string | null;
  approvedAt: string | null;
  project: { id: string; number: string; name: string };
  order: SubcontractOrder;
  lines: { id: string; positionId: string; netCents: number }[];
  documents: DocumentMeta[];
  canEdit: boolean;
  /** Original anhängen (nach der Freigabe sofort archiviert) */
  canAttach: boolean;
  canPay: boolean;
  canReturn: boolean;
  limitCents: number;
}

export type SubcontractOverviewRow = SubcontractOrder & { project: { id: string; number: string; name: string; teamName: string | null } };

export const sq = {
  project: (id: string) => queryOptions({ queryKey: ['subcontracts', 'project', id], queryFn: () => api<ProjectSubcontracts>(`/projects/${id}/subcontracts`) }),
  overview: queryOptions({ queryKey: ['subcontracts', 'all'], queryFn: () => api<SubcontractOverviewRow[]>('/subcontracts') }),
  incoming: queryOptions({ queryKey: ['incoming-invoices'], queryFn: () => api<{ limitCents: number; canPay: boolean; rows: IncomingListRow[] }>('/incoming-invoices') }),
  incomingDetail: (id: string) => queryOptions({ queryKey: ['incoming-invoices', id], queryFn: () => api<IncomingDetail>(`/incoming-invoices/${id}`) }),
};

/** nach Änderungen an Aufträgen oder Eingangsrechnungen neu laden (Budget, Projektstände, Liquidität hängen daran) */
export const SUBCONTRACT_KEYS = [['subcontracts'], ['incoming-invoices'], ['projects'], ['controlling'], ['liquidity']];

export const SUBCONTRACT_STATUS_ACTIONS: Record<SubcontractStatus, { to: SubcontractStatus; label: string }[]> = {
  offer: [{ to: 'ordered', label: 'Beauftragen' }, { to: 'cancelled', label: 'Stornieren' }],
  ordered: [{ to: 'completed', label: 'Abschließen' }, { to: 'cancelled', label: 'Stornieren' }],
  completed: [{ to: 'ordered', label: 'Wieder öffnen' }],
  cancelled: [{ to: 'offer', label: 'Wieder aufnehmen' }],
};
