/**
 * 6.4 Erstattung der Reisekosten (Phase 8 / Punkt 5b): steuerfreier und steuerpflichtiger Teil, Lohn-CSV und
 * DATEV-Buchungsstapel (EXTF). Konten und Lohnarten pflegt das Büro (Entscheidung 26.11.2026: keine Vorbelegung).
 * Das DATEV-Format bitte vor dem ersten produktiven Import mit dem Steuerberater testen.
 */
import { DEFAULT_KM_RATE_CENTS, TRAVEL_COST_KEY_LABELS, TRAVEL_COST_KEYS, type TravelCostKey } from './travel';
import type { IsoDate } from '../versioning/dates';

export interface TravelExportSettings {
  /** DATEV Beraternummer (4–7 Ziffern) und Mandantennummer (1–5 Ziffern) */
  consultantNo?: string | null;
  clientNo?: string | null;
  /** Sachkontenlänge (4–8) */
  accountLength?: number | null;
  /** Beginn des Wirtschaftsjahres als MM-TT (Standard 01-01) */
  fiscalYearStart?: string | null;
  /** Aufwandskonto je Reisekostenart */
  accounts?: Partial<Record<TravelCostKey, string>> | null;
  /** Gegenkonto der Erstattung (z. B. Verrechnungskonto Mitarbeiter) */
  offsetAccount?: string | null;
  /** Lohnarten für die Lohnabrechnung */
  payrollTaxFree?: string | null;
  payrollTaxable?: string | null;
}

/** Fehlende Angaben je Exportart (leer = Export möglich). */
export function travelExportErrors(s: TravelExportSettings | null | undefined, kind: 'datev' | 'payroll', usedKeys: readonly TravelCostKey[] = TRAVEL_COST_KEYS): string[] {
  const out: string[] = [];
  const x = s ?? {};
  if (kind === 'payroll') {
    if (!x.payrollTaxFree?.trim()) out.push('Lohnart für steuerfreie Erstattungen fehlt.');
    if (!x.payrollTaxable?.trim()) out.push('Lohnart für steuerpflichtige Erstattungen fehlt.');
    return out;
  }
  if (!/^\d{4,7}$/.test(x.consultantNo ?? '')) out.push('Beraternummer fehlt (4–7 Ziffern).');
  if (!/^\d{1,5}$/.test(x.clientNo ?? '')) out.push('Mandantennummer fehlt (1–5 Ziffern).');
  const len = x.accountLength ?? 0;
  if (!(len >= 4 && len <= 8)) out.push('Sachkontenlänge fehlt (4–8).');
  const acc = (v: string | null | undefined) => !!v && /^\d+$/.test(v) && (!len || v.length <= len + 1);
  if (!acc(x.offsetAccount)) out.push('Gegenkonto der Erstattung fehlt.');
  for (const k of usedKeys) if (!acc(x.accounts?.[k])) out.push(`Aufwandskonto für „${TRAVEL_COST_KEY_LABELS[k]}“ fehlt.`);
  return out;
}

/**
 * Steuerfreier und steuerpflichtiger Teil einer Erstattung: steuerfrei bis zu den gesetzlichen Sätzen; steuerpflichtig nur
 * der Teil eines Kilometersatzes über 0,30 € (Entscheidung 26.11.2026). Pauschalen der Länderliste und Belege gelten als steuerfrei.
 */
export function taxSplit(i: { kind: string; reimburseCents: number; km?: number | null }): { taxFreeCents: number; taxableCents: number } {
  if (i.kind !== 'km' || i.reimburseCents === 0) return { taxFreeCents: i.reimburseCents, taxableCents: 0 };
  const free = Math.min(i.reimburseCents, Math.max(0, i.km ?? 0) * DEFAULT_KM_RATE_CENTS);
  return { taxFreeCents: free, taxableCents: i.reimburseCents - free };
}

const amount = (c: number) => (c / 100).toFixed(2).replace('.', ',');
const quote = (v: string) => `"${v.replace(/"/g, '""')}"`;
const clip = (v: string, n: number) => (v.length > n ? v.slice(0, n) : v);

export interface PayrollRow {
  personnelNo: string;
  name: string;
  /** Abrechnungsmonat (1. des Monats) */
  month: IsoDate;
  taxFreeCents: number;
  taxableCents: number;
}

