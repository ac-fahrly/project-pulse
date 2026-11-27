import { describe, expect, it } from 'vitest';
import { easterSunday, holidaysFor, resolveHolidayRegion } from './holidays';

const dates = (list: { date: string }[]) => list.map((h) => h.date);

describe('2.4 Feiertage', () => {
  it('berechnet Ostersonntag', () => {
    expect(easterSunday(2024)).toBe('2024-03-31');
    expect(easterSunday(2025)).toBe('2025-04-20');
    expect(easterSunday(2026)).toBe('2026-04-05');
    expect(easterSunday(2027)).toBe('2027-03-28');
    expect(easterSunday(2038)).toBe('2038-04-25');
  });

  it('Bayern 2026: bundesweite und bayerische Feiertage (Mehrheitsregel mit Mariä Himmelfahrt)', () => {
    expect(dates(holidaysFor('DE', 'BY', 2026))).toEqual([
      '2026-01-01',
      '2026-01-06',
      '2026-04-03',
      '2026-04-06',
      '2026-05-01',
      '2026-05-14',
      '2026-05-25',
      '2026-06-04',
      '2026-08-15',
      '2026-10-03',
      '2026-11-01',
      '2026-12-25',
      '2026-12-26',
    ]);
  });

  it('Sachsen 2026: Reformationstag und Buß- und Bettag, kein Fronleichnam (Mehrheitsregel)', () => {
    const sn = holidaysFor('DE', 'SN', 2026);
    expect(sn.find((h) => h.name === 'Buß- und Bettag')?.date).toBe('2026-11-18');
    expect(sn.some((h) => h.name === 'Reformationstag')).toBe(true);
    expect(sn.some((h) => h.name === 'Fronleichnam')).toBe(false);
    expect(holidaysFor('DE', 'SN', 2027).find((h) => h.name === 'Buß- und Bettag')?.date).toBe('2027-11-17');
  });

  it('beachtet den Gültigkeitszeitraum der Regeln', () => {
    expect(holidaysFor('DE', 'NI', 2017).some((h) => h.date === '2017-10-31')).toBe(true);
    expect(holidaysFor('DE', 'NI', 2016).some((h) => h.date === '2016-10-31')).toBe(false);
    expect(holidaysFor('DE', 'NI', 2026).some((h) => h.date === '2026-10-31')).toBe(true);
    expect(holidaysFor('DE', 'BE', 2018).some((h) => h.name === 'Internationaler Frauentag')).toBe(false);
    expect(holidaysFor('DE', 'BE', 2025).some((h) => h.date === '2025-05-08')).toBe(true);
    expect(holidaysFor('DE', 'BE', 2026).some((h) => h.date === '2026-05-08')).toBe(false);
  });

  it('ohne Region nur bundesweite Feiertage', () => {
    expect(holidaysFor('DE', null, 2026)).toHaveLength(9);
  });

  it('Polen 2026 einschließlich Heiligabend (seit 2025)', () => {
    const pl = holidaysFor('PL', null, 2026);
    expect(pl).toHaveLength(14);
    expect(dates(pl)).toContain('2026-12-24');
    expect(dates(pl)).toContain('2026-06-04');
    expect(dates(holidaysFor('PL', null, 2024))).not.toContain('2024-12-24');
  });

  it('halbe Tage am 24. und 31.12. sind einstellbar', () => {
    const h = holidaysFor('DE', 'BY', 2026, { halfDayDec24: true, halfDayDec31: true });
    expect(h.filter((x) => x.fraction === 0.5).map((x) => x.date)).toEqual(['2026-12-24', '2026-12-31']);
    // in Polen ist der 24.12. ein ganzer Feiertag und bleibt es
    expect(holidaysFor('PL', null, 2026, { halfDayDec24: true }).find((x) => x.date === '2026-12-24')?.fraction).toBe(1);
  });

  it('Mitarbeiter-Abweichung vor Organisationseinheit vor Mandant', () => {
    expect(
      resolveHolidayRegion([
        { country: null, region: null },
        { country: 'DE', region: 'SN' },
        { country: 'DE', region: 'BY' },
      ]),
    ).toEqual({ country: 'DE', region: 'SN' });
    expect(resolveHolidayRegion([{ country: 'PL', region: null }, { country: 'DE', region: 'BY' }])).toEqual({
      country: 'PL',
      region: null,
    });
  });
});
