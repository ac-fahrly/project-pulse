/**
 * Demo Quartalsplan (Erweiterung 26.11.2026): Wochenaufgaben Q4 2026 für Team Hochbau, Städtebau und Leipzig –
 * freigegebene Aufgaben in vergangenen Wochen, eine offene Aufgabe aus KW 47 (wandert beim ersten Lesen weiter und
 * erzeugt einen Vermerk), eine Fertigmeldung für den Projektleiter von 2026-002 und Planungen bis KW 51.
 */
import { eq } from 'drizzle-orm';
import type { Tx } from '../client';
import { employee, phase, project, taskPlanItem } from '../schema/index';

type Row = [week: string, shortcode: string, text: string, project: string | null, phaseCode: string | null, pct: number, status?: 'open' | 'submitted' | 'approved'];

const KW46 = '2026-11-09';
const KW47 = '2026-11-16';
const KW48 = '2026-11-23';
const KW49 = '2026-11-30';
const KW50 = '2026-12-07';
const KW51 = '2026-12-14';

const ROWS: Row[] = [
  [KW46, 'TW', 'Planprüfung und EB-Kosten', '2026-001', 'LP5', 100, 'approved'],
  [KW46, 'FK', 'Baubeschreibung und LV', '2026-001', 'LP5', 100, 'approved'],
  [KW46, 'JN', 'Abstimmungstermin LPH 4 mit Bauherr', '2026-002', 'LP4', 100, 'approved'],
  [KW47, 'TW', 'Stand checken Team Hochbau', null, null, 100, 'approved'],
  [KW47, 'FK', 'Durchbiegung im Zustand 2 nachweisen', '2026-002', 'LP4', 60],
  [KW47, 'LB', 'Abgabe Baulogistik und Abbruchplanung', '2026-001', 'LP5', 100, 'approved'],
  [KW48, 'TW', 'Kostenberechnung mit ErJ', '2026-001', 'LP5', 40],
  [KW48, 'TW', 'LPH 3 Abgabe', '2026-001', null, 20],
  [KW48, 'FK', 'Bewehrungsplan Tiefgarage', '2026-002', 'LP5', 100, 'submitted'],
  [KW48, 'JN', 'Brandschutz abstimmen', '2026-002', 'LP4', 50],
  [KW48, 'JN', 'Bauantrag Unterlagen zusammenstellen', '2026-002', 'LP4', 30],
  [KW48, 'AS', 'Rahmenplan Abgabe Stadt', null, null, 80],
  [KW48, 'PR', 'Bestandsaufnahme Quartier', null, null, 10],
  [KW48, 'SK', 'Prüfanmerkungen SuJ einarbeiten', '2026-004', null, 50],
  [KW48, 'MZ', 'Modellierung DL Revit', '2026-004', null, 70],
  [KW49, 'TW', 'Ausschreibung Stahlpodest', '2026-001', 'LP6', 0],
  [KW49, 'FK', 'Kostenberechnung für SiAs', '2026-001', 'LP5', 0],
  [KW49, 'JN', 'Abgabe Entwässerungsplanung', '2026-002', 'LP5', 0],
  [KW49, 'LB', 'Detailplanung Fassade abstimmen', '2026-001', 'LP5', 0],
  [KW49, 'SK', 'Präsentation für die Fachplaner', '2026-004', null, 0],
  [KW50, 'TW', 'Vertrag Nachtrag N01 abstimmen', '2026-002', null, 0],
  [KW50, 'FK', 'Werkplanung Treppenhaus', '2026-001', 'LP5', 0],
  [KW50, 'JN', 'Protokolle und Bauzeitenplan', '2026-002', 'LP5', 0],
  [KW51, 'TW', 'Jahresgespräche Team vorbereiten', null, null, 0],
  [KW51, 'JN', 'LPH 5 Abgabe Teil 1', '2026-002', 'LP5', 0],
];

export async function seedTaskPlan(tx: Tx, tenantId: string): Promise<void> {
  const [emps, projects, phases] = [
    await tx.select({ id: employee.id, shortcode: employee.shortcode }).from(employee).where(eq(employee.tenantId, tenantId)),
    await tx.select({ id: project.id, number: project.number }).from(project).where(eq(project.tenantId, tenantId)),
    await tx.select({ id: phase.id, projectId: phase.projectId, code: phase.code }).from(phase).where(eq(phase.tenantId, tenantId)),
  ];
  const values = ROWS.flatMap(([week, sc, text, number, code, pct, status = 'open'], i) => {
    const emp = emps.find((e) => e.shortcode === sc);
    const proj = number ? projects.find((p) => p.number === number) : undefined;
    if (!emp || (number && !proj)) return [];
    const ph = proj && code ? phases.find((x) => x.projectId === proj.id && x.code === code) : undefined;
    return [
      {
        tenantId,
        employeeId: emp.id,
        week,
        originWeek: week,
        text,
        projectId: proj?.id ?? null,
        phaseId: ph?.id ?? null,
        progressPct: pct,
        status,
        previousPct: status === 'submitted' ? 50 : null,
        submittedAt: status === 'submitted' ? new Date('2026-11-25T15:00:00Z') : null,
        decidedAt: status === 'approved' ? new Date(`${week}T16:00:00Z`) : null,
        sort: i,
      },
    ];
  });
  if (values.length) await tx.insert(taskPlanItem).values(values);
}
