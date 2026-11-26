'use client';

import { ResponsiveContainer, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip } from 'recharts';
import type { LateBucket } from '@/lib/cxc/retentions';
import { bucketLabels, bucketTitle, TREND_UNIT_LABEL, type BucketMode } from '../../lib/granularity';
import { amountOrNoData, plural } from '../../lib/cxc-format';
import type { CxcRetentionOverview, Currency } from '../../types';

const BUCKET_LABEL: Record<LateBucket, string> = {
  en_plazo: 'En plazo',
  '1': '1 mes de atraso',
  '2': '2 meses de atraso',
  '3+': '3+ meses de atraso',
};
const BUCKET_TONE: Record<LateBucket, string> = {
  en_plazo: 'text-green-700',
  '1': 'text-yellow-600',
  '2': 'text-orange-600',
  '3+': 'text-red-700',
};

function pct(n: number | null): string {
  return n === null ? '—' : `${(n * 100).toFixed(0)}%`;
}

// Retenciones por recibir, by how many monthly VAT declarations late they already are (deadline = end of the
// invoice's month), plus how fast retenciones have historically arrived (retención DSO by invoice month).
export function RetentionPanel({ data, currency, mode }: { data: CxcRetentionOverview | null; currency: Currency; mode: BucketMode }) {
  if (data === null) {
    return <div className="h-40 flex items-center justify-center text-sm text-gray-400">Sin datos disponibles todavía.</div>;
  }
  const labels = bucketLabels(mode, data.dsoTrend.map(p => p.bucket));
  const trend = data.dsoTrend.map((p, i) => ({ label: labels[i], title: bucketTitle(mode, p.bucket), dias: p.days }));
  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
      <div className="bg-white border border-gray-300 rounded-lg shadow-sm p-4">
        <h2 className="text-sm font-bold text-gray-900">Retenciones por recibir, por atraso</h2>
        <p className="text-xs text-gray-500 mb-3">
          Cada mes de atraso es una declaración mensual de IVA más de devaluación: la retención debe registrarse dentro del mes de la factura.
        </p>
        <ul className="divide-y divide-gray-100">
          {data.lateBuckets.map(b => (
            <li key={b.bucket} className="flex items-center justify-between py-2 text-sm">
              <span className={`font-medium ${BUCKET_TONE[b.bucket]}`}>{BUCKET_LABEL[b.bucket]}</span>
              <span className="text-gray-500">{plural(b.count, 'factura', 'facturas')}</span>
              <span className="font-semibold text-gray-900">{amountOrNoData(b.amount, currency)}</span>
            </li>
          ))}
        </ul>
      </div>
      <div className="bg-white border border-gray-300 rounded-lg shadow-sm p-4">
        <h2 className="text-sm font-bold text-gray-900">DSO de retenciones</h2>
        <p className="text-xs text-gray-500 mb-3">
          Días promedio (ponderado por monto) de la factura a su última retención, por {TREND_UNIT_LABEL[mode]} de registro de la retención. A tiempo:{' '}
          {pct(data.dso.pctInMonth)} de {data.dso.invoices} facturas con retención.
        </p>
        {trend.length === 0 ? (
          <div className="h-40 flex items-center justify-center text-sm text-gray-400">Sin retenciones recibidas en el período.</div>
        ) : (
          <ResponsiveContainer width="100%" height={220}>
            <LineChart data={trend}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
              <XAxis dataKey="label" tick={{ fontSize: 12 }} />
              <YAxis tick={{ fontSize: 12 }} />
              <Tooltip
                formatter={(v: unknown) => (v === null ? 'Sin datos' : `${Number(v).toFixed(1)} días`)}
                labelFormatter={(label, payload) => payload?.[0]?.payload?.title ?? label}
              />
              <Line type="monotone" dataKey="dias" name="DSO retenciones (días)" stroke="#7c3aed" strokeWidth={2} dot connectNulls={false} />
            </LineChart>
          </ResponsiveContainer>
        )}
      </div>
    </div>
  );
}
