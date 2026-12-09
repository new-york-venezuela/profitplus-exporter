'use client';

import type { ReactNode } from 'react';
import { BASIS_NOUN, salesProjection, unitsView, type SalesBasis } from '@/lib/seguimiento/basis';
import type { RootMetrics, WeekCell, WeekHeader } from '@/lib/seguimiento/types';
import { moneyLabel, priceLabel, usdLabel } from '../../lib/format';
import type { Currency } from '../../types';
import { pct, units } from './fmt';
import { goalStatus, quotaNote, StatusBadge, type BadgeStatus } from './status-badge';

interface MatrixRow {
  label: string;
  week: (w: WeekCell) => ReactNode;
  total: ReactNode;
}

function Estimado({ root, basis }: { root: RootMetrics; basis: SalesBasis }) {
  const projection = salesProjection(root, basis).projected;
  // Always USD: the goal is a USD figure, so a Bs. projection beside it would read as a mismatch.
  const quotaUsd = root.salesQuotaUsd;
  const unitsQuota = root.unitsQuota ?? null;
  const projectedUnits = unitsView(root, basis).projected;
  const line = (label: string, value: string, goal: string | null, status: BadgeStatus, note: string | null) => (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className="text-gray-500 w-40">{label}</span>
      <span className="font-semibold text-gray-900">{value}</span>
      {goal === null
        ? <span className="text-xs text-gray-500">Sin meta</span>
        : <>
            <span className="text-xs text-gray-500">({goal})</span><StatusBadge status={status} />
            {note && <span className="text-xs text-gray-500">{note}</span>}
          </>}
    </div>
  );
  return (
    <section aria-label="Estimado" className="space-y-1">
      <h4 className="text-xs font-semibold uppercase text-gray-500">Estimado al cierre del mes</h4>
      {line(
        `Proyección unidades (${BASIS_NOUN[basis]})`,
        projectedUnits === null ? '—' : units(projectedUnits),
        unitsQuota !== null && unitsQuota > 0 ? `meta ${units(unitsQuota)}` : null,
        goalStatus(projectedUnits, unitsQuota),
        quotaNote(root.quotaShared, root.unitsQuotaPartial),
      )}
      {line(
        `Proyección USD (${BASIS_NOUN[basis]})`,
        projection ? moneyLabel(projection, 'usd') : '—',
        quotaUsd !== null && quotaUsd > 0 ? `meta ${usdLabel(quotaUsd)}` : null,
        goalStatus(projection?.usd, quotaUsd),
        quotaNote(root.quotaShared, root.quotaPartial),
      )}
    </section>
  );
}

