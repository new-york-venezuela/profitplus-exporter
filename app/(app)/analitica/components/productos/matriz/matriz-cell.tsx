'use client';

import { qty } from '../../../lib/format';
import type { ViewCell } from '@/lib/productos/matriz';

/** One matrix cell. Only Tienda x SKU cells (`leaf`) carry expected units and a flag; the rest are raw units. */
export default function MatrizCell({ cell, leaf }: { cell: ViewCell; leaf: boolean }) {
  if (!leaf) return <span className="font-medium text-gray-900">{qty(cell.units)}</span>;

  // A pair the server did not return: no purchases and fewer than one expected unit.
  if (cell.expected === undefined) return <span className="text-gray-300" aria-label="0 unidades">·</span>;

  const expectedText = cell.expected === null ? null : cell.expected < 1 ? '<1' : qty(Math.round(cell.expected));
  const flagText = cell.flag === 'bajo' ? '▼ bajo' : cell.flag === 'sin_compras' ? '✕ sin compras' : null;
  const label = expectedText === null
    ? `${qty(cell.units)} unidades, sin datos de pares`
    : `${qty(cell.units)} unidades, esperadas ${expectedText === '<1' ? 'menos de 1' : expectedText}${cell.flag === 'bajo' ? ', bajo lo esperado' : cell.flag === 'sin_compras' ? ', sin compras' : ''}`;

  return (
    <span aria-label={label} className="inline-flex flex-col items-end leading-tight">
      <span className={`font-bold ${flagText ? 'text-gray-900' : 'text-gray-800'}`}>
        {qty(cell.units)}
        {expectedText !== null && <span className="font-normal text-gray-500"> / {expectedText}</span>}
      </span>
      {flagText && <span className="text-xs font-semibold text-red-700">{flagText}</span>}
      {expectedText === null && <span className="text-xs text-gray-500">Sin datos</span>}
    </span>
  );
}
