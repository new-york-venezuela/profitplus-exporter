'use client';

import { qty } from '../../../lib/format';
import type { MatrizView, ViewCol, ViewRow } from '@/lib/productos/matriz';
import MatrizCell from './matriz-cell';

interface Props {
  view: MatrizView;
  onToggleRow: (id: string) => void;
  onToggleCol: (id: string) => void;
}

function Sellers({ sellers }: { sellers: string[] }) {
  if (sellers.length === 0) return null;
  if (sellers.length === 1) return <div className="text-xs text-gray-500">{sellers[0]}</div>;
  return <div className="text-xs text-gray-500" title={sellers.join(', ')}>{sellers.length} vendedores</div>;
}

function RowHeader({ row, onToggle }: { row: ViewRow; onToggle: (id: string) => void }) {
  return (
    <th
      scope="row"
      className="sticky left-0 z-10 bg-white px-3 py-2 text-left font-normal text-gray-800 border-r border-gray-100"
      style={{ paddingLeft: `${0.75 + row.depth * 1.25}rem` }}
    >
      <div className="flex items-start gap-1">
        {row.expandable ? (
          <button
            type="button"
            onClick={() => onToggle(row.id)}
            aria-expanded={row.open}
            aria-label={`${row.open ? 'Contraer' : 'Expandir'} ${row.label}`}
            className="mt-0.5 w-5 shrink-0 text-gray-500 hover:text-gray-900"
          >
            <span aria-hidden>{row.open ? '▾' : '▸'}</span>
          </button>
        ) : <span className="w-5 shrink-0" />}
        <div>
          <div className={row.level === 'tienda' ? '' : 'font-semibold'}>{row.label}</div>
          <Sellers sellers={row.sellers} />
        </div>
      </div>
    </th>
  );
}

function ColHeader({ col, onToggle }: { col: ViewCol; onToggle: (id: string) => void }) {
  return (
    <th scope="col" className="sticky top-0 z-20 bg-white px-3 py-2 text-right text-xs font-semibold text-gray-600 align-bottom">
      {col.parentLabel && <div className="text-[10px] font-normal text-gray-400 uppercase">{col.parentLabel}</div>}
      <div className="flex items-center justify-end gap-1">
        {col.expandable && (
          <button
            type="button"
            onClick={() => onToggle(col.id)}
            aria-expanded={col.open}
            aria-label={`${col.open ? 'Contraer' : 'Expandir'} ${col.label}`}
            className="text-gray-500 hover:text-gray-900"
          >
            <span aria-hidden>{col.open ? '▾' : '▸'}</span>
          </button>
        )}
        <span>{col.label}</span>
      </div>
    </th>
  );
}

export default function MatrizTable({ view, onToggleRow, onToggleCol }: Props) {
  if (view.rows.length === 0 || view.cols.length === 0) {
    return <div className="h-40 flex items-center justify-center text-sm text-gray-400 text-center px-4">Sin datos para estos filtros.</div>;
  }
  return (
    <div className="max-h-[70vh] overflow-auto">
      <table className="min-w-full text-sm" aria-label="Matriz tienda por producto, en unidades">
        <thead>
          <tr className="border-b border-gray-200">
            <th scope="col" className="sticky left-0 top-0 z-30 bg-white px-3 py-2 text-left text-xs font-semibold text-gray-600">Cliente / tienda</th>
            {view.cols.map(c => <ColHeader key={c.id} col={c} onToggle={onToggleCol} />)}
            <th scope="col" className="sticky top-0 z-20 bg-white px-3 py-2 text-right text-xs font-semibold text-gray-600 align-bottom">Total</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-100">
          {view.rows.map((row, i) => (
            <tr key={row.id}>
              <RowHeader row={row} onToggle={onToggleRow} />
              {view.cols.map((col, j) => (
                <td key={col.id} className="px-3 py-2 text-right align-top">
                  <MatrizCell cell={view.cells[i][j]} leaf={row.level === 'tienda' && col.level === 'sku'} />
                </td>
              ))}
              <td className="px-3 py-2 text-right font-bold text-gray-900 align-top">{qty(view.rowTotals[i])}</td>
            </tr>
          ))}
          <tr className="border-t-2 border-gray-300">
            <th scope="row" className="sticky left-0 z-10 bg-white px-3 py-2 text-left font-bold text-gray-900">Total</th>
            {view.colTotals.map((t, j) => <td key={view.cols[j].id} className="px-3 py-2 text-right font-bold text-gray-900">{qty(t)}</td>)}
            <td className="px-3 py-2 text-right font-bold text-gray-900">{qty(view.grandTotal)}</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}