/** Lohn-CSV: je Mitarbeiter, Monat und Lohnart eine Zeile (Semikolon, Dezimalkomma). */
export function payrollCsv(rows: readonly PayrollRow[], s: TravelExportSettings): string {
  const sum = new Map<string, PayrollRow>();
  for (const r of rows) {
    const k = `${r.personnelNo}|${r.month}`;
    const cur = sum.get(k);
    if (cur) {
      cur.taxFreeCents += r.taxFreeCents;
      cur.taxableCents += r.taxableCents;
    } else sum.set(k, { ...r });
  }
  const lines = ['Personalnummer;Name;Monat;Lohnart;Betrag;steuerpflichtig'];
  for (const r of [...sum.values()].sort((a, b) => a.personnelNo.localeCompare(b.personnelNo) || a.month.localeCompare(b.month))) {
    const m = `${r.month.slice(5, 7)}/${r.month.slice(0, 4)}`;
    if (r.taxFreeCents) lines.push([r.personnelNo, quote(r.name), m, s.payrollTaxFree ?? '', amount(r.taxFreeCents), 'nein'].join(';'));
    if (r.taxableCents) lines.push([r.personnelNo, quote(r.name), m, s.payrollTaxable ?? '', amount(r.taxableCents), 'ja'].join(';'));
  }
  return lines.join('\r\n') + '\r\n';
}

export interface DatevRow {
  date: IsoDate;
  /** Erstattung brutto */
  amountCents: number;
  vatRatePct: string | number;
  costKey: TravelCostKey;
  text: string;
  /** Belegfeld 1 (bis 36 Zeichen) */
  receipt: string;
}

/** BU-Schlüssel für die Vorsteuer (SKR03/04 Standard: 9 = 19 %, 8 = 7 %) */
export function datevTaxKey(ratePct: string | number): string {
  const r = Number(ratePct);
  return r === 19 ? '9' : r === 7 ? '8' : '';
}

const DATEV_COLUMNS = [
  'Umsatz (ohne Soll/Haben-Kz)',
  'Soll/Haben-Kennzeichen',
  'WKZ Umsatz',
  'Kurs',
  'Basis-Umsatz',
  'WKZ Basis-Umsatz',
  'Konto',
  'Gegenkonto (ohne BU-Schlüssel)',
  'BU-Schlüssel',
  'Belegdatum',
  'Belegfeld 1',
  'Belegfeld 2',
  'Skonto',
  'Buchungstext',
];

/**
 * DATEV-Buchungsstapel (EXTF, Formatversion 700, Kategorie 21): Kopfzeile, Spaltenüberschriften, je Position eine Buchung
 * Aufwand (Soll) an Gegenkonto. Datumsfelder TTMM, Beträge mit Dezimalkomma ohne Vorzeichen.
 */
export function datevBuchungsstapel(rows: readonly DatevRow[], s: TravelExportSettings, meta: { createdAt: Date; from: IsoDate; to: IsoDate; title: string }): string {
  const ts = meta.createdAt.toISOString().replace(/[-:TZ.]/g, '').slice(0, 17);
  const year = meta.from.slice(0, 4);
  const fy = (s.fiscalYearStart ?? '01-01').replace('-', '');
  const head = [
    quote('EXTF'),
    '700',
    '21',
    quote('Buchungsstapel'),
    '13',
    ts,
    '',
    quote('RE'),
    quote('ProjectPulse'),
    '',
    s.consultantNo ?? '',
    s.clientNo ?? '',
    `${year}${fy}`,
    String(s.accountLength ?? ''),
    meta.from.replace(/-/g, ''),
    meta.to.replace(/-/g, ''),
    quote(clip(meta.title, 30)),
    '',
    '1',
    '0',
    '0',
    quote('EUR'),
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
  ];
  const lines = [head.join(';'), DATEV_COLUMNS.join(';')];
  for (const r of rows) {
    if (r.amountCents <= 0) continue;
    lines.push(
      [
        amount(r.amountCents),
        quote('S'),
        quote('EUR'),
        '',
        '',
        '',
        s.accounts?.[r.costKey] ?? '',
        s.offsetAccount ?? '',
        quote(datevTaxKey(r.vatRatePct)),
        `${r.date.slice(8, 10)}${r.date.slice(5, 7)}`,
        quote(clip(r.receipt, 36)),
        '',
        '',
        quote(clip(r.text, 60)),
      ].join(';'),
    );
  }
  return lines.join('\r\n') + '\r\n';
}

/** DATEV erwartet ANSI (Windows-1252): Zeichen außerhalb von Latin-1 werden ersetzt. */
export function toLatin1(text: string): Uint8Array {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    out[i] = c <= 0xff ? c : c === 0x20ac ? 0x80 : 0x3f;
  }
  return out;
}
