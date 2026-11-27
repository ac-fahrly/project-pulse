import { QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { ApiError, IS_DEMO } from '@/lib/api';
import { meQuery } from '@/lib/session';
import { applyTheme, storedTheme } from '@/lib/theme';
import { createAppRouter } from './router';
import './index.css';

applyTheme(storedTheme());

const queryClient: QueryClient = new QueryClient({
  defaultOptions: { queries: { retry: (count, err) => !(err instanceof ApiError && err.status < 500) && count < 2 } },
  queryCache: new QueryCache({
    // Sitzung abgelaufen (automatische Abmeldung 11.4) → zurück zur Anmeldung
    onError: (err) => {
      if (err instanceof ApiError && err.status === 401) {
        queryClient.setQueryData(meQuery.queryKey, null);
        void router.navigate({ to: '/anmelden', search: { redirect: window.location.pathname } });
      }
    },
  }),
});
const router = createAppRouter(queryClient);

/** Hinweis in der Demo-Datei: Stand der Daten, nur Ansicht */
function DemoBanner() {
  const d = window.__PULSE_DEMO__;
  const at = d ? new Date(d.generatedAt).toLocaleDateString('de-DE') : '';
  return (
    <div className="pointer-events-none fixed right-3 bottom-3 z-50 rounded-md border bg-card/95 px-3 py-1.5 text-xs text-muted-foreground shadow-sm print:hidden">
      Demo-Version · Stand {at} · angemeldet als {d?.user ?? '—'} · nur Ansicht
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
      {IS_DEMO && <DemoBanner />}
    </QueryClientProvider>
  </StrictMode>,
);
