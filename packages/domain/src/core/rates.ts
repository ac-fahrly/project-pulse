/**
 * Rechenkern 8.1/8.2/2.1.4: interner Projektstundensatz, Mitarbeiterkostensatz, wirksamer Satz und Bewertung.
 *
 * Projektstundensatz = G·a/P + G·(1−a)/P + S/P + (K_Sach + K_OH)/ΣP           (8.1, wie geschrieben, F2)
 *   G Bruttogehalt, S AG-Anteil Sozialabgaben, P eigene Projektstunden, a = P/(P + Gemeinstunden),
 *   K_Sach Sachkosten des Büros (nur Büro-Kostenstellen, Entscheidung Phase 5), K_OH Gehalt und Soziallasten der
 *   Overhead-Mitarbeiter, ΣP Projektstunden aller Mitarbeiter einschließlich freier Mitarbeiter.
 * Rundung (F1): jeder Term kaufmännisch auf Cent, der Satz ist die Summe der gerundeten Terme → 55,71 €/h.
 * Mitarbeiterkostensatz (F3) = (G + S) / (P + Gemeinstunden) über dasselbe Fenster.
 * Zeitbezug (F4): Satz für Monat M aus den Vormonaten (Fenster, Standard 3), frühestens ab dem 2. Beschäftigungsmonat.
 */
import { Decimal, roundToCents, type DecimalValue } from '../money/money';
import { addDays, monthStart, type IsoDate } from '../versioning/dates';

export interface RateInputs {
  grossCents: number;
  socialCents: number;
  projectMinutes: number;
  overheadMinutes: number;
  /** K_Sach, als positiver Betrag */
  materialCents: number;
  /** K_OH, als positiver Betrag */
  overheadSalaryCents: number;
  /** ΣP */
  totalProjectMinutes: number;
}

export interface RateDerivation {
  inputs: RateInputs;
  /** Projektstundenanteil a in % */
  projectSharePct: string;
  terms: { grossProject: number; grossOverhead: number; social: number; office: number };
  projectRateCents: number;
  employeeCostRateCents: number | null;
}

const perHour = (cents: DecimalValue | number, minutes: number) => new Decimal(cents).times(60).dividedBy(minutes);

/** 8.1 – liefert null, wenn keine eigenen Projektstunden oder kein ΣP vorliegen. */
export function projectHourlyRate(i: RateInputs): RateDerivation | null {
  if (i.projectMinutes <= 0 || i.totalProjectMinutes <= 0) return null;
  const a = new Decimal(i.projectMinutes).dividedBy(i.projectMinutes + i.overheadMinutes);
  const terms = {
    grossProject: roundToCents(perHour(new Decimal(i.grossCents).times(a), i.projectMinutes)),
    grossOverhead: roundToCents(perHour(new Decimal(i.grossCents).times(new Decimal(1).minus(a)), i.projectMinutes)),
    social: roundToCents(perHour(i.socialCents, i.projectMinutes)),
    office: officeShareCents(i.materialCents, i.overheadSalaryCents, i.totalProjectMinutes),
  };
  const total = i.projectMinutes + i.overheadMinutes;
  return {
    inputs: i,
    projectSharePct: a.times(100).toDecimalPlaces(2).toString(),
    terms,
    projectRateCents: terms.grossProject + terms.grossOverhead + terms.social + terms.office,
    employeeCostRateCents: total > 0 ? roundToCents(perHour(i.grossCents + i.socialCents, total)) : null,
  };
}

/** Sach- und Overhead-Anteil je Projektstunde (letzter Term in 8.1); auch Zuschlag für freie Mitarbeiter (2.1.1). */
export function officeShareCents(materialCents: number, overheadSalaryCents: number, totalProjectMinutes: number): number {
  if (totalProjectMinutes <= 0) return 0;
  return roundToCents(perHour(materialCents + overheadSalaryCents, totalProjectMinutes));
}

/** Mitarbeiterkostensatz (F3) = (G + S) / (P + Gemeinstunden). */
export function employeeCostRate(grossCents: number, socialCents: number, minutes: number): number | null {
  if (minutes <= 0) return null;
  return roundToCents(perHour(grossCents + socialCents, minutes));
}

