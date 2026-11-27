import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef } from 'react';
import { api, ApiError, type AuthConfig, type Me, type Preferences } from './api';
import { applyTheme } from './theme';

/** Angemeldeter Nutzer oder null (nicht angemeldet / Sitzung abgelaufen). */
export const meQuery = queryOptions({
  queryKey: ['me'],
  queryFn: async (): Promise<Me | null> => {
    try {
      const me = await api<Me>('/me');
      applyTheme(me.preferences.theme);
      return me;
    } catch (e) {
      if (e instanceof ApiError && (e.status === 401 || e.status === 409)) return null;
      throw e;
    }
  },
  staleTime: 60_000,
});

export const authConfigQuery = queryOptions({
  queryKey: ['auth-config'],
  queryFn: () => api<AuthConfig>('/auth/config'),
  staleTime: Infinity,
});

export function useMe(): Me {
  const { data } = useQuery(meQuery);
  if (!data) throw new Error('useMe() außerhalb des angemeldeten Bereichs');
  return data;
}

export function useLogin() {
  const qc = useQueryClient();
  return useMutation({
    // Dev-Login (Kürzelauswahl) oder Passwort-Anmeldung mit Kennung (Kürzel oder E-Mail)
    mutationFn: (body: { shortcode: string; password: string } | { login: string; password: string }) =>
      api('shortcode' in body ? '/auth/dev-login' : '/auth/login', { method: 'POST', body }),
    onSuccess: async () => {
      qc.clear();
      await qc.fetchQuery(meQuery);
    },
  });
}

export function useLogout() {
  const qc = useQueryClient();
  return useCallback(async () => {
    await api('/auth/logout', { method: 'POST' });
    qc.clear();
    qc.setQueryData(meQuery.queryKey, null);
  }, [qc]);
}

/** 1.5.2 Firmenwechsler: Sitzung umstellen und alle Daten neu laden. */
export function useSwitchTenant() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (tenantId: string) => api('/me/tenant', { method: 'POST', body: { tenantId } }),
    onSuccess: async () => {
      qc.removeQueries({ predicate: (q) => q.queryKey[0] !== 'me' && q.queryKey[0] !== 'auth-config' });
      await qc.invalidateQueries({ queryKey: ['me'] });
    },
  });
}

/** 11.1 Gespeicherte Ansicht: Änderungen gebündelt an den Server schicken. */
export function useSavePreferences() {
  const qc = useQueryClient();
  const pending = useRef<Partial<Preferences>>({});
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  return useCallback(
    (patch: Partial<Preferences>) => {
      qc.setQueryData<Me | null>(['me'], (me) => (me ? { ...me, preferences: { ...me.preferences, ...patch } } : me));
      pending.current = { ...pending.current, ...patch };
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        const body = pending.current;
        pending.current = {};
        void api('/me/preferences', { method: 'PUT', body }).catch(() => undefined);
      }, 600);
    },
    [qc],
  );
}
