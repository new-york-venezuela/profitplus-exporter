// Pure assembly of the CxC customer table (one row per casa matriz, or per store). No I/O.
// Spec: docs/superpowers/specs/2026-11-26-cxc-iva-retenciones-design.md
import type { CxcClientRow, CxcInvoiceRow } from '@/app/(app)/analitica/types';
import { sumAmounts } from './money';
import { monthsLate, splitInvoice } from './retentions';

export interface ClientInvoiceSqlRow {
  key: string;
  name: string;
  rif: string | null;
  customerCode: string;
  customerName: string;
  invoiceNumber: string;
  invoiceDate: string | null; // YYYY-MM-DD
  saldo: number;
  subtotal: number | null; // null = snapshot predates the retención columns
  vat: number | null;
  retentionReceived: number | null;
  isAgent: boolean;
  rate: number | null; // USD rate of the invoice date; each amount converts at its own invoice's rate
}

export function buildClientRows(rows: ClientInvoiceSqlRow[], snapshotDate: string): CxcClientRow[] {
  const groups = new Map<string, ClientInvoiceSqlRow[]>();
  for (const r of rows) {
    const g = groups.get(r.key);
    if (g) g.push(r); else groups.set(r.key, [r]);
  }

  const built = Array.from(groups.values()).map(group => {
    const first = group[0];
    const legacy = group.some(r => r.subtotal === null);
    const agentCodes = new Set(group.filter(r => r.isAgent).map(r => r.customerCode));
    const hasAgent = agentCodes.size > 0;
    const splits = group.map(r => splitInvoice(r));

    const invoices: CxcInvoiceRow[] = group.map((r, i) => {
      const pending = splits[i].pending;
      const late = r.isAgent && pending !== null && pending > 0 && r.invoiceDate !== null
        ? monthsLate(r.invoiceDate, snapshotDate)
        : null;
      return {
        number: r.invoiceNumber,
        customerName: r.customerName,
        invoiceDate: r.invoiceDate,
        saldo: sumAmounts([{ bs: r.saldo, rate: r.rate }]),
        subtotal: r.subtotal === null ? null : sumAmounts([{ bs: r.subtotal, rate: r.rate }]),
        vat: r.vat === null ? null : sumAmounts([{ bs: r.vat, rate: r.rate }]),
        retentionPending: pending === null || legacy ? null : sumAmounts([{ bs: pending, rate: r.rate }]),
        monthsLate: late,
        missing: splits[i].missing,
      };
    }).sort((a, b) => (b.monthsLate ?? -1) - (a.monthsLate ?? -1) || String(a.invoiceDate).localeCompare(String(b.invoiceDate)));

    const lates = invoices.map(i => i.monthsLate).filter((m): m is number => m !== null);
    const of = (f: (i: number) => number) => sumAmounts(group.map((r, i) => ({ bs: f(i), rate: r.rate })));
    const row: CxcClientRow = {
      key: first.key,
      name: first.name,
      rif: first.rif,
      stores: new Set(group.map(r => r.customerCode)).size,
      agentStores: agentCodes.size,
      openInvoices: group.length,
      withoutRetention: splits.filter(s => s.missing).length,
      subtotal: legacy ? null : of(i => group[i].subtotal ?? 0),
      vat: legacy ? null : of(i => group[i].vat ?? 0),
      retentionPending: !hasAgent || legacy ? null : of(i => splits[i].pending ?? 0),
      cashPending: legacy ? null : of(i => splits[i].cash),
      worstMonthsLate: !hasAgent || legacy ? null : (lates.length ? Math.max(...lates) : 0),
      invoices,
    };
    return { row, saldo: group.reduce((s, r) => s + r.saldo, 0) };
  });

  built.sort((a, b) => {
    const pa = a.row.retentionPending?.bs ?? null;
    const pb = b.row.retentionPending?.bs ?? null;
    if (pa === null && pb !== null) return 1;
    if (pb === null && pa !== null) return -1;
    return (pb ?? 0) - (pa ?? 0) || b.saldo - a.saldo;
  });
  return built.map(b => b.row);
}
