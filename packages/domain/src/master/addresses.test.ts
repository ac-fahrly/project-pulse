import { describe, expect, it } from 'vitest';
import { addressesToCsv, duplicateGroups, duplicateReasons, mergeAddressFields, normalizeName, pairKey, parseAddressCsv, parseCsv, type AddressFields } from './addresses';

const base: AddressFields = {
  kind: 'company',
  name: 'Muster GmbH',
  name2: null,
  street: null,
  postalCode: null,
  city: null,
  country: 'DE',
  email: null,
  phone: null,
  website: null,
  vatId: null,
  roles: [],
  paymentTermDays: null,
  clientType: null,
  eInvoiceFormat: null,
  salutation: null,
  notes: null,
  active: true,
};
const row = (id: string, p: Partial<AddressFields>) => ({ ...base, ...p, id });

describe('2.3 Dublettenbereinigung', () => {
  it('Namen ohne Rechtsform, Umlaute und Satzzeichen vergleichen', () => {
    expect(normalizeName('Müller Bau GmbH & Co. KG')).toBe('mueller bau');
    expect(normalizeName('MÜLLER-BAU gmbh')).toBe('mueller bau');
    expect(normalizeName('Förderverein Schule e.V.')).toBe('foerderverein schule');
    expect(normalizeName('Schmidt & Partner')).toBe('schmidt und partner');
  });

  it('Gründe: gleicher Name, ähnlicher Name am gleichen Ort, USt-IdNr., E-Mail, Telefon', () => {
    expect(duplicateReasons(row('a', { name: 'Stadt Leipzig' }), row('b', { name: 'Stadt  Leipzig.' }))).toEqual(['name']);
    expect(duplicateReasons(row('a', { name: 'Ingenieurbüro Weber', postalCode: '04109' }), row('b', { name: 'Ingenieurburo Weber', postalCode: '04109' }))).toEqual(['similar_name']);
    // ähnlicher Name ohne gemeinsamen Ort ist keine Dublette
    expect(duplicateReasons(row('a', { name: 'Ingenieurbüro Weber', postalCode: '04109' }), row('b', { name: 'Ingenieurburo Weber', postalCode: '10115' }))).toEqual([]);
    expect(duplicateReasons(row('a', { name: 'A', vatId: 'DE 123 456 789' }), row('b', { name: 'B', vatId: 'de123456789' }))).toEqual(['vat_id']);
    expect(duplicateReasons(row('a', { name: 'A', email: 'Info@x.de ' }), row('b', { name: 'B', email: 'info@x.de' }))).toEqual(['email']);
    expect(duplicateReasons(row('a', { name: 'A', phone: '+49 341 123456' }), row('b', { name: 'B', phone: '0341/123456' }))).toEqual(['phone']);
  });

  it('Paare zu Gruppen verbinden, ignorierte Paare auslassen', () => {
    const rows = [row('1', { name: 'Alpha GmbH', email: 'a@x.de' }), row('2', { name: 'Alpha AG' }), row('3', { name: 'Beta', email: 'a@x.de' }), row('4', { name: 'Gamma' })];
    const groups = duplicateGroups(rows);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.ids).toEqual(['1', '2', '3']);
    expect(duplicateGroups(rows, new Set([pairKey('1', '2'), pairKey('3', '1')]))).toEqual([]);
  });

  it('Zusammenführen: Hauptadresse gewinnt, leere Felder aus der Dublette, Rollen vereinigt', () => {
    const merged = mergeAddressFields(
      { ...base, street: 'Hauptstr. 1', roles: ['participant'], paymentTermDays: 30, notes: 'alt' },
      [{ ...base, street: 'Nebenweg 2', city: 'Leipzig', roles: ['client'], paymentTermDays: 14, notes: 'zweite', active: false }],
    );
    expect(merged).toMatchObject({ street: 'Hauptstr. 1', city: 'Leipzig', roles: ['client', 'participant'], paymentTermDays: 30, notes: 'alt\nzweite', active: true });
  });
});

describe('2.3 Import und Export', () => {
  it('CSV mit Anführungszeichen, Semikolon in Zellen und BOM lesen', () => {
    expect(parseCsv('\ufeffa;b\r\n"x;y";"he said ""hi"""\n\n')).toEqual([
      ['a', 'b'],
      ['x;y', 'he said "hi"'],
    ]);
    expect(parseCsv('a,b\n1,2')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });

  it('Export und Import ergeben dieselben Adressen', () => {
    const a: AddressFields = { ...base, name: 'Bau; und Partner', street: 'Ring 3', city: 'Leipzig', roles: ['client', 'subcontractor'], paymentTermDays: 21, clientType: 'public', eInvoiceFormat: 'xrechnung', notes: 'Zeile 1\nZeile 2' };
    const p = { ...base, kind: 'person' as const, name: 'Erika Muster', active: false };
    const csv = addressesToCsv([a, p]);
    expect(csv.split('\r\n')[0]).toContain('Name;Name 2;Art;Straße;PLZ;Ort;Land');
    const back = parseAddressCsv(csv);
    expect(back.errors).toEqual([]);
    expect(back.unmapped).toEqual([]);
    expect(back.rows.map((r) => r.address)).toEqual([a, p]);
  });

  it('Kopfzeilen-Alternativen, Vorgabe-Rolle und Fehler je Zeile', () => {
    const res = parseAddressCsv('Firma;Strasse;Postleitzahl;Stadt;Email;Zahlungsziel;Extra\nAlpha;Weg 1;04109;Leipzig;a@x.de;30;x\n;;;;;;\nBeta;;;;;400;\n', { roles: ['client'] });
    expect(res.unmapped).toEqual(['Extra']);
    expect(res.rows).toHaveLength(1);
    expect(res.rows[0]!.address).toMatchObject({ name: 'Alpha', street: 'Weg 1', postalCode: '04109', city: 'Leipzig', email: 'a@x.de', paymentTermDays: 30, roles: ['client'], country: 'DE' });
    expect(res.errors).toEqual([{ line: 3, message: 'Zahlungsziel „400“: ganze Tage 0–365' }]);
    expect(parseAddressCsv('Ort\nLeipzig').errors[0]!.message).toContain('Name');
  });
});
