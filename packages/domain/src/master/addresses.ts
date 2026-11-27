/**
 * 2.3 Adressdatenbank (Spec-Update 25.11.2026, Stufe 4a): Rollen je Projekt, Dublettensuche und Zusammenführen,
 * CSV-Import und -Export. Reine Funktionen ohne I/O.
 */

/* Rollen ------------------------------------------------------------------------------------------- */

export const ADDRESS_ROLES = ['client', 'participant', 'subcontractor'] as const;
export type AddressRole = (typeof ADDRESS_ROLES)[number];
export const ADDRESS_ROLE_LABELS: Record<AddressRole, string> = { client: 'Auftraggeber', participant: 'Projektbeteiligter', subcontractor: 'Nachunternehmer' };

/** Rollen einer Adresse in einem Projekt; der Auftraggeber selbst steht am Projekt (`project.client_address_id`). */
export const PROJECT_ADDRESS_ROLES = ['invoice_recipient', 'site_manager', 'design_author', 'project_management', 'specialist_planner', 'other'] as const;
export type ProjectAddressRole = (typeof PROJECT_ADDRESS_ROLES)[number];
export const PROJECT_ADDRESS_ROLE_LABELS: Record<ProjectAddressRole, string> = {
  invoice_recipient: 'Rechnungsempfänger',
  site_manager: 'Bauleiter',
  design_author: 'Entwurfsverfasser',
  project_management: 'Projektsteuerer',
  specialist_planner: 'Fachplaner',
  other: 'sonstige',
};

/** Adressrolle, die eine Projektrolle an der Adresse voraussetzt (wird beim Zuordnen ergänzt). */
export function addressRoleFor(role: ProjectAddressRole): AddressRole {
  return role === 'invoice_recipient' ? 'client' : 'participant';
}

/* Adressfelder ------------------------------------------------------------------------------------- */

export interface AddressFields {
  kind: 'company' | 'person';
  name: string;
  name2: string | null;
  street: string | null;
  postalCode: string | null;
  city: string | null;
  country: string;
  email: string | null;
  phone: string | null;
  website: string | null;
  vatId: string | null;
  roles: AddressRole[];
  paymentTermDays: number | null;
  clientType: 'private' | 'commercial' | 'public' | null;
  eInvoiceFormat: 'pdf' | 'xrechnung' | 'zugferd' | null;
  salutation: string | null;
  notes: string | null;
  active: boolean;
}

export interface AddressRow extends AddressFields {
  id: string;
}

/* Dubletten ---------------------------------------------------------------------------------------- */

const LEGAL_FORMS = new Set([
  'gmbh', 'mbh', 'ag', 'kg', 'ohg', 'gbr', 'ug', 'haftungsbeschrankt', 'ev', 'eg', 'kgaa', 'se', 'co', 'cokg', 'partg', 'partgmbb', 'mbb', 'inh', 'ek', 'ekfr', 'gmbhcokg',
]);

/** Name für den Vergleich: klein, Umlaute ausgeschrieben, ohne Satzzeichen und Rechtsform, „&“ = „und“. */
export function normalizeName(name: string): string {
  const s = name
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/&\s*co\b\.?/g, ' co ')
    .replace(/\be\.\s?v\b\.?/g, ' ev ')
    .replace(/\be\.\s?k\b\.?/g, ' ek ')
    .replace(/&|\+/g, ' und ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  return s
    .split(' ')
    .filter((w) => w && !LEGAL_FORMS.has(w))
    .join(' ');
}

