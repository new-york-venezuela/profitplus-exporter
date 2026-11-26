'use client';

import { useEffect, useState } from 'react';
import {
  ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Cell,
  LineChart, Line, AreaChart, Area, Legend,
} from 'recharts';
import { money, moneyLabel, moneyTooltip } from '../lib/format';
import { bucketLabels, bucketTitle, TREND_UNIT_LABEL } from '../lib/granularity';
import type { Granularity } from '../lib/granularity';
import { splitOverdue } from '../lib/cxc-trends';
import { CxcClientesTable } from '../components/cxc/clientes-table';
import { RetentionPanel } from '../components/cxc/retention-panel';
import { amountOrNoData, plural } from '../lib/cxc-format';
import type { AgingBucketRow, Currency, CxcResponse, DateRange, DebtConcentrationResponse, CxcClientesResponse } from '../types';

const BUCKET_ORDER = ['Current', '1-30', '31-60', '61-90', '>90'];
const BUCKET_COLORS: Record<string, string> = {
  Current: '#16a34a',
  '1-30': '#84cc16',
  '31-60': '#eab308',
  '61-90': '#f97316',
  '>90': '#dc2626',
};

// Collection-priority chart: the most severe overdue bucket starts at the axis
// (dark red, oldest first) and the not-yet-due part is drawn last in neutral
// grey, so bar length from the axis reads as urgency.
const CONCENTRATION_STACK: { bucket: string; name: string; color: string }[] = [
  { bucket: '>90', name: '>90 días', color: '#7f1d1d' },
  { bucket: '61-90', name: '61-90 días', color: '#b91c1c' },
  { bucket: '31-60', name: '31-60 días', color: '#ef4444' },
  { bucket: '1-30', name: '1-30 días', color: '#fca5a5' },
  { bucket: 'Current', name: 'Al corriente', color: '#d1d5db' },
];

function pct(n: number | null): string {
  if (n === null) return '—';
  return `${(n * 100).toFixed(1)}%`;
}

function formatSnapshotDate(key: number | null): string {
  if (key === null) return 'sin datos';
  const s = String(key);
  return `${s.slice(6, 8)}/${s.slice(4, 6)}/${s.slice(0, 4)}`;
}

function KpiCard({ label, value, tone, title, subtitle }: { label: string; value: string; tone?: 'default' | 'warn'; title?: string; subtitle?: string }) {
  return (
    <div className="bg-white border border-gray-300 rounded-lg shadow-sm p-4" title={title}>
      <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-1">{label}</p>
      <p className={`text-2xl font-bold ${tone === 'warn' ? 'text-orange-600' : 'text-gray-900'}`}>{value}</p>
      {subtitle && <p className="text-xs mt-1 text-gray-500">{subtitle}</p>}
    </div>
  );
}

function ChartCard({ title, subtitle, children }: { title: string; subtitle?: string; children: React.ReactNode }) {
  return (
    <div className="bg-white border border-gray-300 rounded-lg shadow-sm p-4">
      <h2 className="text-sm font-bold text-gray-900">{title}</h2>
      {subtitle && <p className="text-xs text-gray-500 mb-3">{subtitle}</p>}
      {!subtitle && <div className="mb-3" />}
      {children}
    </div>
  );
}

function EmptyState({ message }: { message?: string }) {
  return (
    <div className="h-40 flex items-center justify-center text-sm text-gray-400 text-center px-4">
      {message ?? 'Sin datos disponibles todavía.'}
    </div>
  );
}

