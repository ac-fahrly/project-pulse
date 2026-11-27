/**
 * Pausenprüfung (2.1.2, 6.1) und Arbeitszeitprüfung nach Arbeitszeitgesetz (6.1).
 * Geprüft wird, abgezogen wird nie automatisch. Nur Einträge mit Beginn und Ende werden für Pausen geprüft;
 * Lücken zwischen Einträgen zählen als Pause, Pausen unter 15 Minuten zählen nicht.
 * Stufen je Prüfung: aus, Warnung, Speichern verhindern (Optionen des Mandanten, 11.2).
 */
import { addDays, type IsoDate } from '../versioning/dates';
import { MIN_COUNTED_BREAK_MINUTES, STATUTORY_BREAKS, type BreakModel } from '../master/employment';

export type CheckLevel = 'off' | 'warn' | 'block';
export type FindingRule =
  | 'break_statutory'
  | 'break_window'
  | 'daily_warn'
  | 'daily_max'
  | 'avg_6_months'
  | 'rest_period'
  | 'sunday_holiday';
export type Severity = 'notice' | 'warning' | 'violation';

export interface Finding {
  date: IsoDate;
  rule: FindingRule;
  severity: Severity;
  message: string;
}

export const RULE_LABELS: Record<FindingRule, string> = {
  break_statutory: 'Mindestpause',
  break_window: 'Pausenfenster',
  daily_warn: 'mehr als 8 Stunden',
  daily_max: 'mehr als 10 Stunden',
  avg_6_months: 'Durchschnitt 6 Monate',
  rest_period: 'Ruhezeit',
  sunday_holiday: 'Sonn-/Feiertagsarbeit',
};

export interface TimedEntry {
  date: IsoDate;
  /** 'HH:MM' oder null */
  start: string | null;
  end: string | null;
  breakMinutes: number;
  /** Arbeitsminuten des Eintrags (Dauer ohne Pause) */
  minutes: number;
}

const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const fmt = (m: number) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')} h`;

/** Pausenprüfung eines Tages. */
export function checkBreaks(date: IsoDate, entries: readonly TimedEntry[], model: BreakModel | null): Finding[] {
  if (!model) return [];
  const timed = entries.filter((e) => e.start && e.end).sort((a, b) => toMin(a.start!) - toMin(b.start!));
  if (timed.length === 0) return [];
  const findings: Finding[] = [];
  const work = timed.reduce((s, e) => s + e.minutes, 0);
  const gaps: { from: number; to: number }[] = [];
  for (let i = 1; i < timed.length; i++) {
    const from = toMin(timed[i - 1]!.end!);
    const to = toMin(timed[i]!.start!);
    if (to > from) gaps.push({ from, to });
  }
  const counted =
    gaps.filter((g) => g.to - g.from >= MIN_COUNTED_BREAK_MINUTES).reduce((s, g) => s + g.to - g.from, 0) +
    timed.filter((e) => e.breakMinutes >= MIN_COUNTED_BREAK_MINUTES).reduce((s, e) => s + e.breakMinutes, 0);

  if (model.statutory) {
    const required = [...STATUTORY_BREAKS].reverse().find((r) => work > r.afterMinutes)?.breakMinutes ?? 0;
    if (counted < required) {
      findings.push({
        date,
        rule: 'break_statutory',
        severity: 'violation',
        message: `Bei ${fmt(work)} Arbeit sind ${required} min Pause nötig, gezählt ${counted} min (Pausen unter 15 min zählen nicht).`,
      });
    }
  }
  const dayStart = toMin(timed[0]!.start!);
  const dayEnd = toMin(timed.at(-1)!.end!);
  for (const w of model.windows) {
    const ws = toMin(w.start);
    const we = toMin(w.end);
    if (dayStart >= ws || dayEnd <= we) continue; // Arbeitstag deckt das Fenster nicht ab
    const inGaps = gaps.reduce((s, g) => s + Math.max(0, Math.min(g.to, we) - Math.max(g.from, ws)), 0);
    const inEntries = timed
      .filter((e) => toMin(e.start!) < we && toMin(e.end!) > ws)
      .reduce((s, e) => s + e.breakMinutes, 0);
    const taken = inGaps + inEntries;
    if (taken < w.minMinutes || taken > w.maxMinutes) {
      findings.push({
        date,
        rule: 'break_window',
        severity: 'warning',
        message: `Pause im Fenster ${w.start}–${w.end}: ${taken} min (erlaubt ${w.minMinutes}–${w.maxMinutes} min).`,
      });
    }
  }
  return findings;
}

