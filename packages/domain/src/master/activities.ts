/**
 * Tätigkeitslisten (2.4) werden vererbt: global (Mandant) → Organisationseinheit → Projekt.
 * Jede Ebene kann Tätigkeiten der oberen ausblenden und eigene ergänzen.
 */
export interface ActivityRow {
  id: string;
  name: string;
  /** gesetzt = diese Zeile blendet eine geerbte Tätigkeit aus */
  hidesActivityId: string | null;
  active: boolean;
}

/** Ebenen von oben nach unten: [global, OE-Wurzel, …, OE, Projekt]. */
export function effectiveActivities(levels: readonly (readonly ActivityRow[])[]): { id: string; name: string }[] {
  let current: { id: string; name: string }[] = [];
  for (const level of levels) {
    const hidden = new Set(level.filter((r) => r.active && r.hidesActivityId).map((r) => r.hidesActivityId!));
    current = current.filter((a) => !hidden.has(a.id));
    for (const r of level) {
      if (r.active && !r.hidesActivityId) current.push({ id: r.id, name: r.name });
    }
  }
  return current.sort((a, b) => a.name.localeCompare(b.name, 'de'));
}