/** Monate des Fensters vor M (ohne M), z. B. 3 → M−3 … M−1. */
export function windowMonths(month: IsoDate, size: number): IsoDate[] {
  const out: IsoDate[] = [];
  let m = monthStart(month);
  for (let i = 0; i < size; i++) {
    m = monthStart(addDays(m, -1));
    out.unshift(m);
  }
  return out;
}

/* Satzbuch: alle Aggregate eines Mandanten, daraus wirksame Sätze je Mitarbeiter und Monat ----------- */

export interface EmployeeMonthData {
  employeeId: string;
  month: IsoDate;
  projectMinutes: number;
  overheadMinutes: number;
  grossCents: number;
  socialCents: number;
}

export interface EmployeeProfile {
  employeeId: string;
  /** erster Beschäftigungsmonat */
  firstMonth: IsoDate | null;
  /** Kategorie je Monat: operativ / Overhead / zählt nicht; freie Mitarbeiter gesondert */
  kindAt: (month: IsoDate) => 'operative' | 'overhead' | 'none' | 'freelancer';
  orgUnitAt: (month: IsoDate) => string | null;
  /** manuell hinterlegter Satz (2.1.4) */
  manualRateAt: (kind: 'project' | 'employee_cost', month: IsoDate) => number | null;
  /** vereinbarter Satz und Zuschlag (2.1.1) */
  freelancerRateAt: (month: IsoDate) => { rateCents: number; addOverheadShare: boolean } | null;
}

export interface OfficeMonthData {
  month: IsoDate;
  materialCents: number;
  overheadSalaryCents: number;
  totalProjectMinutes: number;
}

/** 'missing' = ein Satz wäre nötig, lässt sich aber nicht bestimmen (z. B. erster Monat mit Zeiten). */
export type RateSource = 'manual' | 'calculated' | 'org_unit_average' | 'freelancer' | 'none' | 'missing';

export interface EffectiveRate {
  rateCents: number | null;
  source: RateSource;
}

export class RateBook {
  private byEmpMonth = new Map<string, EmployeeMonthData>();
  private office = new Map<string, OfficeMonthData>();
  private profiles = new Map<string, EmployeeProfile>();
  private cache = new Map<string, RateDerivation | null>();

  constructor(
    data: readonly EmployeeMonthData[],
    office: readonly OfficeMonthData[],
    profiles: readonly EmployeeProfile[],
    private readonly windowSize = 3,
  ) {
    for (const d of data) this.byEmpMonth.set(`${d.employeeId}|${d.month}`, d);
    for (const o of office) this.office.set(o.month, o);
    for (const p of profiles) this.profiles.set(p.employeeId, p);
  }

  private sumWindow(month: IsoDate, pick: (m: IsoDate) => { g: number; s: number; p: number; o: number; k: number; oh: number; sp: number }) {
    return windowMonths(month, this.windowSize).reduce(
      (acc, m) => {
        const v = pick(m);
        return { g: acc.g + v.g, s: acc.s + v.s, p: acc.p + v.p, o: acc.o + v.o, k: acc.k + v.k, oh: acc.oh + v.oh, sp: acc.sp + v.sp };
      },
      { g: 0, s: 0, p: 0, o: 0, k: 0, oh: 0, sp: 0 },
    );
  }

