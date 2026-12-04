'use client';

import { useMemo, useState } from 'react';
import SearchableSelect, { type SearchableSelectOption } from '@/lib/components/searchable-select';
import MultiSelect, { type MultiSelectOption } from '@/lib/components/multi-select';
import {
  buildMatrizView, canFilterBajo,
  type ColLevel, type MatrizData, type RowLevel,
} from '@/lib/productos/matriz';
import { qty } from '../../../lib/format';
import { rangeSpanDays } from '../../../lib/granularity';
import { matrizToCsv } from '../../../lib/matriz-csv';
import type { MatrizParams } from '../../../lib/matriz-params';
import type { ProductosParams } from '../../../lib/productos-params';
import { useSection } from '../../../lib/use-section';
import type { DateRange } from '../../../types';
import MatrizTable from './matriz-table';

export interface MatrizPanelProps {
  dateRange: DateRange;
  params: ProductosParams;
  onParamsChange: (patch: Partial<ProductosParams>) => void;
  matriz: MatrizParams;
  onMatrizChange: (patch: Partial<MatrizParams>) => void;
  tiendas: SearchableSelectOption[];
  categorias: string[];
  lineaOptions: MultiSelectOption[];
  sublineaOptions: MultiSelectOption[];
  grupoOptions: MultiSelectOption[];
}

const ROWS: { value: RowLevel; label: string }[] = [
  { value: 'segmento', label: 'Segmento' }, { value: 'cliente', label: 'Cliente' }, { value: 'tienda', label: 'Tienda' },
];
const COLS: { value: ColLevel; label: string }[] = [
  { value: 'linea', label: 'Línea' }, { value: 'sublinea', label: 'Sublínea' }, { value: 'sku', label: 'SKU' },
];
const SHORT_RANGE_DAYS = 28;
const EMPTY_OPEN: ReadonlySet<string> = new Set();

function segClass(active: boolean) {
  return `px-3 py-1 text-sm border border-gray-200 ${active ? 'bg-gray-900 text-white' : 'bg-white text-gray-700 hover:bg-gray-50'}`;
}

function matrizUrl(dateRange: string, p: ProductosParams, m: MatrizParams): string {
  const q = new URLSearchParams({ dateRange, section: 'matriz' });
  if (p.tienda) q.set('tienda', p.tienda);
  if (p.categoria) q.set('categoria', p.categoria);
  if (p.lineas.length > 0) q.set('lineas', p.lineas.join(','));
  if (p.sublineas.length > 0) q.set('sublineas', p.sublineas.join(','));
  if (p.grupo) q.set('grupo', p.grupo);
  if (p.q) q.set('q', p.q);
  if (m.vendedor) q.set('vendedor', m.vendedor);
  if (m.ruta) q.set('ruta', m.ruta);
  return `/api/dwh/productos?${q.toString()}`;
}

function downloadCsv(csv: string) {
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = 'matriz-tienda-producto.csv';
  a.click();
  URL.revokeObjectURL(url);
}

