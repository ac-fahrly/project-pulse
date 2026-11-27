import { describe, expect, it } from 'vitest';
import { effectiveActivities } from './activities';
import { employmentKind, periodFte, validateEmploymentTerms, type EmploymentTerms, type WeekMinutes } from './employment';

const full: WeekMinutes = [480, 480, 480, 480, 480, 0, 0];
const base: EmploymentTerms = {
  weekMinutes: full,
  isFreelancer: false,
  vacationDaysPerYear: '30',
  vacationDaysFirstYear: null,
  vacationDaysLastYear: null,
  shortDayMode: 'full_day',
  overtimeModel: 'none',
  overtimeInclusiveValue: null,
  overtimeCapMinutes: null,
  breakModel: { statutory: true, windows: [] },
};

describe('2.1.2 Beschäftigungszeitraum: FTE und Voll-/Teilzeit', () => {
  it('Vollzeit = Firmenstandard', () => {
    const fte = periodFte(full, 2400);
    expect(fte.toString()).toBe('1');
    expect(employmentKind(fte)).toBe('Vollzeit');
  });

  it('Teilzeit anteilig (32 von 40 h = 0,8 FTE)', () => {
    const fte = periodFte([480, 480, 480, 480, 0, 0, 0], 2400);
    expect(fte.toString()).toBe('0.8');
    expect(employmentKind(fte)).toBe('Teilzeit');
  });

  it('abweichender Firmenstandard (39 h)', () => {
    expect(periodFte([468, 468, 468, 468, 468, 0, 0], 2340).toString()).toBe('1');
  });
});

describe('2.1.2 / 2.1.1 Prüfung der Bedingungen', () => {
  it('gültiger Zeitraum ohne Fehler', () => {
    expect(validateEmploymentTerms(base)).toEqual([]);
  });

  it('freie Mitarbeiter: ohne Urlaub, Überstunden- und Pausenmodell', () => {
    expect(validateEmploymentTerms({ ...base, isFreelancer: true })).toEqual([
      'Freie Mitarbeiter haben keinen Urlaubsanspruch.',
      'Freie Mitarbeiter haben kein Pausenmodell.',
    ]);
    expect(
      validateEmploymentTerms({ ...base, isFreelancer: true, vacationDaysPerYear: null, breakModel: null }),
    ).toEqual([]);
  });

  it('Überstundenmodell und Pausenfenster werden geprüft', () => {
    expect(validateEmploymentTerms({ ...base, overtimeModel: 'percent_inclusive', overtimeInclusiveValue: '120' })).toContain(
      'Inklusivstunden in Prozent dürfen 100 nicht übersteigen.',
    );
    expect(
      validateEmploymentTerms({
        ...base,
        breakModel: { statutory: true, windows: [{ start: '12:00', end: '13:00', minMinutes: 30, maxMinutes: 90 }] },
      }),
    ).toEqual(['Mindest- und Höchstdauer im Pausenfenster 12:00–13:00 passen nicht.']);
    expect(validateEmploymentTerms({ ...base, weekMinutes: [1500, 0, 0, 0, 0, 0, 0] })).toEqual([
      'Soll-Zeit Mo muss zwischen 0 und 24 Stunden liegen.',
    ]);
  });
});

describe('2.4 Tätigkeitslisten: Vererbung global → OE → Projekt', () => {
  const global = [
    { id: 'g1', name: 'Entwurf', hidesActivityId: null, active: true },
    { id: 'g2', name: 'Bauleitung', hidesActivityId: null, active: true },
    { id: 'g3', name: 'Besprechung', hidesActivityId: null, active: true },
  ];
  it('untere Ebene blendet aus und ergänzt', () => {
    const oe = [
      { id: 'o1', name: '', hidesActivityId: 'g2', active: true },
      { id: 'o2', name: 'Vermessung', hidesActivityId: null, active: true },
    ];
    const project = [{ id: 'p1', name: '', hidesActivityId: 'o2', active: true }];
    expect(effectiveActivities([global, oe]).map((a) => a.name)).toEqual(['Besprechung', 'Entwurf', 'Vermessung']);
    expect(effectiveActivities([global, oe, project]).map((a) => a.name)).toEqual(['Besprechung', 'Entwurf']);
  });
  it('inaktive Einträge wirken nicht', () => {
    const oe = [{ id: 'o1', name: '', hidesActivityId: 'g2', active: false }];
    expect(effectiveActivities([global, oe])).toHaveLength(3);
  });
});
