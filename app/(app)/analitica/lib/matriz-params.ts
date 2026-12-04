'use client';

import { useCallback, useMemo } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { canFilterBajo, COL_LEVELS, ROW_LEVELS, type ColLevel, type RowLevel } from '@/lib/productos/matriz';

/** URL state of the Productos Matriz view (defaults omitted; other params are kept). */
export interface MatrizParams {
  mfilas: RowLevel;
  mcols: ColLevel;
  vendedor: string | null;
  ruta: string | null;
  bajo: boolean;
}

const KEYS = ['mfilas', 'mcols', 'vendedor', 'ruta', 'bajo'];

function scalar(v: string | null): string | null {
  const t = (v ?? '').trim();
  return t === '' ? null : t;
}

export function parseMatrizParams(sp: URLSearchParams): MatrizParams {
  const mfilas = sp.get('mfilas') as RowLevel;
  const mcols = sp.get('mcols') as ColLevel;
  const rows: RowLevel = ROW_LEVELS.includes(mfilas) ? mfilas : 'segmento';
  const cols: ColLevel = COL_LEVELS.includes(mcols) ? mcols : 'linea';
  return {
    mfilas: rows,
    mcols: cols,
    vendedor: scalar(sp.get('vendedor')),
    ruta: scalar(sp.get('ruta')),
    bajo: sp.get('bajo') === '1' && canFilterBajo(rows, cols),
  };
}

export function applyMatrizParams(sp: URLSearchParams, patch: Partial<MatrizParams>): URLSearchParams {
  const merged: MatrizParams = { ...parseMatrizParams(sp), ...patch };
  const out = new URLSearchParams(sp.toString());
  for (const k of KEYS) out.delete(k);
  if (merged.mfilas !== 'segmento') out.set('mfilas', merged.mfilas);
  if (merged.mcols !== 'linea') out.set('mcols', merged.mcols);
  if (merged.vendedor) out.set('vendedor', merged.vendedor);
  if (merged.ruta) out.set('ruta', merged.ruta);
  if (merged.bajo && canFilterBajo(merged.mfilas, merged.mcols)) out.set('bajo', '1');
  return out;
}

export function useMatrizParams(): [MatrizParams, (patch: Partial<MatrizParams>) => void] {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const qs = searchParams.toString();
  const params = useMemo(() => parseMatrizParams(new URLSearchParams(qs)), [qs]);
  const update = useCallback((patch: Partial<MatrizParams>) => {
    const next = applyMatrizParams(new URLSearchParams(qs), patch).toString();
    router.replace(next ? `${pathname}?${next}` : pathname, { scroll: false });
  }, [qs, router, pathname]);
  return [params, update];
}