const compact = (v: string | null | undefined) => (v ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const digits = (v: string | null | undefined) => {
  let d = (v ?? '').replace(/[^0-9+]/g, '');
  if (d.startsWith('+49')) d = '0' + d.slice(3);
  else if (d.startsWith('0049')) d = '0' + d.slice(4);
  return d.replace(/\+/g, '');
};

/** Ähnlichkeit zweier Zeichenketten 0…1 (Levenshtein, normiert auf die längere). */
export function similarity(a: string, b: string): number {
  if (a === b) return 1;
  if (!a.length || !b.length) return 0;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return 1 - prev[b.length]! / Math.max(a.length, b.length);
}

export type DuplicateReason = 'name' | 'similar_name' | 'vat_id' | 'email' | 'phone';
export const DUPLICATE_REASON_LABELS: Record<DuplicateReason, string> = {
  name: 'gleicher Name',
  similar_name: 'ähnlicher Name, gleicher Ort',
  vat_id: 'gleiche USt-IdNr.',
  email: 'gleiche E-Mail',
  phone: 'gleiche Telefonnummer',
};

export interface DuplicateGroup {
  ids: string[];
  pairs: { a: string; b: string; reasons: DuplicateReason[] }[];
}

type DupInput = Pick<AddressRow, 'id' | 'name' | 'postalCode' | 'city' | 'vatId' | 'email' | 'phone'>;

/** Gründe, warum zwei Adressen dieselbe sein könnten (leer = keine Dublette). */
export function duplicateReasons(a: DupInput, b: DupInput): DuplicateReason[] {
  const out: DuplicateReason[] = [];
  const na = normalizeName(a.name);
  const nb = normalizeName(b.name);
  if (na && na === nb) out.push('name');
  else if (na && nb) {
    const samePlace = (!!a.postalCode && compact(a.postalCode) === compact(b.postalCode)) || (!!a.city && compact(a.city) === compact(b.city));
    if (samePlace && similarity(na, nb) >= 0.8) out.push('similar_name');
  }
  if (a.vatId && compact(a.vatId).length >= 5 && compact(a.vatId) === compact(b.vatId)) out.push('vat_id');
  if (a.email && a.email.trim().toLowerCase() === (b.email ?? '').trim().toLowerCase()) out.push('email');
  const pa = digits(a.phone);
  if (pa.length >= 6 && pa === digits(b.phone)) out.push('phone');
  return out;
}

/** Dublettengruppen (verbundene Paare), größte zuerst; `ignored` = als „keine Dublette“ markierte Paare „a:b“. */
export function duplicateGroups(rows: readonly DupInput[], ignored: ReadonlySet<string> = new Set()): DuplicateGroup[] {
  const parent = new Map(rows.map((r) => [r.id, r.id]));
  const find = (x: string): string => {
    let p = parent.get(x)!;
    while (p !== parent.get(p)) p = parent.get(p)!;
    parent.set(x, p);
    return p;
  };
  const pairs: DuplicateGroup['pairs'] = [];
  for (let i = 0; i < rows.length; i++) {
    for (let j = i + 1; j < rows.length; j++) {
      const a = rows[i]!;
      const b = rows[j]!;
      if (ignored.has(pairKey(a.id, b.id))) continue;
      const reasons = duplicateReasons(a, b);
      if (!reasons.length) continue;
      pairs.push({ a: a.id, b: b.id, reasons });
      parent.set(find(a.id), find(b.id));
    }
  }
  const groups = new Map<string, DuplicateGroup>();
  for (const p of pairs) {
    const root = find(p.a);
    const g = groups.get(root) ?? { ids: [], pairs: [] };
    for (const id of [p.a, p.b]) if (!g.ids.includes(id)) g.ids.push(id);
    g.pairs.push(p);
    groups.set(root, g);
  }
  const order = new Map(rows.map((r, i) => [r.id, i]));
  return [...groups.values()]
    .map((g) => ({ ...g, ids: g.ids.sort((x, y) => order.get(x)! - order.get(y)!) }))
    .sort((x, y) => y.ids.length - x.ids.length || order.get(x.ids[0]!)! - order.get(y.ids[0]!)!);
}

export const pairKey = (a: string, b: string) => (a < b ? `${a}:${b}` : `${b}:${a}`);

/**
 * Zusammenführen: Die Hauptadresse behält ihre Werte; leere Felder füllt die erste Dublette, die einen Wert hat.
 * Rollen werden vereinigt, Bemerkungen angehängt, aktiv bleibt sie, wenn eine der Adressen aktiv ist.
 */
export function mergeAddressFields(master: AddressFields, others: readonly AddressFields[]): AddressFields {
  const out: AddressFields = { ...master, roles: [...master.roles] };
  const fill = ['name2', 'street', 'postalCode', 'city', 'email', 'phone', 'website', 'vatId', 'paymentTermDays', 'clientType', 'eInvoiceFormat', 'salutation'] as const;
  for (const o of others) {
    for (const k of fill) if (out[k] === null || out[k] === '') (out as unknown as Record<string, unknown>)[k] = o[k];
    for (const r of o.roles) if (!out.roles.includes(r)) out.roles.push(r);
    if (o.notes && o.notes.trim() && !(out.notes ?? '').includes(o.notes.trim())) out.notes = [out.notes, o.notes.trim()].filter(Boolean).join('\n');
    out.active = out.active || o.active;
  }
  out.roles = ADDRESS_ROLES.filter((r) => out.roles.includes(r));
  return out;
}

/* CSV ---------------------------------------------------------------------------------------------- */

const CLIENT_TYPE_TEXT = { private: 'privat', commercial: 'gewerblich', public: 'öffentlich' } as const;
const E_INVOICE_TEXT = { pdf: 'PDF', xrechnung: 'XRechnung', zugferd: 'ZUGFeRD' } as const;
const KIND_TEXT = { company: 'Firma', person: 'Person' } as const;

type CsvKey = keyof AddressFields;
/** Spalten von Export und Import; `aliases` = weitere erkannte Kopfzeilen beim Import (klein, ohne Satzzeichen). */
export const ADDRESS_CSV_COLUMNS: readonly { key: CsvKey; header: string; aliases: string[] }[] = [
  { key: 'name', header: 'Name', aliases: ['name1', 'firma', 'firmenname', 'nachname'] },
  { key: 'name2', header: 'Name 2', aliases: ['zusatz', 'namenszusatz', 'abteilung'] },
  { key: 'kind', header: 'Art', aliases: ['typ'] },
  { key: 'street', header: 'Straße', aliases: ['strasse', 'str', 'anschrift', 'adresse'] },
  { key: 'postalCode', header: 'PLZ', aliases: ['postleitzahl'] },
  { key: 'city', header: 'Ort', aliases: ['stadt'] },
  { key: 'country', header: 'Land', aliases: ['laenderkennzeichen', 'country'] },
  { key: 'email', header: 'E-Mail', aliases: ['email', 'mail'] },
  { key: 'phone', header: 'Telefon', aliases: ['tel', 'telefonnummer'] },
  { key: 'website', header: 'Website', aliases: ['internet', 'homepage', 'web'] },
  { key: 'vatId', header: 'USt-IdNr.', aliases: ['ustidnr', 'ustid', 'umsatzsteuerid'] },
  { key: 'roles', header: 'Rollen', aliases: ['rolle'] },
  { key: 'paymentTermDays', header: 'Zahlungsziel (Tage)', aliases: ['zahlungsziel', 'zahlungszieltage'] },
  { key: 'clientType', header: 'Auftraggeberart', aliases: [] },
  { key: 'eInvoiceFormat', header: 'Rechnungsformat', aliases: ['erechnung', 'format'] },
  { key: 'salutation', header: 'Anrede', aliases: ['briefanrede'] },
  { key: 'notes', header: 'Bemerkung', aliases: ['bemerkungen', 'notiz', 'notizen'] },
  { key: 'active', header: 'Aktiv', aliases: [] },
];

const headerKey = (h: string) =>
  h
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .replace(/[^a-z0-9]/g, '');

function csvCell(v: string): string {
  return /[";\r\n]/.test(v) || /^\s|\s$/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

/** Export: Semikolon, Kopfzeile, CRLF (Excel-tauglich; der Download stellt das UTF-8-BOM voran). */
export function addressesToCsv(rows: readonly AddressFields[]): string {
  const cell = (r: AddressFields, k: CsvKey): string => {
    const v = r[k];
    if (k === 'roles') return r.roles.map((x) => ADDRESS_ROLE_LABELS[x]).join(', ');
    if (k === 'kind') return KIND_TEXT[r.kind];
    if (k === 'clientType') return r.clientType ? CLIENT_TYPE_TEXT[r.clientType] : '';
    if (k === 'eInvoiceFormat') return r.eInvoiceFormat ? E_INVOICE_TEXT[r.eInvoiceFormat] : '';
    if (k === 'active') return r.active ? 'ja' : 'nein';
    return v === null || v === undefined ? '' : String(v);
  };
  const lines = [ADDRESS_CSV_COLUMNS.map((c) => csvCell(c.header)).join(';'), ...rows.map((r) => ADDRESS_CSV_COLUMNS.map((c) => csvCell(cell(r, c.key))).join(';'))];
  return lines.join('\r\n') + '\r\n';
}

/** CSV lesen (RFC 4180 mit Semikolon, Komma oder Tab; Trennzeichen aus der Kopfzeile), BOM wird entfernt. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, '');
  const firstLine = src.split(/\r?\n/, 1)[0] ?? '';
  const delim = [';', '\t', ','].map((d) => ({ d, n: firstLine.split(d).length })).sort((a, b) => b.n - a.n)[0]!.d;
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === delim) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

export interface AddressImportResult {
  rows: { line: number; address: AddressFields }[];
  errors: { line: number; message: string }[];
  /** erkannte Spalten (Kopfzeile → Feld) und nicht zugeordnete Kopfzeilen */
  mapped: { header: string; key: CsvKey }[];
  unmapped: string[];
}

const pick = <T extends string>(labels: Record<T, string>, v: string): T | undefined => {
  const k = headerKey(v);
  return (Object.keys(labels) as T[]).find((x) => headerKey(labels[x]) === k || headerKey(x) === k);
};

/** Import: Kopfzeile Pflicht (Spaltennamen wie im Export oder gängige Alternativen); Name ist Pflichtfeld. */
export function parseAddressCsv(text: string, defaults: { roles?: AddressRole[] } = {}): AddressImportResult {
  const table = parseCsv(text);
  const result: AddressImportResult = { rows: [], errors: [], mapped: [], unmapped: [] };
  if (table.length === 0) {
    result.errors.push({ line: 1, message: 'Die Datei ist leer.' });
    return result;
  }
  const header = table[0]!;
  const keys: (CsvKey | null)[] = header.map((h) => {
    const hk = headerKey(h);
    const col = ADDRESS_CSV_COLUMNS.find((c) => headerKey(c.header) === hk || c.aliases.includes(hk));
    return col?.key ?? null;
  });
  header.forEach((h, i) => {
    const k = keys[i];
    if (k && !result.mapped.some((m) => m.key === k)) result.mapped.push({ header: h, key: k });
    else if (h.trim()) result.unmapped.push(h);
  });
  if (!keys.includes('name')) {
    result.errors.push({ line: 1, message: 'Spalte „Name“ fehlt in der Kopfzeile.' });
    return result;
  }
  for (let r = 1; r < table.length; r++) {
    const line = r + 1;
    const cells = table[r]!;
    const get = (k: CsvKey) => {
      const i = keys.indexOf(k);
      const v = i >= 0 ? (cells[i] ?? '').trim() : '';
      return v === '' ? null : v;
    };
    const errs: string[] = [];
    const name = get('name');
    if (!name) errs.push('Name fehlt');
    const kindText = get('kind');
    const kind = kindText ? pick(KIND_TEXT, kindText) : 'company';
    if (!kind) errs.push(`Art „${kindText}“ unbekannt (Firma/Person)`);
    const countryText = get('country');
    const country = (countryText ?? 'DE').toUpperCase();
    if (!/^[A-Z]{2}$/.test(country)) errs.push(`Land „${countryText}“: bitte Länderkürzel mit zwei Buchstaben (z. B. DE)`);
    const rolesText = get('roles');
    const roles: AddressRole[] = [];
    if (rolesText) {
      for (const part of rolesText.split(/[,/|]/).map((x) => x.trim()).filter(Boolean)) {
        const role = pick(ADDRESS_ROLE_LABELS, part);
        if (role) {
          if (!roles.includes(role)) roles.push(role);
        } else errs.push(`Rolle „${part}“ unbekannt`);
      }
    } else roles.push(...(defaults.roles ?? []));
    const termText = get('paymentTermDays');
    const term = termText === null ? null : Number(termText);
    if (term !== null && (!Number.isInteger(term) || term < 0 || term > 365)) errs.push(`Zahlungsziel „${termText}“: ganze Tage 0–365`);
    const ctText = get('clientType');
    const clientType = ctText ? pick(CLIENT_TYPE_TEXT, ctText) : null;
    if (ctText && !clientType) errs.push(`Auftraggeberart „${ctText}“ unbekannt (privat/gewerblich/öffentlich)`);
    const efText = get('eInvoiceFormat');
    const eInvoiceFormat = efText ? pick(E_INVOICE_TEXT, efText) : null;
    if (efText && !eInvoiceFormat) errs.push(`Rechnungsformat „${efText}“ unbekannt (PDF/XRechnung/ZUGFeRD)`);
    const activeText = get('active');
    const active = activeText === null ? true : !['nein', 'n', '0', 'false', 'inaktiv'].includes(activeText.toLowerCase());
    for (const [k, max] of [['name', 200], ['name2', 200], ['email', 200], ['website', 200], ['phone', 50], ['vatId', 30], ['postalCode', 20], ['street', 200], ['city', 200]] as const) {
      const v = get(k);
      if (v && v.length > max) errs.push(`${ADDRESS_CSV_COLUMNS.find((c) => c.key === k)!.header} länger als ${max} Zeichen`);
    }
    if (errs.length) {
      result.errors.push({ line, message: errs.join('; ') });
      continue;
    }
    result.rows.push({
      line,
      address: {
        kind: kind!,
        name: name!,
        name2: get('name2'),
        street: get('street'),
        postalCode: get('postalCode'),
        city: get('city'),
        country,
        email: get('email'),
        phone: get('phone'),
        website: get('website'),
        vatId: get('vatId'),
        roles: ADDRESS_ROLES.filter((x) => roles.includes(x)),
        paymentTermDays: term,
        clientType: clientType ?? null,
        eInvoiceFormat: eInvoiceFormat ?? null,
        salutation: get('salutation'),
        notes: get('notes'),
        active,
      },
    });
  }
  return result;
}
