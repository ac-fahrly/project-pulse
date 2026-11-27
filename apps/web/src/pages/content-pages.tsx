import { useQuery } from '@tanstack/react-query';
import { Link, useRouterState } from '@tanstack/react-router';
import { ConstructionIcon } from 'lucide-react';
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, Kbd } from '@/components/ui/basics';
import { Button } from '@/components/ui/button';
import { q } from '@/lib/queries';
import { PageBody } from './page-body';
import { findItem, visibleGroups } from '@/lib/navigation';
import { enabledModules } from '@/lib/modules';
import { useMe } from '@/lib/session';
import { disabledPermissions, type PermissionCode } from '@pulse/domain';
import { AssignRoleButton, EndAssignmentButton } from './einstellungen/rollen-zuweisen';
import { today } from '@/lib/format';


function ErrorNote({ error }: { error: unknown }) {
  return <p className="text-sm text-destructive">{error instanceof Error ? error.message : 'Fehler beim Laden.'}</p>;
}

/** Startseite – wird mit Phase 6 zum Dashboard (9.1). */
export function OverviewPage() {
  const me = useMe();
  const org = useQuery({ ...q.org, enabled: me.permissions.includes('org.view') });
  const tenant = me.tenants.find((t) => t.id === me.activeTenantId);
  const teams = org.data?.orgUnits.flatMap((u) => u.teams) ?? [];
  const groups = visibleGroups(me.permissions, enabledModules(me));

  return (
    <PageBody>
      <div className="space-y-1">
        <h2 className="text-xl font-semibold tracking-tight">Guten Tag, {me.user.displayName.split(' ')[0]}</h2>
        <p className="text-sm text-muted-foreground">
          {tenant?.name}
          {tenant?.isDemo && ' · Demo-Mandant'} · Stichtag <span className="num">{new Date(me.today).toLocaleDateString('de-DE')}</span>
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <Card>
          <CardHeader className="pb-1">
            <CardDescription>Organisationseinheiten</CardDescription>
          </CardHeader>
          <CardContent>
            <span className="num text-2xl font-semibold">{org.data?.orgUnits.length ?? '–'}</span>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-1">
            <CardDescription>Teams</CardDescription>
          </CardHeader>
          <CardContent>
            <span className="num text-2xl font-semibold">{org.data ? teams.length : '–'}</span>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-1">
            <CardDescription>Ihre Rechte</CardDescription>
          </CardHeader>
          <CardContent>
            <span className="num text-2xl font-semibold">{me.permissions.length}</span>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Bereiche</CardTitle>
          <CardDescription>
            Was Sie sehen, richtet sich nach Ihren Rollen. Mit <Kbd>⌘K</Kbd> springen Sie direkt zu jeder Seite.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {groups.map((g) => (
            <div key={g.id} className="rounded-md border p-3">
              <div className="mb-2 flex items-center gap-2 text-sm font-medium">
                <g.icon className="size-4 text-primary" />
                {g.title}
              </div>
              <ul className="space-y-1 text-sm">
                {g.items.map((i) => (
                  <li key={i.id}>
                    <Link to={i.path} className="text-muted-foreground hover:text-foreground hover:underline">
                      {i.title}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </CardContent>
      </Card>
    </PageBody>
  );
}

/** 1.4 Rollen und Rechte – in Phase 1 lesend. */
export function RolesPage() {
  const roles = useQuery(q.roles);
  // MVP-Zuschnitt: Rechte abgeschalteter Module gelten nicht und werden nicht angezeigt
  const off = disabledPermissions(enabledModules(useMe()));
  if (roles.error) return <PageBody><ErrorNote error={roles.error} /></PageBody>;

  return (
    <PageBody>
      <p className="text-sm text-muted-foreground">
        Ein Rollenmodell für alle Rechte (Kap. 1.4): Eine Rolle bündelt Einzelrechte und gilt für einen Geltungsbereich.
        Projektleiter- und Teamleiter-Rechte ergeben sich zusätzlich automatisch aus den Zuordnungen (Organisation, Projekte).
      </p>
      <div className="grid gap-4 lg:grid-cols-2">
        {roles.data?.roles.map((r) => (
          <Card key={r.id}>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                {r.name}
                {r.systemKey && <Badge variant="muted">vorbelegt</Badge>}
              </CardTitle>
              <CardDescription>Geltungsbereich: {r.defaultScope}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex flex-wrap gap-1.5">
                {r.permissions.filter((p) => !off.has(p.code as PermissionCode)).map((p) => (
                  <Badge key={p.code} variant="outline" title={p.code}>
                    {p.label}
                  </Badge>
                ))}
              </div>
              <div>
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <h4 className="text-xs font-medium text-muted-foreground">Zugewiesen</h4>
                  <AssignRoleButton roleId={r.id} roleName={r.name} />
                </div>
                {r.assignments.length === 0 ? (
                  <p className="text-sm text-muted-foreground">—</p>
                ) : (
                  <ul className="divide-y rounded-md border text-sm">
                    {r.assignments.map((a) => (
                      <li key={a.id} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 px-3 py-2">
                        <span className="flex-1 font-medium">{a.user}</span>
                        <span className="text-muted-foreground">
                          {a.scope}
                          {a.scopeName && `: ${a.scopeName}`}
                        </span>
                        <span className="num text-xs text-muted-foreground">
                          ab {new Date(a.validFrom).toLocaleDateString('de-DE')}
                          {a.validTo && ` bis ${new Date(a.validTo).toLocaleDateString('de-DE')}`}
                        </span>
                        {(a.validTo === null || a.validTo >= today()) && <EndAssignmentButton assignmentId={a.id} label={`${r.name}: ${a.user}`} />}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
    </PageBody>
  );
}

/** Platzhalter für Bereiche späterer Phasen. */
export function PlaceholderPage() {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const item = findItem(pathname);
  return (
    <PageBody>
      <Card className="mx-auto max-w-lg">
        <CardHeader className="items-center text-center">
          <ConstructionIcon className="size-8 text-muted-foreground" />
          <CardTitle>{item?.title}</CardTitle>
          <CardDescription>
            Dieser Bereich folgt in Phase {item?.phase} (Kap. {item?.chapter}).
          </CardDescription>
        </CardHeader>
      </Card>
    </PageBody>
  );
}

/** MVP-Zuschnitt: Seite eines abgeschalteten Moduls (direkt aufgerufen oder per Lesezeichen). */
export function ModuleDisabledPage() {
  return (
    <PageBody>
      <Card className="mx-auto max-w-lg">
        <CardHeader className="items-center text-center">
          <CardTitle>Nicht verfügbar</CardTitle>
          <CardDescription>Dieser Bereich ist in dieser Version von ProjectPulse nicht enthalten.</CardDescription>
        </CardHeader>
        <CardContent className="flex justify-center">
          <Button asChild variant="outline">
            <Link to="/">Zur Übersicht</Link>
          </Button>
        </CardContent>
      </Card>
    </PageBody>
  );
}

export function NotFoundPage() {
  return (
    <PageBody>
      <Card className="mx-auto max-w-lg">
        <CardHeader className="items-center text-center">
          <CardTitle>Seite nicht gefunden</CardTitle>
          <CardDescription>Die Adresse gibt es nicht oder nicht mehr.</CardDescription>
        </CardHeader>
        <CardContent className="flex justify-center">
          <Button asChild variant="outline">
            <Link to="/">Zur Übersicht</Link>
          </Button>
        </CardContent>
      </Card>
    </PageBody>
  );
}
