// Pure assembly of the CxC retención overview from the latest AR snapshot rows and the
// retención-timeliness cohorts. No I/O. Spec: docs/superpowers/specs/2026-11-26-cxc-iva-retenciones-design.md
import type { CxcRetentionOverview } from '@/app/(app)/analitica/types';
import { lateBucket, monthsLate, splitInvoice, type LateBucket } from './retentions';

export interface OpenInvoiceRow {
  saldo: number;
  subtotal: number | null; // null = snapshot predates the retención columns
  vat: number | null;
  isAgent: boolean;
  retentionReceived: number | null;
  invoiceDate: string | null; // YYYY-MM-DD
}

export interface CohortRow {
  month: string; // YYYY-MM of the invoice
  receivedInvoices: number;
  receivedAmount: number;
  weightedDays: number | null; // amount-weighted days from invoice to last retención
  inMonthCount: number; // invoices whose last retención landed on or before the month-end deadline
}

type Dual = { bs: number; usd: number | null };

const BUCKETS: LateBucket[] = ['en_plazo', '1', '2', '3+'];

// A SUM over nothing is 0 (not unknown); with no rate a non-zero Bs amount has no USD figure.
function dual(bs: number, rate: number | null): Dual {
  const rounded = Math.round(bs * 100) / 100;
  return { bs: rounded, usd: rate === null ? (rounded === 0 ? 0 : null) : Math.round((rounded / rate) * 100) / 100 };
}

export function buildRetentionOverview(
  rows: OpenInvoiceRow[],
  cohort: CohortRow[],
  rate: number | null,
  snapshotDate: string,
): CxcRetentionOverview {
  const legacy = rows.some(r => r.subtotal === null);
  const sum = (f: (r: OpenInvoiceRow) => number): number => rows.reduce((s, r) => s + f(r), 0);
  const splits = rows.map(r => splitInvoice(r));

  const buckets = BUCKETS.map(bucket => ({ bucket, count: 0, bs: 0 }));
  if (!legacy) {
    rows.forEach((r, i) => {
      const pending = splits[i].pending;
      if (!r.isAgent || !pending || pending <= 0 || r.invoiceDate === null) return;
      const b = buckets.find(x => x.bucket === lateBucket(monthsLate(r.invoiceDate!, snapshotDate)))!;
      b.count += 1;
      b.bs += pending;
    });
  }

  const receivedInvoices = cohort.reduce((s, c) => s + c.receivedInvoices, 0);
  const receivedAmount = cohort.reduce((s, c) => s + c.receivedAmount, 0);
  const weighted = cohort.reduce((s, c) => s + (c.weightedDays ?? 0) * c.receivedAmount, 0);

  return {
    openInvoices: rows.length,
    invoicesWithoutRetention: legacy ? null : splits.filter(s => s.missing).length,
    subtotal: legacy ? null : dual(sum(r => r.subtotal ?? 0), rate),
    vat: legacy ? null : dual(sum(r => r.vat ?? 0), rate),
    cashPending: legacy ? null : dual(splits.reduce((s, x) => s + x.cash, 0), rate),
    retentionPending: legacy ? null : dual(splits.reduce((s, x) => s + (x.pending ?? 0), 0), rate),
    lateBuckets: buckets.map(b => ({ bucket: b.bucket, count: b.count, amount: legacy ? null : dual(b.bs, rate) })),
    dso: {
      days: receivedAmount > 0 ? weighted / receivedAmount : null,
      pctInMonth: receivedInvoices > 0 ? cohort.reduce((s, c) => s + c.inMonthCount, 0) / receivedInvoices : null,
      invoices: receivedInvoices,
    },
    dsoTrend: cohort.map(c => ({
      month: c.month,
      days: c.receivedAmount > 0 ? c.weightedDays : null,
      pctInMonth: c.receivedInvoices > 0 ? c.inMonthCount / c.receivedInvoices : null,
      invoices: c.receivedInvoices,
    })),
  };
}
