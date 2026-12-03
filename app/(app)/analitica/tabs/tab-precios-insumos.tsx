'use client';

import { useEffect, useMemo, useState } from 'react';
import type { PriceRow, PriceTable } from '@/lib/purchase-prices/build';
import type { TabComponentProps } from '../analitica-client';

type SortKey = 'nombre' | 'lastPriceUsd' | 'avgPriceUsd' | 'diffPct';

const usd = (v: number | null) => (v == null ? 'Sin datos' : `$${v.toFixed(v < 1 ? 3 : 2)}`);
const pct = (v: number | null) => (v == null ? 'Sin datos' : `${v >= 0 ? '+' : ''}${(v * 100).toFixed(1)}%`);

function Badge({ row }: { row: PriceRow }) {
  if (row.estado === 'fijo') return <span className="rounded bg-blue-100 px-1.5 py-0.5 text-xs text-blue-800">Fijo</span>;
  if (row.estado === 'sin_compras') return <span className="rounded bg-gray-100 px-1.5 py-0.5 text-xs text-gray-600">Sin compras</span>;
  return null;
}

export default function TabPreciosInsumos(_props: TabComponentProps) {
  const [table, setTable] = useState<PriceTable | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [categoria, setCategoria] = useState('');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'nombre', dir: 1 });

  useEffect(() => {
    const ctrl = new AbortController();
    fetch('/api/precios-insumos', { signal: ctrl.signal })
      .then(async res => {
        const body = await res.json();
        if (!res.ok) throw new Error((body as { error?: string }).error ?? 'Error desconocido');
        setTable(body as PriceTable);
      })
      .catch(e => { if (e.name !== 'AbortError') setError(e.message); });
    return () => ctrl.abort();
  }, []);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = (table?.rows ?? []).filter(r => (!categoria || r.categoria === categoria) && (!q || r.nombre.toLowerCase().includes(q)));
    // null values always sort last, whatever the direction
    return [...filtered].sort((a, b) => {
      const x = a[sort.key], y = b[sort.key];
      if (x == null && y == null) return 0;
      if (x == null) return 1;
      if (y == null) return -1;
      return (typeof x === 'string' ? x.localeCompare(y as string) : (x as number) - (y as number)) * sort.dir;
    });
  }, [table, categoria, query, sort]);

  const th = (key: SortKey, label: string) => (
    <th scope="col" aria-sort={sort.key === key ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'} className="px-3 py-2 text-left text-xs font-semibold text-gray-600">
      <button type="button" onClick={() => setSort(s => ({ key, dir: s.key === key ? (s.dir === 1 ? -1 : 1) : 1 }))}>{label}</button>
    </th>
  );
  const plainTh = (label: string) => <th scope="col" className="px-3 py-2 text-left text-xs font-semibold text-gray-600">{label}</th>;

  if (error) return <div role="alert" className="p-4 text-sm text-red-700">{error}</div>;
  if (!table) return <div role="status" className="p-4 text-sm text-gray-500">Cargando…</div>;

  return (
    <div className="space-y-3">
      <p className="text-xs text-gray-500">
        Siempre en USD, a la tasa de cada compra · promedio de los 60 días hasta la última compra · solo ERP actual (el informe completo con legacy se genera con la línea de comandos).
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <label className="text-sm text-gray-700">
          Categoría{' '}
          <select aria-label="Categoría" value={categoria} onChange={e => setCategoria(e.target.value)} className="rounded border border-gray-300 px-2 py-1 text-sm">
            <option value="">Todas</option>
            <option value="Insumo">Insumo</option>
            <option value="Empaque">Empaque</option>
          </select>
        </label>
        <input placeholder="Buscar insumo…" value={query} onChange={e => setQuery(e.target.value)} className="rounded border border-gray-300 px-2 py-1 text-sm" />
        <a href="/api/precios-insumos?format=xlsx" className="ml-auto rounded bg-gray-900 px-3 py-1.5 text-sm text-white">Exportar a Excel</a>
      </div>
      <div className="overflow-x-auto rounded-lg border border-gray-300 bg-white">
        <table className="min-w-full text-sm">
          <thead className="bg-gray-50">
            <tr>
              {th('nombre', 'Insumo')}
              {plainTh('Unidad')}
              {th('lastPriceUsd', 'Último precio')}
              {plainTh('Fecha')}
              {th('avgPriceUsd', 'Promedio 2 meses')}
              {th('diffPct', 'Dif. último vs prom.')}
              {plainTh('Proveedor')}
              {plainTh('Nota')}
            </tr>
          </thead>
          <tbody>
            {rows.map(r => (
              <tr key={r.nombre} className="border-t border-gray-200">
                <td className="px-3 py-2">{r.nombre} <Badge row={r} /></td>
                <td className="px-3 py-2">{r.unidad}</td>
                <td className="px-3 py-2 tabular-nums">{usd(r.lastPriceUsd)}</td>
                <td className="px-3 py-2">{r.lastDate ?? ''}</td>
                <td className="px-3 py-2 tabular-nums">{usd(r.avgPriceUsd)}{r.avgCount > 0 ? <span className="text-xs text-gray-400"> ({r.avgCount})</span> : null}</td>
                <td className="px-3 py-2 tabular-nums">{pct(r.diffPct)}</td>
                <td className="px-3 py-2">{r.lastSupplier ?? ''}</td>
                <td className="px-3 py-2 text-xs text-gray-600">{r.nota}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