  /** Herleitung 8.1 für Mitarbeiter und Monat (nur ab dem 2. Beschäftigungsmonat, nur operative Mitarbeiter). */
  derivation(employeeId: string, month: IsoDate): RateDerivation | null {
    const key = `${employeeId}|${month}`;
    if (this.cache.has(key)) return this.cache.get(key)!;
    const profile = this.profiles.get(employeeId);
    let result: RateDerivation | null = null;
    // freie Mitarbeiter: kein Gehalt, vereinbarter Satz statt Herleitung (2.1.1)
    if (profile?.firstMonth && profile.firstMonth < monthStart(month) && profile.kindAt(month) !== 'freelancer') {
      const w = this.sumWindow(month, (m) => {
        const d = this.byEmpMonth.get(`${employeeId}|${m}`);
        // nur Monate mit erfassten Zeiten (Entscheidung Phase 5): sonst stünden Gehälter ohne Stunden im Fenster
        if (m < profile.firstMonth! || !d || d.projectMinutes + d.overheadMinutes <= 0) return { g: 0, s: 0, p: 0, o: 0, k: 0, oh: 0, sp: 0 };
        const o = this.office.get(m);
        return {
          g: d?.grossCents ?? 0,
          s: d?.socialCents ?? 0,
          p: d?.projectMinutes ?? 0,
          o: d?.overheadMinutes ?? 0,
          k: o?.materialCents ?? 0,
          oh: o?.overheadSalaryCents ?? 0,
          sp: o?.totalProjectMinutes ?? 0,
        };
      });
      // Sach-/Overhead-Anteil über alle Monate des Fensters mit Projektstunden im Büro (wie officeShare)
      const ow = this.sumWindow(month, (m) => {
        const o = this.office.get(m);
        if (!o || o.totalProjectMinutes <= 0) return { g: 0, s: 0, p: 0, o: 0, k: 0, oh: 0, sp: 0 };
        return { g: 0, s: 0, p: 0, o: 0, k: o.materialCents, oh: o.overheadSalaryCents, sp: o.totalProjectMinutes };
      });
      w.k = ow.k;
      w.oh = ow.oh;
      w.sp = ow.sp;
      result = projectHourlyRate({
        grossCents: w.g,
        socialCents: w.s,
        projectMinutes: w.p,
        overheadMinutes: w.o,
        materialCents: w.k,
        overheadSalaryCents: w.oh,
        totalProjectMinutes: w.sp,
      });
      if (!result && w.p + w.o > 0) {
        // keine Projektstunden: nur Mitarbeiterkostensatz bestimmbar
        result = {
          inputs: { grossCents: w.g, socialCents: w.s, projectMinutes: w.p, overheadMinutes: w.o, materialCents: w.k, overheadSalaryCents: w.oh, totalProjectMinutes: w.sp },
          projectSharePct: '0',
          terms: { grossProject: 0, grossOverhead: 0, social: 0, office: 0 },
          projectRateCents: 0,
          employeeCostRateCents: employeeCostRate(w.g, w.s, w.p + w.o),
        };
      }
    }
    this.cache.set(key, result);
    return result;
  }

  /** Sach-/Overhead-Anteil je Projektstunde im Fenster vor M. */
  officeShare(month: IsoDate): number {
    const w = this.sumWindow(month, (m) => {
      const o = this.office.get(m);
      // nur Monate mit Projektstunden im Büro
      if (!o || o.totalProjectMinutes <= 0) return { g: 0, s: 0, p: 0, o: 0, k: 0, oh: 0, sp: 0 };
      return { g: 0, s: 0, p: 0, o: 0, k: o.materialCents, oh: o.overheadSalaryCents, sp: o.totalProjectMinutes };
    });
    return officeShareCents(w.k, w.oh, w.sp);
  }

  private orgUnitAverage(kind: 'project' | 'employee_cost', orgUnitId: string | null, month: IsoDate, exclude: string): number | null {
    const values: number[] = [];
    for (const p of this.profiles.values()) {
      if (p.employeeId === exclude || p.kindAt(month) !== 'operative') continue;
      if (orgUnitId && p.orgUnitAt(month) !== orgUnitId) continue;
      const d = this.derivation(p.employeeId, month);
      const v = kind === 'project' ? (d && d.projectRateCents > 0 ? d.projectRateCents : null) : (d?.employeeCostRateCents ?? null);
      if (v) values.push(v);
    }
    if (values.length === 0) return orgUnitId ? this.orgUnitAverage(kind, null, month, exclude) : null;
    return roundToCents(new Decimal(values.reduce((s, v) => s + v, 0)).dividedBy(values.length));
  }

