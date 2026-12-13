'use client';

import { useState } from 'react';
import { RETURN_RATE_ALERT } from '@/lib/productos/thresholds';
import { card, table, td, th, type ViewProps } from './shared';

export function OpportunitiesView({ plan, patch }: ViewProps) {
  const [seller, setSeller] = useState('');
  const skuName = new Map(plan.skus.map(s => [s.code, s.name]));
  const sellers = [...new Set(plan.opportunities.map(o => o.sellerName))].sort();
  const shown = plan.opportunities.filter(o => seller === '' || o.sellerName === seller);

  if (plan.opportunities.length === 0) {
    return <p className="text-sm text-gray-600">No hay tiendas comprando muy por debajo de tiendas similares.</p>;
  }
  return (
    <section className={`${card} overflow-x-auto`}>
      <div className="flex flex-wrap items-end justify-between gap-3 p-4">
        <p className="text-sm text-gray-600">Tiendas que compran menos de la mitad que tiendas similares. Marcar no cambia las cantidades.</p>
        <label className="text-xs text-gray-600">
          Vendedor
          <select className="mt-1 block rounded-md border border-gray-400 px-2 py-2 text-sm text-gray-900" value={seller} onChange={e => setSeller(e.target.value)}>
            <option value="">Todos</option>
            {sellers.map(s => <option key={s} value={s}>{s}</option>)}
          </select>
        </label>
      </div>
      <table className={table}>
        <thead>
          <tr>
            <th scope="col" className={th}>Tienda</th>
            <th scope="col" className={th}>Producto</th>
            <th scope="col" className={th}>Compra / semana</th>
            <th scope="col" className={th}>Similares / semana</th>
            <th scope="col" className={th}>Devolución</th>
            <th scope="col" className={th}>Avisar</th>
          </tr>
        </thead>
        <tbody>
          {shown.map(o => {
            const flagged = plan.flags.some(f => f.customerCode === o.customerCode && f.sku === o.sku);
            const product = skuName.get(o.sku) ?? o.sku;
            return (
              <tr key={`${o.customerCode}|${o.sku}`}>
                <th scope="row" className={`${td} font-medium text-gray-900`}>
                  <span>{o.name}</span>
                  <span className="block text-xs font-normal text-gray-600">{o.sellerName}</span>
                </th>
                <td className={td}>{product}</td>
                <td className={td}>{o.weekly}</td>
                <td className={td}>{o.similar ?? 'Sin datos'}</td>
                <td className={`${td} ${o.returnRate && o.returnRate > RETURN_RATE_ALERT ? 'font-semibold text-amber-800' : ''}`}>
                  {o.returnRate === null ? 'Sin datos' : `${Math.round(o.returnRate * 100)}%`}
                </td>
                <td className={td}>
                  <input type="checkbox" aria-label={`Avisar al vendedor de ${o.name}: ${product}`} checked={flagged}
                    disabled={plan.status === 'approved'} className="h-5 w-5"
                    onChange={() => patch({ action: 'flag', customerCode: o.customerCode, sku: o.sku, on: !flagged })} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}
