'use client';

import { CartesianGrid, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis, Legend } from 'recharts';
import type { DwhPriceRow } from '@/lib/purchase-prices/dwh-view';

const SIN_DATOS = 'Sin datos';
const usd = (v: number) => `$${v.toFixed(v < 1 ? 3 : 2)}`;
const qty = (v: number) => (v >= 100 ? Math.round(v).toLocaleString('es-VE') : v.toLocaleString('es-VE', { maximumFractionDigits: 1 }));

// Color AND shape per supplier, so the chart never relies on color alone.
const COLORS = ['#2563eb', '#dc2626', '#059669', '#d97706', '#7c3aed', '#0891b2', '#be185d', '#475569'];
const SHAPES = ['circle', 'square', 'triangle', 'diamond', 'cross', 'star', 'wye', 'circle'] as const;

export function purchaseTooltipText(p: { date: string; supplier: string; priceUsd: number; quantity: number }, unidad: string): string {
  return `${p.date} · ${p.supplier} · ${usd(p.priceUsd)} · ${qty(p.quantity)} ${unidad}`;
}

const dayNumber = (key: string) => Date.parse(`${key}T00:00:00Z`);

function StockLines({ row }: { row: DwhPriceRow }) {
  const st = row.stock;
  const total = st?.total == null ? SIN_DATOS : `${qty(st.total)} ${st.unit}`;
  const coverage = st?.coverageDays == null ? SIN_DATOS : `~${Math.round(st.coverageDays)} días`;
  return (
    <div className="space-y-0.5">
      <p className="text-sm text-gray-800">Inventario: {total} · Cobertura: {coverage}</p>
      {st && st.byWarehouse.length > 0 ? (
        <p className="text-xs text-gray-600">{st.byWarehouse.map(w => `${w.warehouse} ${qty(w.stock)} ${w.unit}`).join(' · ')}</p>
      ) : null}
    </div>
  );
}

export function ItemDetailPanel({ row }: { row: DwhPriceRow }) {
  const d = row.detail;
  const notes = (
    <>
      {row.lastSupplier ? <p className="text-xs text-gray-600">Último proveedor: {row.lastSupplier}</p> : null}
      {row.nota ? <p className="text-xs text-gray-600">{row.nota}</p> : null}
    </>
  );
  if (!d) return <div className="space-y-1 p-3">{row.motivo ? <p className="text-xs text-gray-600">{row.motivo}</p> : null}<StockLines row={row} />{notes}</div>;

  const { frequency: f, stability: s } = d;
  const supplierNames = d.suppliers.map(x => x.supplier);

  return (
    <div className="space-y-3 p-3">
      <StockLines row={row} />
      <p className="text-sm text-gray-800">
        {f.purchases} {f.purchases === 1 ? 'compra' : 'compras'} en 12 meses ·{' '}
        cada {f.medianGapDays == null ? SIN_DATOS : `${qty(f.medianGapDays)} días`} ·{' '}
        {f.avgQtyPerPurchase == null ? SIN_DATOS : `${qty(f.avgQtyPerPurchase)} ${row.unidad} por compra`} ·{' '}
        {f.qtyPerDay == null ? SIN_DATOS : `${qty(f.qtyPerDay)} ${row.unidad} por día`}
      </p>
      <p className="text-sm text-gray-800">
        Precio: {s ? `${usd(s.minUsd)} – ${usd(s.maxUsd)}` : SIN_DATOS} · Variación {s?.cv == null ? SIN_DATOS : `±${(s.cv * 100).toFixed(1)}%`}
      </p>

      <figure aria-label="Gráfico de precio por compra" className="h-56 w-full">
        <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 640, height: 224 }}>
          <ScatterChart margin={{ top: 8, right: 16, bottom: 8, left: 0 }}>
            <CartesianGrid strokeDasharray="3 3" />
            <XAxis dataKey="t" type="number" scale="time" domain={['dataMin', 'dataMax']} tickFormatter={(t: number) => new Date(t).toISOString().slice(0, 10)} tick={{ fontSize: 11 }} />
            <YAxis dataKey="priceUsd" type="number" domain={['auto', 'auto']} tickFormatter={(v: number) => usd(v)} tick={{ fontSize: 11 }} width={56} />
            <Tooltip
              content={({ active, payload }) => {
                const p = active ? (payload?.[0]?.payload as { date: string; supplier: string; priceUsd: number; quantity: number } | undefined) : undefined;
                return p ? <div className="rounded border border-gray-300 bg-white px-2 py-1 text-xs shadow">{purchaseTooltipText(p, row.unidad)}</div> : null;
              }}
            />
            <Legend />
            {supplierNames.map((name, i) => (
              <Scatter
                key={name}
                name={name}
                data={d.series.filter(p => p.supplier === name).map(p => ({ ...p, t: dayNumber(p.date) }))}
                fill={COLORS[i % COLORS.length]}
                shape={SHAPES[i % SHAPES.length]}
                line
              />
            ))}
          </ScatterChart>
        </ResponsiveContainer>
      </figure>

      <table aria-label="Compras por proveedor" className="w-full text-xs">
        <thead>
          <tr className="text-left text-gray-600">
            <th scope="col" className="py-1 pr-2 font-semibold">Proveedor</th>
            <th scope="col" className="py-1 pr-2 text-right font-semibold">Compras</th>
            <th scope="col" className="py-1 pr-2 text-right font-semibold">Promedio</th>
            <th scope="col" className="py-1 text-right font-semibold">Último</th>
          </tr>
        </thead>
        <tbody>
          {d.suppliers.map(x => (
            <tr key={x.supplier} className="border-t border-gray-100">
              <td className="py-1 pr-2">{x.supplier}</td>
              <td className="py-1 pr-2 text-right tabular-nums">{x.purchases}</td>
              <td className="py-1 pr-2 text-right tabular-nums">{usd(x.avgUsd)}</td>
              <td className="py-1 text-right tabular-nums">{usd(x.lastUsd)} <span className="text-gray-400">{x.lastDate}</span></td>
            </tr>
          ))}
        </tbody>
      </table>
      {notes}
    </div>
  );
}