  /**
   * Wirksamer Satz (2.1.4, 8.2): manuell (OE-spezifisch vor allgemein) → berechnet → Durchschnitt der OE (F4).
   * Overhead-Mitarbeiter haben keinen eigenen Projektstundensatz (8.1).
   */
  effective(employeeId: string, kind: 'project' | 'employee_cost', month: IsoDate): EffectiveRate {
    const p = this.profiles.get(employeeId);
    if (!p) return { rateCents: null, source: 'none' };
    const manual = p.manualRateAt(kind, month);
    if (manual !== null) return { rateCents: manual, source: 'manual' };
    if (p.kindAt(month) === 'freelancer') {
      const f = p.freelancerRateAt(month);
      if (!f) return { rateCents: null, source: 'none' };
      return { rateCents: f.rateCents + (kind === 'project' && f.addOverheadShare ? this.officeShare(month) : 0), source: 'freelancer' };
    }
    if (kind === 'project' && p.kindAt(month) === 'overhead') return { rateCents: null, source: 'none' };
    const d = this.derivation(employeeId, month);
    const calc = kind === 'project' ? (d && d.projectRateCents > 0 ? d.projectRateCents : null) : (d?.employeeCostRateCents ?? null);
    if (calc !== null) return { rateCents: calc, source: 'calculated' };
    const avg = this.orgUnitAverage(kind, p.orgUnitAt(month), month, employeeId);
    return avg !== null ? { rateCents: avg, source: 'org_unit_average' } : { rateCents: null, source: 'none' };
  }

  profile(employeeId: string): EmployeeProfile | undefined {
    return this.profiles.get(employeeId);
  }
}

/* 8.2 Bewertung der Stunden ----------------------------------------------------------------------- */

export interface ValuationEntry {
  employeeId: string;
  date: IsoDate;
  minutes: number;
  projectId: string;
  /** 'project' = Kundenprojekt; 'overhead' = Gemeinzeit oder Gemeinkostenprojekt; 'unvalued' = ÜA/Kind krank */
  projectKind: 'project' | 'overhead' | 'unvalued';
}

export interface Valuation {
  rateCents: number;
  rateKind: 'project' | 'employee_cost' | 'freelancer' | 'none';
  source: RateSource;
  /** Kosten negativ (2.2) */
  amountCents: number;
}

/**
 * 8.2: Projektstunden × Projektstundensatz des Monats; Gemeinzeiten und Gemeinkostenprojekte × Mitarbeiterkostensatz;
 * freie Mitarbeiter mit vereinbartem Satz (+ Sach-/Overhead-Anteil, 2.1.1); Projektstunden von Overhead-Mitarbeitern
 * werden nicht bewertet (Entscheidung Phase 5); Überstundenausgleich und „Kind krank“ kosten nichts.
 */
export function valueEntry(book: RateBook, e: ValuationEntry): Valuation {
  const month = monthStart(e.date);
  const p = book.profile(e.employeeId);
  const kind = p?.kindAt(month);
  const amount = (rate: number) => -roundToCents(new Decimal(rate).times(e.minutes).dividedBy(60));
  if (e.projectKind === 'unvalued') return { rateCents: 0, rateKind: 'none', source: 'none', amountCents: 0 };
  if (kind === 'freelancer') {
    const f = p!.freelancerRateAt(month);
    if (!f) return { rateCents: 0, rateKind: 'none', source: 'missing', amountCents: 0 };
    const rate = f.rateCents + (e.projectKind === 'project' && f.addOverheadShare ? book.officeShare(month) : 0);
    return { rateCents: rate, rateKind: 'freelancer', source: 'freelancer', amountCents: amount(rate) };
  }
  if (e.projectKind === 'project' && kind === 'overhead') return { rateCents: 0, rateKind: 'none', source: 'none', amountCents: 0 };
  const rateKind = e.projectKind === 'project' ? 'project' : 'employee_cost';
  const r = book.effective(e.employeeId, rateKind, month);
  if (r.rateCents === null) return { rateCents: 0, rateKind: 'none', source: 'missing', amountCents: 0 };
  return { rateCents: r.rateCents, rateKind, source: r.source, amountCents: amount(r.rateCents) };
}