function Categories({ root, currency, basis }: { root: RootMetrics; currency: Currency; basis: SalesBasis }) {
  if (root.mix.length === 0) return <div className="text-xs text-gray-400">Sin ventas por categoría.</div>;
  // Same linear projection as the root's, applied to each line's amount on the selected basis.
  const net = basis === 'neta';
  const amountOf = (s: RootMetrics['mix'][number]) => (net ? { bs: s.sales.bs - s.returns.bs, usd: s.sales.usd === null ? null : s.sales.usd - (s.returns.usd ?? 0) } : s.sales);
  const base = net ? root.net : root.sales;
  const proj = salesProjection(root, basis).projected;
  const factor = proj && base.bs > 0 ? proj.bs / base.bs : null;
  return (
    <table aria-label="Categorías" className="min-w-full text-xs">
      <thead>
        <tr className="text-gray-500 text-left">
          <th className="pr-4 py-1">Categoría</th>
          <th className="pr-4 py-1 text-right">{net ? 'Netas' : 'Brutas'}</th>
          <th className="pr-4 py-1 text-right">% del total</th>
          <th className="py-1 text-right">Proyección</th>
        </tr>
      </thead>
      <tbody>
        {root.mix.map(s => (
          <tr key={s.line} className="border-t border-gray-100 text-gray-700">
            <th scope="row" className="pr-4 py-1 text-left font-normal">{s.line}</th>
            <td className="pr-4 py-1 text-right">{moneyLabel(amountOf(s), currency)}</td>
            <td className="pr-4 py-1 text-right">{pct(base.bs > 0 ? amountOf(s).bs / base.bs : null)}</td>
            <td className="py-1 text-right">
              {factor === null ? '—' : moneyLabel({ bs: amountOf(s).bs * factor, usd: amountOf(s).usd === null ? null : (amountOf(s).usd as number) * factor }, currency)}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// Weekly "Real" block (Sem 1..5 + Total), then the Estimado block and the category list, for one root of any kind.
export function WeeklyMatrix({ root, headers, currency, basis }: {
  root: RootMetrics;
  basis: SalesBasis;
  headers: WeekHeader[];
  currency: Currency;
}) {
  const cur = currency === 'usd' ? 'USD' : 'Bs.';
  // The Total column reads the root's own month totals (the grid row's figures), not a sum of the week cells:
  // that keeps a missing USD rate as "—" instead of $0 and covers the same span as the grid.
  // Month-distinct active customers, counted over the same assigned group as customerCount. A response cached
  // before the field existed has it undefined: show a dash rather than a guess.
  const activeInMonth = typeof root.activeCustomers === 'number' ? root.activeCustomers : null;

  const rows: MatrixRow[] = [
    { label: 'Clientes asignados', week: w => w.assigned, total: root.customerCount },
    { label: 'Clientes activos', week: w => w.active, total: activeInMonth ?? '—' },
    {
      label: '% activos', week: w => pct(w.pct),
      total: pct(activeInMonth !== null && root.customerCount > 0 ? activeInMonth / root.customerCount : null),
    },
    { label: `Brutas ${cur}`, week: w => moneyLabel(w.sales, currency), total: moneyLabel(root.sales, currency) },
    { label: 'Brutas unidades', week: w => units(w.units), total: units(root.units) },
    { label: `Devoluciones ${cur}`, week: w => moneyLabel(w.returns, currency), total: moneyLabel(root.returns, currency) },
    { label: 'Devoluciones unidades', week: w => units(w.returnUnits), total: units(root.returnUnits) },
    { label: `Netas ${cur}`, week: w => moneyLabel(w.net, currency), total: moneyLabel(root.net, currency) },
    { label: 'Netas unidades', week: w => units(w.units - w.returnUnits), total: units(root.netUnits) },
    {
      label: 'Precio promedio', week: w => (w.avgPrice ? priceLabel(w.avgPrice, currency) : '—'),
      total: root.avgPrice ? priceLabel(root.avgPrice, currency) : '—',
    },
  ];

  return (
    <div className="space-y-4">
      <div className="overflow-x-auto">
        <table aria-label="Real por semana" className="min-w-full text-xs">
          <thead>
            <tr className="text-gray-500">
              <th className="pr-4 py-1 text-left font-semibold">Real (brutas, devoluciones y netas)</th>
              {root.weeks.map((w, i) => {
                const h = headers[i];
                return (
                  <th key={w.yearWeek} className="px-2 py-1 text-right" title={h ? `${h.label}: ${h.weekStart} a ${h.weekEnd}${h.isFuture ? ' (futura)' : ''}` : undefined}>
                    Sem {i + 1}
                  </th>
                );
              })}
              <th className="pl-2 py-1 text-right">Total</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(r => (
              <tr key={r.label} className="border-t border-gray-100 text-gray-700">
                <th scope="row" className="pr-4 py-1 text-left font-normal text-gray-600">{r.label}</th>
                {root.weeks.map((w, i) => (
                  <td key={w.yearWeek} className="px-2 py-1 text-right tabular-nums">
                    {headers[i]?.isFuture ? '' : r.week(w)}
                  </td>
                ))}
                <td className="pl-2 py-1 text-right font-medium text-gray-900 tabular-nums">{r.total}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-1 text-[11px] text-gray-500">La semana actual es parcial; las semanas futuras quedan en blanco.</p>
      </div>
      <Estimado root={root} basis={basis} />
      <section aria-label="Categorías por línea" className="space-y-1">
        <h4 className="text-xs font-semibold uppercase text-gray-500">Categorías ({BASIS_NOUN[basis]} por línea)</h4>
        <Categories root={root} currency={currency} basis={basis} />
      </section>
    </div>
  );
}
