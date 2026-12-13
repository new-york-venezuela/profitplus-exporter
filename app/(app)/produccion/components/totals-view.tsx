'use client';

import { localIsoDate } from '@/lib/local-date';
import { totalsOf } from '@/lib/production/view';
import { orderLabel } from './setup-form';
import { card, primaryButton, QuantityInput, secondaryButton, shortDay, table, td, th, useSingleFlight, type ViewProps } from './shared';

export function TotalsView({ plan, patch }: ViewProps) {
  const { busy, run } = useSingleFlight();
  const rows = totalsOf(plan);
  const approved = plan.status === 'approved';
  const pending = plan.customers.filter(c => !c.reviewed).length;

  const editable = (type: 'otros' | 'consignacion', code: string, sku: { code: string; name: string }, date: string, who: string) => {
    const line = plan.lines.find(l => l.lineType === type && l.customerCode === code && l.sku === sku.code && l.deliveryDate === date);
    if (!line) return '—';
    if (approved) return line.final;
    return (
      <QuantityInput key={line.id} label={`${who}, ${sku.name}, ${shortDay(date)}`} value={line.final} suggested={line.suggested}
        onSave={final => patch({ action: 'lines', changes: [{ lineId: line.id, final }] })} />
    );
  };

  return (
    <div className="flex flex-col gap-4">
      <section className={`${card} overflow-x-auto`}>
        <h2 className="p-4 text-lg font-semibold text-gray-900">
          {approved && plan.orderNumber
            ? <>Orden de producción {orderLabel(plan.orderNumber)} <span className="print:hidden">· Aprobada por {plan.approvedBy ?? ''}</span></>
            : 'Total a hornear'}
        </h2>
        {approved && (
          <p className="hidden px-4 pb-3 text-sm text-gray-800 print:block">
            Horneado {plan.bakeDate} · Entrega {plan.deliveryDates.map(shortDay).join(' y ')} · Aprobada por {plan.approvedBy ?? ''}
            {plan.approvedAt ? ` el ${localIsoDate(new Date(plan.approvedAt)).split('-').reverse().join('/')}` : ''}
          </p>
        )}
        <table className={table}>
          <thead>
            <tr>
              <th scope="col" className={th}>SKU</th>
              {plan.deliveryDates.map(d => <th key={d} scope="col" className={th}>{shortDay(d)}</th>)}
              <th scope="col" className={th}>Hornear</th>
              <th scope="col" className={`${th} print:hidden`}>Error típico</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(r => (
              <tr key={r.sku}>
                <th scope="row" className={`${td} font-medium text-gray-900`}>{r.name}</th>
                {plan.deliveryDates.map(d => <td key={d} className={td}>{r.byDate[d].total}</td>)}
                <td className={`${td} font-bold`}>{r.total}</td>
                <td className={`${td} print:hidden`}>{r.error === null ? 'Sin datos' : `±${Math.round(r.error * 100)}%`}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row" className={`${td} font-bold`}>Total</th>
              {plan.deliveryDates.map(d => <td key={d} className={`${td} font-bold`}>{rows.reduce((t, r) => t + r.byDate[d].total, 0)}</td>)}
              <td className={`${td} font-bold`}>{rows.reduce((t, r) => t + r.total, 0)}</td>
              <td className={`${td} print:hidden`} />
            </tr>
          </tfoot>
        </table>
      </section>

      {plan.deliveryDates.map(date => (
        <section key={date} className={`${card} overflow-x-auto print:hidden`}>
          <h3 className="p-4 text-sm font-semibold text-gray-900">Desglose {shortDay(date)}</h3>
          <table className={table}>
            <thead>
              <tr>
                <th scope="col" className={th}>SKU</th>
                <th scope="col" className={th}>Clientes</th>
                <th scope="col" className={th}>Otros clientes</th>
                {plan.chains.map(c => <th key={c.code} scope="col" className={th}>{c.name} (consignación)</th>)}
                <th scope="col" className={th}>Total</th>
              </tr>
            </thead>
            <tbody>
              {plan.skus.map(sku => {
                const cell = rows.find(r => r.sku === sku.code)!.byDate[date];
                return (
                  <tr key={sku.code}>
                    <th scope="row" className={`${td} font-medium text-gray-900`}>{sku.name}</th>
                    <td className={td}>{cell.regular}</td>
                    <td className={td}>{editable('otros', '', sku, date, 'Otros clientes')}</td>
                    {plan.chains.map(c => <td key={c.code} className={td}>{editable('consignacion', c.code, sku, date, c.name)}</td>)}
                    <td className={`${td} font-semibold`}>{cell.total}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      ))}

      <div className="flex flex-wrap items-center justify-end gap-3 print:hidden">
        {approved && <button type="button" className={primaryButton} onClick={() => window.print()}>Imprimir orden</button>}
        {!approved && pending > 0 && <span className="text-sm text-gray-600">{pending} clientes sin revisar usan la cantidad sugerida.</span>}
        {approved
          ? <button type="button" className={secondaryButton} disabled={busy} onClick={() => run(() => patch({ action: 'reopen' }))}>Reabrir plan</button>
          : <button type="button" className={primaryButton} disabled={busy} onClick={() => run(() => patch({ action: 'approve' }))}>Aprobar y crear orden</button>}
      </div>
    </div>
  );
}