export default function TabCxc({ dateRange, currency, granularity }: { dateRange: DateRange; currency: Currency; granularity: Granularity }) {
  const [data, setData] = useState<CxcResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [clienteDimension, setClienteDimension] = useState<'cliente_entidad' | 'cliente_tienda'>('cliente_entidad');
  const [debtConcentration, setDebtConcentration] = useState<DebtConcentrationResponse | null>(null);
  const [debtConcentrationLoading, setDebtConcentrationLoading] = useState<boolean>(true);
  const [debtConcentrationError, setDebtConcentrationError] = useState<string | null>(null);
  const [clientes, setClientes] = useState<CxcClientesResponse | null>(null);
  const [clientesLoading, setClientesLoading] = useState<boolean>(true);
  const [clientesError, setClientesError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setError(null);
      setLoading(true);
      try {
        const params = new URLSearchParams({ clienteDimension, dateRange, granularity });
        const res = await fetch(`/api/dwh/cxc?${params.toString()}`);
        if (cancelled) return;
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          setError(body.error ?? 'Error desconocido');
          return;
        }
        const body: CxcResponse = await res.json();
        if (cancelled) return;
        setData(body);
      } catch {
        if (!cancelled) setError('No se pudo conectar con el servidor');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [clienteDimension, dateRange, granularity]);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setDebtConcentrationError(null);
      setDebtConcentrationLoading(true);
      try {
        const params = new URLSearchParams({ clienteDimension, section: 'debtConcentration' });
        const res = await fetch(`/api/dwh/cxc?${params.toString()}`);
        if (cancelled) return;
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          setDebtConcentrationError(body.error ?? 'Error desconocido');
          return;
        }
        setDebtConcentration(await res.json());
      } catch {
        if (!cancelled) setDebtConcentrationError('No se pudo conectar con el servidor');
      } finally {
        if (!cancelled) setDebtConcentrationLoading(false);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [clienteDimension]);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setClientesError(null);
      setClientesLoading(true);
      try {
        const params = new URLSearchParams({ clienteDimension, section: 'clientes' });
        const res = await fetch(`/api/dwh/cxc?${params.toString()}`);
        if (cancelled) return;
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          setClientesError(body.error ?? 'Error desconocido');
          return;
        }
        setClientes(await res.json());
      } catch {
        if (!cancelled) setClientesError('No se pudo conectar con el servidor');
      } finally {
        if (!cancelled) setClientesLoading(false);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [clienteDimension]);

  if (loading) {
    return <div className="p-6 text-sm text-gray-500">Cargando…</div>;
  }

  if (error) {
    return (
      <div className="p-6">
        <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded px-4 py-3">{error}</p>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="p-6">
        <EmptyState />
      </div>
    );
  }

  const retention = data.retention;
  const orderedBuckets = BUCKET_ORDER
    .map(bucket => data.agingBuckets.find(b => b.bucket === bucket))
    .filter((b): b is AgingBucketRow => b !== undefined);
  const agingData = orderedBuckets.map(b => ({ bucket: b.bucket, Monto: currency === 'usd' ? b.amount.usd : b.amount.bs }));

  const trendTitle = (bucket: string, snapshotDateKey: number) =>
    `${bucketTitle(data.trendMode, bucket)} · snapshot ${formatSnapshotDate(snapshotDateKey)}`;
  const dsoLabels = bucketLabels(data.trendMode, data.dsoTrend.map(r => r.bucket));
  const dsoChartData = data.dsoTrend.map((r, i) => ({
    label: dsoLabels[i],
    title: trendTitle(r.bucket, r.snapshotDateKey),
    dso: r.dso,
  }));
  const agingTrendLabels = bucketLabels(data.trendMode, data.agingTrend.map(r => r.bucket));
  const agingTrendChartData = data.agingTrend.map((row, i) => {
    const flat: Record<string, string | number | null> = {
      label: agingTrendLabels[i],
      title: trendTitle(row.bucket, row.snapshotDateKey),
    };
    for (const bucket of BUCKET_ORDER) {
      const amount = row.buckets.find(b => b.bucket === bucket)?.amount;
      flat[bucket] = amount === undefined ? 0 : (currency === 'usd' ? amount.usd : amount.bs);
    }
    return flat;
  });

  const totalOutstandingBs = data.agingBuckets.reduce((sum, b) => sum + b.amount.bs, 0);
  const totalOutstandingUsd = data.agingBuckets.every(b => b.amount.usd === null)
    ? null
    : data.agingBuckets.reduce((sum, b) => sum + (b.amount.usd ?? 0), 0);

  return (
    <div className="p-6 max-w-7xl space-y-6">
      {/* KPI row */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <KpiCard label="Saldo total pendiente" value={moneyLabel({ bs: totalOutstandingBs, usd: totalOutstandingUsd }, currency)} />
        <KpiCard
          label="Efectivo esperado"
          value={amountOrNoData(retention?.cashPending ?? null, currency)}
          title="Saldo menos la retención de IVA que aún debe llegar como comprobante (subtotal + 25% del IVA en efectivo para contribuyentes especiales). En USD, cada factura a la tasa de su fecha de emisión."
        />
        <KpiCard
          label="Retenciones por recibir"
          value={amountOrNoData(retention?.retentionPending ?? null, currency)}
          title="75% del IVA de las facturas abiertas de contribuyentes especiales, menos lo ya registrado. En USD, cada factura a la tasa de su fecha de emisión."
        />
        <KpiCard
          label="% vencido"
          value={pct(data.overdueShare)}
          tone={data.overdueShare !== null && data.overdueShare > 0.3 ? 'warn' : 'default'}
        />
        <KpiCard label="Facturas impagas" value={retention ? String(retention.openInvoices) : 'Sin datos'} />
        <KpiCard
          label="Facturas sin retención"
          value={retention?.invoicesWithoutRetention != null ? String(retention.invoicesWithoutRetention) : 'Sin datos'}
          tone={retention?.invoicesWithoutRetention ? 'warn' : 'default'}
          title="Facturas abiertas de contribuyentes especiales con IVA y sin ninguna retención registrada."
        />
        <KpiCard
          label="DSO de retenciones"
          value={retention?.dso.days != null ? `${retention.dso.days.toFixed(1)} días` : 'Sin datos'}
          subtitle={retention ? `${plural(retention.dso.invoices, 'factura', 'facturas')} con retención` : undefined}
        />
        <KpiCard label="Corte del snapshot" value={formatSnapshotDate(data.snapshotDateKey)} />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* AR aging */}
        <ChartCard
          title="Antigüedad de saldos (AR Aging)"
          subtitle={`Corte al ${formatSnapshotDate(data.snapshotDateKey)}${data.overdueShare !== null ? ` — ${pct(data.overdueShare)} vencido` : ''}`}
        >
          {data.snapshotDateKey === null ? (
            <EmptyState message="Aún no se ha corrido el snapshot diario de cuentas por cobrar (fact.Fact_AR_Snapshot)." />
          ) : (
            <ResponsiveContainer width="100%" height={280}>
              <BarChart data={agingData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
                <XAxis dataKey="bucket" tick={{ fontSize: 12 }} />
                <YAxis tick={{ fontSize: 12 }} tickFormatter={v => money({ bs: v, usd: v }, currency)} />
                <Tooltip formatter={val => moneyTooltip(val, currency)} />
                <Bar dataKey="Monto" radius={[3, 3, 0, 0]}>
                  {agingData.map(d => (
                    <Cell key={d.bucket} fill={BUCKET_COLORS[d.bucket] ?? '#94a3b8'} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          )}
        </ChartCard>

        {/* Top debtors */}
        <div className="bg-white border border-gray-300 rounded-lg shadow-sm p-4">
          <div className="flex items-start justify-between gap-4 flex-wrap mb-3">
            <div>
              <h2 className="text-sm font-bold text-gray-900">Mayor concentración de crédito</h2>
              <p className="text-xs text-gray-500">Top 10 clientes por saldo pendiente — vencido vs. al corriente</p>
            </div>
            <div className="flex gap-1 bg-gray-100 border border-gray-200 rounded-lg p-1">
              <button
                onClick={() => setClienteDimension('cliente_entidad')}
                className={`px-3 py-1 text-sm font-medium rounded transition-colors ${clienteDimension === 'cliente_entidad' ? 'bg-blue-600 text-white' : 'text-gray-600 hover:bg-gray-50'}`}
              >
                Entidad
              </button>
              <button
                onClick={() => setClienteDimension('cliente_tienda')}
                className={`px-3 py-1 text-sm font-medium rounded transition-colors ${clienteDimension === 'cliente_tienda' ? 'bg-blue-600 text-white' : 'text-gray-600 hover:bg-gray-50'}`}
              >
                Tienda
              </button>
            </div>
          </div>
          {data.topDebtors.length === 0 ? (
            <EmptyState />
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full text-sm">
                <thead>
                  <tr className="border-b border-gray-200">
                    <th className="px-3 py-2 text-left text-xs font-semibold text-gray-600 uppercase">Cliente</th>
                    <th className="px-3 py-2 text-right text-xs font-semibold text-gray-600 uppercase">Saldo</th>
                    <th className="px-3 py-2 text-right text-xs font-semibold text-red-700 uppercase" title="Saldo en cualquier tramo ya vencido (1 día o más).">Vencido</th>
                    <th className="px-3 py-2 text-right text-xs font-semibold text-green-700 uppercase" title="Saldo que aún no vence.">Al corriente</th>
                    <th className="px-3 py-2 text-right text-xs font-semibold text-gray-600 uppercase">% vencido</th>
                    <th className="px-3 py-2 text-right text-xs font-semibold text-gray-600 uppercase">Días prom. de pago</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {data.topDebtors.map((d, i) => (
                    <tr key={d.name} className={i % 2 === 1 ? 'bg-gray-50' : undefined}>
                      <td className="px-3 py-2 text-gray-800">{d.name}</td>
                      <td className="px-3 py-2 text-right font-medium text-gray-900">
                        {moneyLabel(d.outstanding, currency)}
                      </td>
                      <td className="px-3 py-2 text-right font-medium text-red-700">{moneyLabel(d.overdue, currency)}</td>
                      <td className="px-3 py-2 text-right text-green-700">{moneyLabel(d.current, currency)}</td>
                      <td className="px-3 py-2 text-right text-gray-600">
                        {d.outstanding.bs > 0 ? pct(d.overdue.bs / d.outstanding.bs) : '—'}
                      </td>
                      <td className="px-3 py-2 text-right text-gray-600">
                        {d.avgDaysToPay !== null ? d.avgDaysToPay.toFixed(1) : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      <RetentionPanel data={retention} currency={currency} mode={data.trendMode} />

      {/* DSO trend */}
      <ChartCard
        title="Tendencia de DSO (Days Sales Outstanding)"
        subtitle={`Por ${TREND_UNIT_LABEL[data.trendMode]}, usando el último snapshot de cada período: saldo de cartera (con IVA) ÷ ventas con IVA menos devoluciones con IVA de los 90 días previos × 90. En Bs, por lo que la inflación del período puede sesgarlo.`}
      >
        {dsoChartData.length === 0 ? (
          <EmptyState message="No hay snapshots de cuentas por cobrar (fact.Fact_AR_Snapshot) en el período seleccionado." />
        ) : (
          <ResponsiveContainer width="100%" height={280}>
            <LineChart data={dsoChartData}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
              <XAxis dataKey="label" tick={{ fontSize: 12 }} />
              <YAxis tick={{ fontSize: 12 }} />
              <Tooltip
                formatter={(val: unknown) => (val === null ? 'Sin datos' : `${Number(val).toFixed(1)} días`)}
                labelFormatter={(label, payload) => payload?.[0]?.payload?.title ?? label}
              />
              <Line type="monotone" dataKey="dso" name="DSO (días)" stroke="#2563eb" strokeWidth={2} dot connectNulls={false} />
            </LineChart>
          </ResponsiveContainer>
        )}
      </ChartCard>

      {/* Aging trend */}
      <ChartCard
        title="Tendencia de antigüedad de saldos"
        subtitle={`Misma clasificación (Current/1-30/31-60/61-90/>90) que el corte actual, por ${TREND_UNIT_LABEL[data.trendMode]} (último snapshot de cada período)`}
      >
        {agingTrendChartData.length === 0 ? (
          <EmptyState message="No hay snapshots de cuentas por cobrar (fact.Fact_AR_Snapshot) en el período seleccionado." />
        ) : (
          <ResponsiveContainer width="100%" height={300}>
            <AreaChart data={agingTrendChartData}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
              <XAxis dataKey="label" tick={{ fontSize: 12 }} />
              <YAxis tick={{ fontSize: 12 }} tickFormatter={v => money({ bs: v, usd: v }, currency)} />
              <Tooltip formatter={val => moneyTooltip(val, currency)} labelFormatter={(label, payload) => payload?.[0]?.payload?.title ?? label} />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              {BUCKET_ORDER.map(bucket => (
                <Area
                  key={bucket}
                  type="monotone"
                  dataKey={bucket}
                  name={bucket}
                  stackId="aging"
                  stroke={BUCKET_COLORS[bucket]}
                  fill={BUCKET_COLORS[bucket]}
                  fillOpacity={0.7}
                  dot
                />
              ))}
            </AreaChart>
          </ResponsiveContainer>
        )}
      </ChartCard>

      {/* Debt concentration by customer */}
      <ChartCard
        title="Concentración de deuda por cliente"
        subtitle="Top 15 clientes por saldo vencido (mayor primero). Lo rojo ya venció — más oscuro, más antiguo; lo gris aún no vence. Para priorizar cobranza."
      >
        {debtConcentrationLoading ? (
          <div className="h-64 flex items-center justify-center text-sm text-gray-500">Cargando…</div>
        ) : debtConcentrationError ? (
          <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded px-4 py-3">{debtConcentrationError}</p>
        ) : !debtConcentration || debtConcentration.rows.length === 0 ? (
          <EmptyState />
        ) : (
          <ResponsiveContainer width="100%" height={Math.max(320, debtConcentration.rows.length * 32)}>
            <BarChart
              data={debtConcentration.rows.map(row => {
                const flat: Record<string, string | number> = { name: row.name };
                for (const { bucket } of CONCENTRATION_STACK) {
                  const amount = row.buckets.find(b => b.bucket === bucket)?.amount;
                  flat[bucket] = amount === undefined ? 0 : ((currency === 'usd' ? amount.usd : amount.bs) ?? 0);
                }
                return flat;
              })}
              layout="vertical"
              margin={{ left: 24 }}
            >
              <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
              <XAxis type="number" tick={{ fontSize: 12 }} tickFormatter={v => money({ bs: v, usd: v }, currency)} />
              <YAxis type="category" dataKey="name" tick={{ fontSize: 11 }} width={180} interval={0} />
              <Tooltip
                formatter={val => moneyTooltip(val, currency)}
                labelFormatter={label => {
                  const row = debtConcentration.rows.find(r => r.name === label);
                  if (!row) return label;
                  const split = splitOverdue(row.buckets);
                  const share = split.total.bs > 0 ? pct(split.overdue.bs / split.total.bs) : '—';
                  return `${label} — vencido ${moneyLabel(split.overdue, currency)} (${share} de su saldo)`;
                }}
              />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              {CONCENTRATION_STACK.map(({ bucket, name, color }) => (
                <Bar key={bucket} dataKey={bucket} name={name} stackId="debt" fill={color} />
              ))}
            </BarChart>
          </ResponsiveContainer>
        )}
      </ChartCard>

      {/* Customers: invoices and retenciones */}
      <ChartCard
        title="Clientes: facturas y retenciones"
        subtitle="Facturas abiertas por cliente (según el selector Entidad / Tienda), cuáles no tienen retención y lo que se debe por categoría: subtotal, IVA y retención. Los clientes que no retienen muestran N/A."
      >
        {clientesLoading ? (
          <div className="h-32 flex items-center justify-center text-sm text-gray-500">Cargando…</div>
        ) : clientesError ? (
          <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded px-4 py-3">{clientesError}</p>
        ) : (
          <CxcClientesTable rows={clientes?.rows ?? []} currency={currency} />
        )}
      </ChartCard>
    </div>
  );
}
