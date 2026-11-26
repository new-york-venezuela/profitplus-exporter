// Pure assembly of the CxC retención overview from the latest AR snapshot rows and the
// retención-timeliness cohorts. No I/O. Spec: docs/superpowers/specs/2026-11-26-cxc-iva-retenciones-design.md
import type { CxcRetentionOverview } from '@/app/(app)/analitica/types';
import { sumAmounts } from './money';
import { lateBucket, monthsLate, splitInvoice, type LateBucket } from './retentions';

export interface OpenInvoiceRow {
  saldo: number;
  subtotal: number | null; // null = snapshot predates the retención columns
  vat: number | null;
  isAgent: boolean;
  retentionReceived: number | null;
  invoiceDate: string | null; // YYYY-MM-DD
  isFact: boolean; // false = another AR document (N/DB, anticipo...): counts in cash only, not as an invoice
  rate: number | null; // USD rate (Bs per USD) of the invoice date; amounts convert at their own invoice's rate
}

export interface CohortRow {
  bucket: string; // trend bucket key (day YYYY-MM-DD / week YYYY-Www / month YYYY-MM) of the retención's registration date
  receivedInvoices: number;
  receivedAmount: number;
  weightedDays: number | null; // amount-weighted days from invoice to last retención
  inMonthCount: number; // invoices whose last retención landed on or before the month-end deadline
}

const BUCKETS: LateBucket[] = ['en_plazo', '1', '2', '3+'];

export function buildRetentionOverview(
  rows: OpenInvoiceRow[],
  cohort: CohortRow[],
  snapshotDate: string,
): CxcRetentionOverview {
  const facts = rows.filter(r => r.isFact);
  const legacy = facts.some(r => r.subtotal === null);
  const splits = rows.map(r => splitInvoice(r));
  const of = (f: (i: number) => number) => sumAmounts(rows.map((r, i) => ({ bs: f(i), rate: r.rate })));

  const buckets = BUCKETS.map(bucket => ({ bucket, count: 0, items: [] as { bs: number; rate: number | null }[] }));
  if (!legacy) {
    rows.forEach((r, i) => {
      const pending = splits[i].pending;
      if (!r.isAgent || !pending || pending <= 0 || r.invoiceDate === null) return;
      const b = buckets.find(x => x.bucket === lateBucket(monthsLate(r.invoiceDate!, snapshotDate)))!;
      b.count += 1;
      b.items.push({ bs: pending, rate: r.rate });
    });
  }

  const receivedInvoices = cohort.reduce((s, c) => s + c.receivedInvoices, 0);
  const receivedAmount = cohort.reduce((s, c) => s + c.receivedAmount, 0);
  const weighted = cohort.reduce((s, c) => s + (c.weightedDays ?? 0) * c.receivedAmount, 0);

  return {
    openInvoices: facts.length,
    invoicesWithoutRetention: legacy ? null : splits.filter(s => s.missing).length,
    subtotal: legacy ? null : of(i => (rows[i].isFact ? rows[i].subtotal ?? 0 : 0)),
    vat: legacy ? null : of(i => (rows[i].isFact ? rows[i].vat ?? 0 : 0)),
    cashPending: legacy ? null : of(i => splits[i].cash),
    retentionPending: legacy ? null : of(i => splits[i].pending ?? 0),
    lateBuckets: buckets.map(b => ({ bucket: b.bucket, count: b.count, amount: legacy ? null : sumAmounts(b.items) })),
    dso: {
      days: receivedAmount > 0 ? weighted / receivedAmount : null,
      pctInMonth: receivedInvoices > 0 ? cohort.reduce((s, c) => s + c.inMonthCount, 0) / receivedInvoices : null,
      invoices: receivedInvoices,
    },
    dsoTrend: cohort.map(c => ({
      bucket: c.bucket,
      days: c.receivedAmount > 0 ? c.weightedDays : null,
      pctInMonth: c.receivedInvoices > 0 ? c.inMonthCount / c.receivedInvoices : null,
      invoices: c.receivedInvoices,
    })),
  };
}