export interface WorkTimeOptions {
  dailyWarnMinutes: number;
  dailyMaxMinutes: number;
  restMinutes: number;
  /** Ausgleichszeitraum in Wochen (24 Wochen ≈ 6 Monate) */
  averageWeeks: number;
  /** Durchschnitt je Werktag (Mo–Sa) */
  averageMinutesPerWorkday: number;
}

export const DEFAULT_WORK_TIME_OPTIONS: WorkTimeOptions = {
  dailyWarnMinutes: 480,
  dailyMaxMinutes: 600,
  restMinutes: 660,
  averageWeeks: 24,
  averageMinutesPerWorkday: 480,
};

/**
 * Arbeitszeitprüfung (6.1): Höchstarbeitszeit (Warnung über 8 h, Verstoß über 10 h), Ausgleich auf
 * durchschnittlich 8 h je Werktag in 24 Wochen, Ruhezeit von 11 h, Arbeit an Sonn- und Feiertagen.
 * `entries` umfasst den Prüfzeitraum plus die 24 Wochen davor (für den Durchschnitt).
 */
export function checkWorkTime(input: {
  from: IsoDate;
  to: IsoDate;
  entries: readonly TimedEntry[];
  holidays: ReadonlySet<IsoDate>;
  options?: WorkTimeOptions;
}): Finding[] {
  const o = input.options ?? DEFAULT_WORK_TIME_OPTIONS;
  const findings: Finding[] = [];
  const byDay = new Map<IsoDate, TimedEntry[]>();
  for (const e of input.entries) byDay.set(e.date, [...(byDay.get(e.date) ?? []), e]);
  const dayWork = (d: IsoDate) => (byDay.get(d) ?? []).reduce((s, e) => s + e.minutes, 0);

  let avgReported = false;
  for (let d = input.from; d <= input.to; d = addDays(d, 1)) {
    const work = dayWork(d);
    if (work > o.dailyMaxMinutes) {
      findings.push({ date: d, rule: 'daily_max', severity: 'violation', message: `${fmt(work)} Arbeitszeit – mehr als ${fmt(o.dailyMaxMinutes)}.` });
    } else if (work > o.dailyWarnMinutes) {
      findings.push({ date: d, rule: 'daily_warn', severity: 'warning', message: `${fmt(work)} Arbeitszeit – mehr als ${fmt(o.dailyWarnMinutes)}; Ausgleich im Durchschnitt nötig.` });
    }
    const weekday = new Date(`${d}T00:00:00Z`).getUTCDay();
    if (work > 0 && (weekday === 0 || input.holidays.has(d))) {
      findings.push({ date: d, rule: 'sunday_holiday', severity: 'notice', message: weekday === 0 ? 'Arbeit am Sonntag.' : 'Arbeit an einem Feiertag.' });
    }
    // Ruhezeit zwischen Ende des Vortags und Beginn dieses Tages
    const prev = (byDay.get(addDays(d, -1)) ?? []).filter((e) => e.end);
    const today = (byDay.get(d) ?? []).filter((e) => e.start);
    if (prev.length > 0 && today.length > 0) {
      const lastEnd = Math.max(...prev.map((e) => toMin(e.end!)));
      const firstStart = Math.min(...today.map((e) => toMin(e.start!)));
      const rest = 24 * 60 - lastEnd + firstStart;
      if (rest < o.restMinutes) {
        findings.push({ date: d, rule: 'rest_period', severity: 'violation', message: `Ruhezeit nur ${fmt(rest)} (mindestens ${fmt(o.restMinutes)}).` });
      }
    }
    // Durchschnitt über den Ausgleichszeitraum (einmal je Prüfzeitraum melden)
    if (!avgReported && work > 0) {
      const windowDays = o.averageWeeks * 7;
      let sum = 0;
      for (let i = 0; i < windowDays; i++) sum += dayWork(addDays(d, -i));
      const limit = o.averageWeeks * 6 * o.averageMinutesPerWorkday;
      if (sum > limit) {
        avgReported = true;
        findings.push({
          date: d,
          rule: 'avg_6_months',
          severity: 'violation',
          message: `In ${o.averageWeeks} Wochen ${fmt(sum)} – mehr als durchschnittlich ${fmt(o.averageMinutesPerWorkday)} je Werktag (${fmt(limit)}).`,
        });
      }
    }
  }
  return findings;
}

/** Wirkung der Stufe: blockiert der Befund das Speichern bzw. Einreichen? */
export function blocks(f: Finding, levels: { breaks: CheckLevel; workTime: CheckLevel }): boolean {
  const level = f.rule.startsWith('break') ? levels.breaks : levels.workTime;
  return level === 'block' && f.severity === 'violation';
}

export function visible(f: Finding, levels: { breaks: CheckLevel; workTime: CheckLevel }): boolean {
  const level = f.rule.startsWith('break') ? levels.breaks : levels.workTime;
  return level !== 'off';
}