function Levels<T extends string>({ label, options, value, onChange }: {
  label: string; options: { value: T; label: string }[]; value: T; onChange: (v: T) => void;
}) {
  return (
    <div className="flex items-center gap-2">
      <span className="text-xs font-semibold text-gray-600 uppercase">{label}</span>
      <div role="group" aria-label={label} className="inline-flex rounded overflow-hidden">
        {options.map(o => (
          <button key={o.value} type="button" aria-pressed={value === o.value}
            onClick={() => onChange(o.value)} className={segClass(value === o.value)}>
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export default function MatrizPanel({
  dateRange, params, onParamsChange, matriz, onMatrizChange,
  tiendas, categorias, lineaOptions, sublineaOptions, grupoOptions,
}: MatrizPanelProps) {
  const url = matrizUrl(dateRange, params, matriz);
  const section = useSection<MatrizData>(url);
  const vendedores = useSection<{ vendedores?: SearchableSelectOption[] }>('/api/dwh/productos?vendedores=1').data?.vendedores ?? [];
  const rutas = useSection<{ rutas?: SearchableSelectOption[] }>('/api/dwh/productos?rutas=1').data?.rutas ?? [];

  // Open/closed nodes belong to the selected levels: changing either resets them (derived, no effect).
  const scope = `${matriz.mfilas}|${matriz.mcols}`;
  const [open, setOpen] = useState<{ scope: string; rows: ReadonlySet<string>; cols: ReadonlySet<string> }>({ scope, rows: EMPTY_OPEN, cols: EMPTY_OPEN });
  const openRows = open.scope === scope ? open.rows : EMPTY_OPEN;
  const openCols = open.scope === scope ? open.cols : EMPTY_OPEN;
  const toggle = (kind: 'rows' | 'cols', id: string) => {
    const next = new Set(kind === 'rows' ? openRows : openCols);
    if (!next.delete(id)) next.add(id);
    setOpen({ scope, rows: kind === 'rows' ? next : openRows, cols: kind === 'cols' ? next : openCols });
  };

  const view = useMemo(() => (section.data
    ? buildMatrizView(section.data, { rowLevel: matriz.mfilas, colLevel: matriz.mcols, openRows, openCols, soloBajo: matriz.bajo })
    : null), [section.data, matriz.mfilas, matriz.mcols, matriz.bajo, openRows, openCols]);

  // The SKU search commits on Enter or blur. The draft belongs to the q it was typed over: any other q
  // (a commit, or an external change) drops it, so the input always follows the URL.
  const [draft, setDraft] = useState<{ forQ: string; text: string } | null>(null);
  const searchText = draft !== null && draft.forQ === params.q ? draft.text : params.q;
  const commitSearch = () => { if (searchText.trim() !== params.q) onParamsChange({ q: searchText.trim() }); };

  const bajoAllowed = canFilterBajo(matriz.mfilas, matriz.mcols);
  const shortRange = rangeSpanDays(dateRange) < SHORT_RANGE_DAYS;
  const tooLarge = section.errorBody?.code === 'too_large';

  return (
    <section aria-labelledby="matriz-title" className="bg-white border border-gray-300 rounded-lg shadow-sm p-4 space-y-3">
      <div>
        <h2 id="matriz-title" className="text-sm font-bold text-gray-900"
          title="Unidades brutas vendidas en el período (sin descontar devoluciones). Esperado = lo que compran los pares (mismo segmento y ruta), a la escala de la tienda.">
          Matriz tienda × producto
        </h2>
        <p className="text-xs text-gray-500">
          Unidades brutas por tienda y producto. Bajo lo esperado: menos del 50 % de lo que compran sus pares del mismo segmento y ruta.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Levels label="Filas" options={ROWS} value={matriz.mfilas} onChange={v => onMatrizChange({ mfilas: v })} />
        <Levels label="Columnas" options={COLS} value={matriz.mcols} onChange={v => onMatrizChange({ mcols: v })} />
        <label className="flex items-center gap-1 text-sm text-gray-700">
          <input type="checkbox" checked={matriz.bajo} disabled={!bajoAllowed}
            onChange={e => onMatrizChange({ bajo: e.target.checked })} />
          Solo bajo lo esperado
        </label>
        {!bajoAllowed && <span className="text-xs text-gray-400">(disponible en Filas: Tienda, Columnas: SKU)</span>}
        <button type="button" disabled={!view || view.rows.length === 0}
          onClick={() => view && downloadCsv(matrizToCsv(view))}
          className="ml-auto text-sm border border-gray-300 rounded px-3 py-1 bg-white hover:bg-gray-50 disabled:opacity-40">
          Exportar CSV
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <SearchableSelect value={params.tienda} onChange={v => onParamsChange({ tienda: v })} options={tiendas}
          allLabel="Todas" placeholder="Todas las tiendas" ariaLabel="Tienda" className="w-48" />
        <SearchableSelect value={matriz.vendedor} onChange={v => onMatrizChange({ vendedor: v })} options={vendedores}
          allLabel="Todos" placeholder="Todos los vendedores" ariaLabel="Vendedor" className="w-48" />
        <SearchableSelect value={matriz.ruta} onChange={v => onMatrizChange({ ruta: v })} options={rutas}
          allLabel="Todas" placeholder="Todas las rutas" ariaLabel="Ruta" className="w-40" />
        <select aria-label="Segmento" value={params.grupo ?? ''} onChange={e => onParamsChange({ grupo: e.target.value || null })}
          className="border border-gray-200 rounded px-2 py-1 text-sm bg-white">
          <option value="">Todos los segmentos</option>
          {grupoOptions.map(g => <option key={g.value} value={g.value}>{g.label}</option>)}
        </select>
        <select aria-label="Categoría" value={params.categoria ?? ''} onChange={e => onParamsChange({ categoria: e.target.value || null })}
          className="border border-gray-200 rounded px-2 py-1 text-sm bg-white">
          <option value="">Todas las categorías</option>
          {categorias.map(c => <option key={c} value={c}>{c}</option>)}
        </select>
        <MultiSelect options={lineaOptions} value={params.lineas} onChange={v => onParamsChange({ lineas: v })}
          placeholder="Líneas" ariaLabel="Líneas" />
        <MultiSelect options={sublineaOptions} value={params.sublineas} onChange={v => onParamsChange({ sublineas: v })}
          placeholder="Sublíneas" ariaLabel="Sublíneas" />
        <input type="search" value={searchText} onChange={e => setDraft({ forQ: params.q, text: e.target.value })} onBlur={commitSearch}
          onKeyDown={e => { if (e.key === 'Enter') commitSearch(); }}
          placeholder="Buscar por código o nombre de SKU..." aria-label="Buscar SKU"
          className="border border-gray-200 rounded px-2 py-1 text-sm w-72" />
      </div>

      {shortRange && (
        <p className="text-xs text-amber-700">Las alertas son poco fiables en rangos cortos (menos de {SHORT_RANGE_DAYS} días): amplía el período.</p>
      )}

      {section.loading ? (
        <div className="h-40 flex items-center justify-center text-sm text-gray-500">Cargando…</div>
      ) : tooLarge ? (
        <p className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded px-4 py-3">
          Refina los filtros: la matriz tendría más de {qty(Number(section.errorBody?.limit))} celdas ({String(section.errorBody?.stores)} tiendas × {String(section.errorBody?.skus)} productos antes de descartar las celdas vacías).
        </p>
      ) : section.error ? (
        <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded px-4 py-3">{section.error}</p>
      ) : view ? (
        <MatrizTable view={view} onToggleRow={id => toggle('rows', id)} onToggleCol={id => toggle('cols', id)} />
      ) : null}
    </section>
  );
}
