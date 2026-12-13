'use client';

import { useState } from 'react';
import { RETURN_RATE_ALERT } from '@/lib/productos/thresholds';
import { queueOf } from '@/lib/production/view';
import { card, primaryButton, QuantityInput, secondaryButton, shortDay, table, td, th, useSingleFlight, type ViewProps } from './shared';

const oneDecimal = (n: number) => n.toLocaleString('es-VE', { maximumFractionDigits: 1 });

export function ReviewView({ plan, patch }: ViewProps) {
  const [seller, setSeller] = useState('');
  const [selected, setSelected] = useState(() => queueOf(plan)[0]?.code ?? '');
  const readOnly = plan.status === 'approved';
  const { busy, run } = useSingleFlight();
  const queue = queueOf(plan).filter(q => seller === '' || q.sellerName === seller);
  const sellers = [...new Set(plan.customers.map(c => c.sellerName))].sort();
  const customer = plan.customers.find(c => c.code === selected) ?? plan.customers.find(c => c.code === queue[0]?.code);
  const rest = queue.filter(q => !q.hasOpportunity && !q.reviewed).map(q => q.code);

  if (!customer) return <p className="text-sm text-gray-600">No hay clientes con entrega esperada en estas fechas.</p>;

  async function markAndAdvance() {
    const next = queue.find(q => !q.reviewed && q.code !== customer!.code);
    if (await patch({ action: 'reviewed', customerCodes: [customer!.code], reviewed: true }) && next) setSelected(next.code);
  }

  const lineFor = (sku: string, date: string) => plan.lines.find(l =>
    l.lineType === 'regular' && l.customerCode === customer.code && l.sku === sku && l.deliveryDate === date);

  return (
    <div className="flex flex-wrap items-start gap-4">
      <section aria-label="Clientes" className={`${card} flex w-full flex-col gap-1 p-2 md:w-72`}>
        <label className="px-2 text-xs text-gray-600">
          Vendedor
          <select className="mt-1 block w-full rounded-md border border-gray-400 px-2 py-2 text-sm text-gray-900" value={seller}
            onChange={e => {
              setSeller(e.target.value);
              const first = queueOf(plan).find(q => e.target.value === '' || q.sellerName === e.target.value);
              if (first) setSelected(first.code);
            }}>
            <option value="">Todos</option>
            {sellers.map(s => <option key={s} value={s}>{s}</option>)}
          </select>
        </label>
        <p className="px-2 text-xs text-gray-600">{queue.filter(q => q.reviewed).length} de {queue.length} revisados</p>
        <ul className="max-h-[28rem] overflow-y-auto">
          {queue.map(q => (
            <li key={q.code}>
              <button type="button" aria-pressed={q.code === customer.code} onClick={() => setSelected(q.code)}
                className={`w-full min-h-12 rounded-md px-2 py-1 text-left ${q.code === customer.code ? 'bg-blue-100' : 'hover:bg-gray-50'}`}>
                <span className="block text-sm font-semibold text-gray-900">
                  <span aria-hidden="true">{q.reviewed ? '✓' : q.hasOpportunity ? '▲' : '○'} </span>{q.name}
                </span>
                <span className="block text-xs text-gray-600">
                  {q.sellerName}{q.hasOpportunity ? ' · oportunidad' : ''}{q.reviewed ? ' · revisado' : ''}
                </span>
              </button>
            </li>
          ))}
        </ul>
        {!readOnly && rest.length > 0 && (
          <button type="button" className={secondaryButton} onClick={() => patch({ action: 'reviewed', customerCodes: rest, reviewed: true })}>
            Aceptar sugerencia en los demás sin oportunidad
          </button>
        )}
      </section>

      <section className={`${card} min-w-0 flex-1 overflow-x-auto`}>
        <div className="p-4">
          <h2 className="text-lg font-semibold text-gray-900">{customer.name}</h2>
          <p className="text-sm text-gray-600">{customer.sellerName}</p>
        </div>
        <table className={table}>
          <thead>
            <tr>
              <th scope="col" className={th}>SKU</th>
              <th scope="col" className={th}>Compra / semana</th>
              <th scope="col" className={th}>Similares / semana</th>
              <th scope="col" className={th}>Devolución</th>
              {plan.deliveryDates.map(d => <th key={d} scope="col" className={th}>{shortDay(d)}</th>)}
            </tr>
          </thead>
          <tbody>
            {plan.skus.map(sku => {
              const ctx = customer.context.find(c => c.sku === sku.code);
              const flagged = plan.flags.some(f => f.customerCode === customer.code && f.sku === sku.code);
              return (
                <tr key={sku.code}>
                  <th scope="row" className={`${td} font-medium text-gray-900`}>
                    {sku.name}
                    {ctx?.opportunity && (
                      <div>
                        <button type="button" aria-pressed={flagged} disabled={readOnly}
                          onClick={() => patch({ action: 'flag', customerCode: customer.code, sku: sku.code, on: !flagged })}
                          className={`mt-1 min-h-8 rounded-full border border-amber-700 px-3 py-1 text-xs ${flagged ? 'bg-amber-700 text-white' : 'bg-amber-50 text-amber-900'}`}>
                          {flagged ? '✓ Para avisar al vendedor' : '▲ Vende menos que similares · avisar'}
                        </button>
                      </div>
                    )}
                  </th>
                  <td className={td}>{ctx ? ctx.weekly : 'Sin datos'}</td>
                  <td className={td}>{ctx?.similar ?? 'Sin datos'}</td>
                  <td className={`${td} ${ctx?.returnRate && ctx.returnRate > RETURN_RATE_ALERT ? 'font-semibold text-amber-800' : ''}`}>
                    {ctx?.returnRate == null ? 'Sin datos' : `${Math.round(ctx.returnRate * 100)}%`}
                  </td>
                  {plan.deliveryDates.map(date => {
                    const line = lineFor(sku.code, date);
                    return (
                      <td key={date} className={td}>
                        {!line ? '—' : readOnly ? line.final : (
                          <QuantityInput key={line.id} label={`${sku.name}, ${shortDay(date)}`} value={line.final} suggested={line.suggested}
                            onSave={final => patch({ action: 'lines', changes: [{ lineId: line.id, final }] })} />
                        )}
                        {line?.average != null && line.median != null && (
                          <span className="mt-1 block whitespace-nowrap text-xs text-gray-600">
                            {`prom. ${oneDecimal(line.average)} · med. ${oneDecimal(line.median)}`}
                          </span>
                        )}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
        {!readOnly && (
          <div className="flex justify-end p-4">
            <button type="button" className={primaryButton} disabled={busy} onClick={() => run(markAndAdvance)}>Revisado, siguiente</button>
          </div>
        )}
      </section>
    </div>
  );
}
