'use client';

import { useEffect, useState } from 'react';

export interface SectionState<T> {
  data: T | null;
  loading: boolean;
  error: string | null;
  /** Parsed JSON body of a non-2xx response (e.g. the matrix size guard's `code`, `stores`, `skus`). */
  errorBody: Record<string, unknown> | null;
}

// Fetches JSON for `url`; a stale response (the effect was cleaned up, request aborted) is ignored.
// Loading is derived: the last settled result belongs to a different URL.
export function useSection<T>(url: string): SectionState<T> {
  const [settled, setSettled] = useState<{ url: string; data: T | null; error: string | null; errorBody: Record<string, unknown> | null } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    (async () => {
      try {
        const res = await fetch(url, { signal: controller.signal });
        if (controller.signal.aborted) return;
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          if (!controller.signal.aborted) setSettled({ url, data: null, error: body.error ?? 'Error desconocido', errorBody: body });
          return;
        }
        const body: T = await res.json();
        if (!controller.signal.aborted) setSettled({ url, data: body, error: null, errorBody: null });
      } catch {
        if (!controller.signal.aborted) setSettled({ url, data: null, error: 'No se pudo conectar con el servidor', errorBody: null });
      }
    })();
    return () => controller.abort();
  }, [url]);
  const current = settled !== null && settled.url === url;
  return {
    data: current ? settled.data : null,
    loading: !current,
    error: current ? settled.error : null,
    errorBody: current ? settled.errorBody : null,
  };
}
