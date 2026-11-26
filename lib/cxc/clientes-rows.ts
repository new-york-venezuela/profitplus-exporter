// Pure assembly of the CxC customer table (one row per casa matriz, or per store). No I/O.
// Spec: docs/superpowers/specs/2026-11-26-cxc-iva-retenciones-design.md
import type { CxcClientRow, CxcInvoiceRow } from '@/app/(app)/analitica/types';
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
}

type Dual = { bs: number; usd: number | null };

function dual(bs: number, rate: number | null): Dual {
  const rounded = Math.round(bs * 100) / 100;
  return { bs: rounded, usd: rate === null ? (rounded === 0 ? 0 : null) : Math.round((rounded / rate) * 100) / 100 };
}

export function buildClientRows(rows: ClientInvoiceSqlRow[], rate: number | null, snapshotDate: string): CxcClientRow[] {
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
        saldo: dual(r.saldo, rate),
        subtotal: r.subtotal === null ? null : dual(r.subtotal, rate),
        vat: r.vat === null ? null : dual(r.vat, rate),
        retentionPending: pending === null || legacy ? null : dual(pending, rate),
        monthsLate: late,
        missing: splits[i].missing,
      };
    }).sort((a, b) => (b.monthsLate ?? -1) - (a.monthsLate ?? -1) || String(a.invoiceDate).localeCompare(String(b.invoiceDate)));

    const lates = invoices.map(i => i.monthsLate).filter((m): m is number => m !== null);
    const retentionPendingBs = splits.reduce((s, x) => s + (x.pending ?? 0), 0);
    const row: CxcClientRow = {
      key: first.key,
      name: first.name,
      rif: first.rif,
      stores: new Set(group.map(r => r.customerCode)).size,
      agentStores: agentCodes.size,
      openInvoices: group.length,
      withoutRetention: splits.filter(s => s.missing).length,
      subtotal: legacy ? null : dual(group.reduce((s, r) => s + (r.subtotal ?? 0), 0), rate),
      vat: legacy ? null : dual(group.reduce((s, r) => s + (r.vat ?? 0), 0), rate),
      retentionPending: !hasAgent || legacy ? null : dual(retentionPendingBs, rate),
      cashPending: legacy ? null : dual(splits.reduce((s, x) => s + x.cash, 0), rate),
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
