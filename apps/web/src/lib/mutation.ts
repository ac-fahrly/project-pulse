import { useMutation, useQueryClient, type QueryKey } from '@tanstack/react-query';
import { api } from './api';

/** Schreibender API-Aufruf; lädt danach die betroffenen Abfragen neu. */
export function useApiMutation<TVars = void, TResult = unknown>(
  request: (vars: TVars) => { path: string; method: 'POST' | 'PATCH' | 'PUT' | 'DELETE'; body?: unknown },
  invalidate: QueryKey[],
) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: TVars) => {
      const r = request(vars);
      return api<TResult>(r.path, { method: r.method, body: r.body });
    },
    onSuccess: async () => {
      await Promise.all(invalidate.map((key) => qc.invalidateQueries({ queryKey: key })));
    },
  });
}
