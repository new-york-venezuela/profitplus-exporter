'use client';

import { Fragment, useEffect, useMemo, useState } from 'react';
import type { DwhPriceResponse, DwhPriceRow } from '@/lib/purchase-prices/dwh-view';
import type { TabComponentProps } from '../analitica-client';
import { ItemDetailPanel } from '../components/precios-insumos/item-detail-panel';

type SortKey = 'nombre' | 'lastPriceUsd' | 'avgPriceUsd' | 'diffPct';

const usd = (v: number | null) => (v == null ? 'Sin datos' : `$${v.toFixed(v < 1 ? 3 : 2)}`);
const pct = (v: number | null) => (v == null ? 'Sin datos' : `${v >= 0 ? '+' : ''}${(v * 100).toFixed(1)}%`);

function Badge({ row }: { row: DwhPriceRow }) {
  if (row.estado === 'fijo') return <span className="ml-1 rounded bg-blue-100 px-1.5 py-0.5 text-xs text-blue-800">Fijo</span>;
  if (row.estado === 'sin_compras') return <span className="ml-1 rounded bg-gray-100 px-1.5 py-0.5 text-xs text-gray-600">Sin compras</span>;
  return null;
}

const COLUMNS = 6;

export default function TabPreciosInsumos(_props: TabComponentProps) {
  const [data, setData] = useState<DwhPriceResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [categoria, setCategoria] = useState('');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'nombre', dir: 1 });
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [showEmpty, setShowEmpty] = useState(false);

  useEffect(() => {
    const ctrl = new AbortController();
    fetch('/api/dwh/precios-insumos', { signal: ctrl.signal })
      .then(async res => {
        const body = await res.json();
        if (!res.ok) throw new Error((body as { error?: string }).error ?? 'Error desconocido');
        setData(body as DwhPriceResponse);
      })
      .catch(e => { if (e.name !== 'AbortError') setError(e.message); });
    return () => ctrl.abort();
  }, []);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = (data?.rows ?? []).filter(r =>
      (showEmpty || r.estado !== 'sin_compras') && (!categoria || r.categoria === categoria) && (!q || r.nombre.toLowerCase().includes(q)));
    // null values always sort last, whatever the direction
    return [...filtered].sort((a, b) => {
      const x = a[sort.key], y = b[sort.key];
      if (x == null && y == null) return 0;
      if (x == null) return 1;
      if (y == null) return -1;
      return (typeof x === 'string' ? x.localeCompare(y as string) : (x as number) - (y as number)) * sort.dir;
    });
  }, [data, categoria, query, sort, showEmpty]);
  const emptyCount = (data?.rows ?? []).filter(r => r.estado === 'sin_compras').length;

  const toggle = (name: string) => setOpen(prev => {
    const next = new Set(prev);
    if (!next.delete(name)) next.add(name);
    return next;
  });

  const th = (key: SortKey, label: string, cls = '') => (
    <th scope="col" aria-sort={sort.key === key ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'} className={`px-2 py-2 text-left text-xs font-semibold text-gray-600 ${cls}`}>
      <button type="button" onClick={() => setSort(s => ({ key, dir: s.key === key ? (s.dir === 1 ? -1 : 1) : 1 }))}>{label}</button>
    </th>
  );

  if (error) return <div role="alert" className="p-4 text-sm text-red-700">{error}</div>;
  if (!data) return <div role="status" className="p-4 text-sm text-gray-500">Cargando…</div>;
  if (data.rows.length === 0) {
    return <div className="p-4 text-sm text-gray-600">Aún no hay datos cargados</div>;
  }

  return (
    <div className="max-w-4xl space-y-3">
      <p className="text-xs text-gray-500">
        Siempre en USD, a la tasa de cada compra · promedio de los 60 días hasta la última compra · solo ERP actual
        {data.loadedAtUtc ? ` · Datos cargados el ${data.loadedAtUtc.slice(0, 10)}` : ''}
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
        <input placeholder="Buscar insumo…" value={query} onChange={e => setQuery(e.target.value)} className="min-w-0 flex-1 rounded border border-gray-300 px-2 py-1 text-sm sm:max-w-xs" />
        {emptyCount > 0 ? (
          <label className="flex items-center gap-1.5 text-sm text-gray-700">
            <input type="checkbox" checked={showEmpty} onChange={e => setShowEmpty(e.target.checked)} />
            Mostrar sin compras ({emptyCount})
          </label>
        ) : null}
        <a href="/api/dwh/precios-insumos?format=xlsx" className="ml-auto rounded bg-gray-900 px-3 py-1.5 text-sm text-white">Exportar a Excel</a>
      </div>
      <div className="rounded-lg border border-gray-300 bg-white">
        <table className="w-full table-fixed text-sm">
          <thead className="bg-gray-50">
            <tr>
              <th scope="col" className="w-8 px-2 py-2"><span className="sr-only">Detalle</span></th>
              {th('nombre', 'Insumo')}
              <th scope="col" className="w-14 px-2 py-2 text-left text-xs font-semibold text-gray-600">Unidad</th>
              {th('lastPriceUsd', 'Último', 'w-28')}
              {th('avgPriceUsd', 'Prom. 2 meses', 'w-28')}
              {th('diffPct', 'Dif.', 'w-20')}
            </tr>
          </thead>
          <tbody>
            {rows.map(r => {
              const isOpen = open.has(r.nombre);
              const panelId = `detalle-${r.nombre.replace(/\W+/g, '-')}`;
              return (
                <Fragment key={r.nombre}>
                  <tr className="border-t border-gray-200">
                    <td className="px-2 py-2">
                      <button type="button" aria-label={`Ver detalle de ${r.nombre}`} aria-expanded={isOpen} aria-controls={panelId} onClick={() => toggle(r.nombre)} className="text-gray-500">
                        {isOpen ? '▾' : '▸'}
                      </button>
                    </td>
                    <td className="truncate px-2 py-2">{r.nombre}<Badge row={r} /></td>
                    <td className="px-2 py-2 text-gray-600">{r.unidad}</td>
                    <td className="px-2 py-2 tabular-nums">
                      {usd(r.lastPriceUsd)}
                      {r.lastDate ? <span className="hidden text-xs text-gray-400 sm:block">{r.lastDate}</span> : null}
                    </td>
                    <td className="px-2 py-2 tabular-nums">{usd(r.avgPriceUsd)}{r.avgCount > 0 ? <span className="text-xs text-gray-400"> ({r.avgCount})</span> : null}</td>
                    <td className="px-2 py-2 tabular-nums">{pct(r.diffPct)}</td>
                  </tr>
                  {isOpen ? (
                    <tr id={panelId} className="bg-gray-50">
                      <td colSpan={COLUMNS} className="px-2"><ItemDetailPanel row={r} /></td>
                    </tr>
                  ) : null}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
