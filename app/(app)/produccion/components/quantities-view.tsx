'use client';

import { Fragment, useState } from 'react';
import { localIsoDate } from '@/lib/local-date';
import type { PlanItem } from '@/lib/production/types';
import { average, oneDecimal } from '@/lib/production/view';
import { orderLabel } from './setup-form';
import { card, primaryButton, QuantityInput, secondaryButton, shortDay, table, td, th, useSingleFlight, type ViewProps } from './shared';

const SHORT = new Intl.DateTimeFormat('es-VE', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const periodLabel = (d: string) => SHORT.format(new Date(`${d}T00:00:00Z`)).replace(/[.,]/g, '');
const filterField = 'mt-1 block rounded-md border border-gray-400 px-2 py-1.5 text-sm text-gray-900';

/** Who the number is made of. The rows add up to the product's average. */
function Buyers({ plan, patch, item, skuName }: ViewProps & { item: PlanItem; skuName: string }) {
  const [query, setQuery] = useState('');
  const [seller, setSeller] = useState('');
  const sellers = [...new Set(item.buyers.map(b => b.sellerName))].sort();
  const shown = item.buyers.filter(b => (seller === '' || b.sellerName === seller) && b.name.toLowerCase().includes(query.trim().toLowerCase()));

  if (item.buyers.length === 0) return <p className="p-3 text-sm text-gray-600">Sin datos de compradores.</p>;
  return (
    <div className="flex flex-col gap-2 p-3">
      <div className="flex flex-wrap gap-3 text-xs text-gray-600">
        <label>Buscar comprador<input className={filterField} value={query} onChange={e => setQuery(e.target.value)} /></label>
        <label>
          Vendedor
          <select className={filterField} value={seller} onChange={e => setSeller(e.target.value)}>
            <option value="">Todos</option>
            {sellers.map(s => <option key={s} value={s}>{s}</option>)}
          </select>
        </label>
      </div>
      <div className="max-h-96 overflow-auto rounded-md border border-gray-200 bg-white">
        <table className={table}>
          <thead>
            <tr>
              <th scope="col" className={th}>Comprador</th>
              {plan.periodDates.map(d => <th key={d} scope="col" className={th}>{periodLabel(d)}</th>)}
              <th scope="col" className={th}>Promedio</th>
              <th scope="col" className={th}>Avisar</th>
            </tr>
          </thead>
          <tbody>
            {shown.map(b => {
              const flagged = plan.flags.some(f => f.customerCode === b.code && f.sku === item.sku);
              return (
                <tr key={b.code}>
                  <th scope="row" className={`${td} font-medium text-gray-900`}>
                    <span>{b.name}</span>
                    <span className="block text-xs font-normal text-gray-600">{b.sellerName}</span>
                  </th>
                  {b.units.map((u, i) => <td key={i} className={`${td} ${u === 0 ? 'text-gray-400' : ''}`}>{u}</td>)}
                  <td className={`${td} font-semibold`}>{oneDecimal(average(b.units))}</td>
                  <td className={td}>
                    <input type="checkbox" aria-label={`Avisar al vendedor de ${b.name}`} title={skuName} checked={flagged}
                      disabled={plan.status === 'approved'} className="h-5 w-5"
                      onChange={() => patch({ action: 'flag', customerCode: b.code, sku: item.sku, on: !flagged })} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function QuantitiesView({ plan, patch }: ViewProps) {
  const { busy, run } = useSingleFlight();
  const [open, setOpen] = useState('');
  const approved = plan.status === 'approved';
  const nameOf = new Map(plan.skus.map(s => [s.code, s.name]));

  return (
    <div className="flex flex-col gap-4">
      <section className={`${card} overflow-x-auto`}>
        <h2 className="p-4 text-lg font-semibold text-gray-900">
          {approved && plan.orderNumber
            ? <>Orden de producción {orderLabel(plan.orderNumber)} <span className="print:hidden">· Aprobada por {plan.approvedBy ?? ''}</span></>
            : 'Cantidades a hornear'}
        </h2>
        {approved && (
          <p className="hidden px-4 pb-3 text-sm text-gray-800 print:block">
            Horneado {plan.bakeDate} · Entrega {plan.deliveryDates.map(shortDay).join(' y ')} · Aprobada por {plan.approvedBy ?? ''}
            {plan.approvedAt ? ` el ${localIsoDate(new Date(plan.approvedAt)).split('-').reverse().join('/')}` : ''}
          </p>
        )}
        <p className="px-4 pb-3 text-sm text-gray-600 print:hidden">
          La sugerencia es el promedio de lo que salió para todos los compradores en los mismos días de entrega de las últimas{' '}
          {plan.periodDates.length} semanas. Abre un producto para ver de quién es.
        </p>
        <table className={table}>
          <thead>
            <tr>
              <th scope="col" className={th}>Producto</th>
              <th scope="col" className={`${th} print:hidden`}>Por semana, de la más antigua a la más reciente</th>
              <th scope="col" className={`${th} print:hidden`}>Promedio</th>
              <th scope="col" className={th}>Hornear</th>
              <th scope="col" className={`${th} print:hidden`}>Error típico</th>
            </tr>
          </thead>
          <tbody>
            {plan.items.map(item => {
              const name = nameOf.get(item.sku) ?? item.sku;
              const expanded = open === item.sku;
              return (
                <Fragment key={item.sku}>
                  <tr>
                    <th scope="row" className={`${td} font-medium text-gray-900`}>
                      <button type="button" aria-expanded={expanded} onClick={() => setOpen(expanded ? '' : item.sku)}
                        className="min-h-10 text-left print:min-h-0">
                        <span aria-hidden="true" className="print:hidden">{expanded ? '▾ ' : '▸ '}</span>{name}
                      </button>
                    </th>
                    <td className={`${td} text-gray-600 print:hidden`}>{item.periods.length ? item.periods.join(' · ') : 'Sin datos'}</td>
                    <td className={`${td} print:hidden`}>{item.suggested}</td>
                    <td className={`${td} font-bold`}>
                      {approved ? item.final : (
                        <QuantityInput label={`Hornear, ${name}`} value={item.final} suggested={item.suggested}
                          onSave={final => patch({ action: 'quantity', sku: item.sku, final })} />
                      )}
                    </td>
                    <td className={`${td} print:hidden`}>{item.error === null ? 'Sin datos' : `±${Math.round(item.error * 100)}%`}</td>
                  </tr>
                  {expanded && (
                    <tr className="print:hidden">
                      <td colSpan={5} className="border-b border-gray-200 bg-gray-50 text-left">
                        <Buyers plan={plan} patch={patch} item={item} skuName={name} />
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row" className={`${td} font-bold`}>Total</th>
              <td className={`${td} print:hidden`} />
              <td className={`${td} print:hidden`} />
              <td className={`${td} font-bold`}>{plan.items.reduce((t, i) => t + i.final, 0)}</td>
              <td className={`${td} print:hidden`} />
            </tr>
          </tfoot>
        </table>
      </section>

      <div className="flex flex-wrap items-center justify-end gap-3 print:hidden">
        {approved && <button type="button" className={primaryButton} onClick={() => window.print()}>Imprimir orden</button>}
        {approved
          ? <button type="button" className={secondaryButton} disabled={busy} onClick={() => run(() => patch({ action: 'reopen' }))}>Reabrir plan</button>
          : <button type="button" className={primaryButton} disabled={busy} onClick={() => run(() => patch({ action: 'approve' }))}>Aprobar y crear orden</button>}
      </div>
    </div>
  );
}
