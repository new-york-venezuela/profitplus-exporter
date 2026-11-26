'use client';

import { DataTable, type Column } from '../clientes/data-table';
import { amountOrNoData } from '../../lib/cxc-format';
import type { CxcClientRow, CxcInvoiceRow, Currency, DualAmount } from '../../types';

const NA = 'N/A';

function late(months: number | null): string {
  if (months === null) return NA;
  if (months === 0) return 'En plazo';
  return `${months} ${months === 1 ? 'mes' : 'meses'}`;
}

function side(a: DualAmount | null, currency: Currency): number | null {
  return a === null ? null : currency === 'usd' ? a.usd : a.bs;
}

function InvoiceList({ invoices, currency }: { invoices: CxcInvoiceRow[]; currency: Currency }) {
  return (
    <table className="min-w-full text-xs">
      <thead>
        <tr className="text-left text-gray-500 uppercase">
          <th className="px-2 py-1">Factura</th>
          <th className="px-2 py-1">Tienda</th>
          <th className="px-2 py-1">Fecha</th>
          <th className="px-2 py-1 text-right">Saldo</th>
          <th className="px-2 py-1 text-right">Subtotal</th>
          <th className="px-2 py-1 text-right">IVA</th>
          <th className="px-2 py-1 text-right">Retención pendiente</th>
          <th className="px-2 py-1">Atraso</th>
        </tr>
      </thead>
      <tbody>
        {invoices.map(i => (
          <tr key={i.number} className="border-t border-gray-200">
            <td className="px-2 py-1 font-medium">{i.number}</td>
            <td className="px-2 py-1">{i.customerName}</td>
            <td className="px-2 py-1">{i.invoiceDate ?? '—'}</td>
            <td className="px-2 py-1 text-right">{amountOrNoData(i.saldo, currency)}</td>
            <td className="px-2 py-1 text-right">{amountOrNoData(i.subtotal, currency)}</td>
            <td className="px-2 py-1 text-right">{amountOrNoData(i.vat, currency)}</td>
            <td className="px-2 py-1 text-right">{i.retentionPending === null ? NA : amountOrNoData(i.retentionPending, currency)}</td>
            <td className="px-2 py-1">
              {late(i.monthsLate)}
              {i.missing && <span className="ml-2 rounded bg-red-100 px-1.5 py-0.5 text-red-700 font-medium">Sin retención</span>}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// One row per casa matriz (or store): open invoices, invoices still without retención, and what is owed by
// category (subtotal, IVA, retención). Retención columns read N/A for customers that do not withhold.
export function CxcClientesTable({ rows, currency }: { rows: CxcClientRow[]; currency: Currency }) {
  const columns: Column<CxcClientRow>[] = [
    {
      key: 'name', label: 'Casa matriz', sortValue: r => r.name,
      render: r => (<div><div className="font-medium">{r.name}</div>{r.rif && <div className="text-xs text-gray-500">{r.rif}</div>}</div>),
    },
    { key: 'open', label: 'Facturas abiertas', align: 'right', sortValue: r => r.openInvoices, render: r => r.openInvoices },
    {
      key: 'missing', label: 'Sin retención', align: 'right', title: 'Facturas con IVA de contribuyentes especiales sin retención registrada.',
      sortValue: r => (r.agentStores === 0 ? null : r.withoutRetention), render: r => (r.agentStores === 0 ? NA : r.withoutRetention),
    },
    { key: 'subtotal', label: 'Subtotal', align: 'right', sortValue: r => side(r.subtotal, currency), render: r => amountOrNoData(r.subtotal, currency) },
    { key: 'vat', label: 'IVA', align: 'right', sortValue: r => side(r.vat, currency), render: r => amountOrNoData(r.vat, currency) },
    {
      key: 'ret', label: 'Retención pendiente', align: 'right', sortValue: r => side(r.retentionPending, currency),
      render: r => (r.agentStores === 0 ? NA : amountOrNoData(r.retentionPending, currency)),
    },
    { key: 'cash', label: 'Efectivo pendiente', align: 'right', sortValue: r => side(r.cashPending, currency), render: r => amountOrNoData(r.cashPending, currency) },
    { key: 'late', label: 'Peor atraso', sortValue: r => r.worstMonthsLate, render: r => late(r.worstMonthsLate) },
  ];

  return (
    <DataTable
      columns={columns}
      rows={rows}
      rowKey={r => r.key}
      defaultSort={{ key: 'ret', dir: 'desc' }}
      searchText={r => `${r.name} ${r.rif ?? ''}`}
      exportFile={{
        name: 'cxc-clientes.csv',
        toRecord: r => ({
          Cliente: r.name,
          RIF: r.rif,
          'Facturas abiertas': r.openInvoices,
          'Sin retención': r.agentStores === 0 ? null : r.withoutRetention,
          [`Subtotal (${currency})`]: side(r.subtotal, currency),
          [`IVA (${currency})`]: side(r.vat, currency),
          [`Retención pendiente (${currency})`]: side(r.retentionPending, currency),
          [`Efectivo pendiente (${currency})`]: side(r.cashPending, currency),
          'Peor atraso (meses)': r.worstMonthsLate,
        }),
      }}
      emptyMessage="Sin facturas abiertas en el último snapshot."
      isExpandable={r => r.invoices.length > 0}
      renderExpanded={r => <InvoiceList invoices={r.invoices} currency={currency} />}
      pageSize={50}
    />
  );
}
