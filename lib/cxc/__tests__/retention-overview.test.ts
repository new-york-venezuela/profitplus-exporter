import { describe, test, expect } from 'bun:test';
import { buildRetentionOverview, type OpenInvoiceRow, type CohortRow } from '../retention-overview';

const SNAP = '2026-11-26';
const agentMissing: OpenInvoiceRow = { saldo: 111.6, subtotal: 110, vat: 1.6, isAgent: true, retentionReceived: 0, invoiceDate: '2026-09-10' };
const agentPaidRet: OpenInvoiceRow = { saldo: 110.4, subtotal: 109, vat: 1.6, isAgent: true, retentionReceived: 1.2, invoiceDate: '2026-11-02' };
const nonAgent: OpenInvoiceRow = { saldo: 116, subtotal: 100, vat: 16, isAgent: false, retentionReceived: null, invoiceDate: '2026-11-05' };

describe('buildRetentionOverview', () => {
  const o = buildRetentionOverview([agentMissing, agentPaidRet, nonAgent], [], 2, SNAP);

  test('counts open invoices and invoices without retención', () => {
    expect(o.openInvoices).toBe(3);
    expect(o.invoicesWithoutRetention).toBe(1);
  });
  test('sums subtotal, IVA, cash and retención pending (Bs) and converts USD at the snapshot rate', () => {
    expect(o.retentionPending).toEqual({ bs: 1.2, usd: 0.6 });
    expect(o.cashPending!.bs).toBeCloseTo(110.4 + 110.4 + 116, 2);
    expect(o.subtotal).toEqual({ bs: 319, usd: 159.5 });
    expect(o.vat!.bs).toBeCloseTo(19.2, 2);
  });
  test('late buckets use months between the invoice month and the snapshot', () => {
    expect(o.lateBuckets.map(b => b.bucket)).toEqual(['en_plazo', '1', '2', '3+']);
    const m = Object.fromEntries(o.lateBuckets.map(b => [b.bucket, b]));
    expect(m['2']).toEqual({ bucket: '2', count: 1, amount: { bs: 1.2, usd: 0.6 } });
    expect(m['en_plazo'].count).toBe(0);
  });
  test('USD is null (Sin datos) when there is no rate, but zero stays zero', () => {
    const noRate = buildRetentionOverview([agentMissing], [], null, SNAP);
    expect(noRate.retentionPending).toEqual({ bs: 1.2, usd: null });
    const empty = buildRetentionOverview([], [], null, SNAP);
    expect(empty.retentionPending).toEqual({ bs: 0, usd: 0 });
    expect(empty.openInvoices).toBe(0);
  });
  test('a snapshot that predates the retención columns gives null amounts, not zeros', () => {
    const legacy: OpenInvoiceRow = { saldo: 100, subtotal: null, vat: null, isAgent: false, retentionReceived: null, invoiceDate: null };
    const r = buildRetentionOverview([legacy], [], 2, SNAP);
    expect(r.openInvoices).toBe(1);
    expect(r.subtotal).toBeNull();
    expect(r.vat).toBeNull();
    expect(r.cashPending).toBeNull();
    expect(r.retentionPending).toBeNull();
    expect(r.invoicesWithoutRetention).toBeNull();
  });
  test('an agent invoice with IVA 0 is not counted as without retención', () => {
    const exempt: OpenInvoiceRow = { saldo: 50, subtotal: 50, vat: 0, isAgent: true, retentionReceived: 0, invoiceDate: '2026-11-01' };
    expect(buildRetentionOverview([exempt], [], 2, SNAP).invoicesWithoutRetention).toBe(0);
  });
  test('agent invoices without an issue date are left out of the late buckets only', () => {
    const noDate = { ...agentMissing, invoiceDate: null };
    const r = buildRetentionOverview([noDate], [], 2, SNAP);
    expect(r.retentionPending!.bs).toBe(1.2);
    expect(r.lateBuckets.every(b => b.count === 0)).toBe(true);
  });
});

describe('retención DSO from the cohort rows', () => {
  const cohort: CohortRow[] = [
    { month: '2026-09', receivedInvoices: 2, receivedAmount: 100, weightedDays: 10, inMonthCount: 2 },
    { month: '2026-10', receivedInvoices: 2, receivedAmount: 300, weightedDays: 30, inMonthCount: 0 },
  ];
  const o = buildRetentionOverview([], cohort, 2, SNAP);
  test('headline DSO is amount weighted and % in month counts invoices', () => {
    expect(o.dso).toEqual({ days: 25, pctInMonth: 0.5, invoices: 4 });
  });
  test('trend has one point per month', () => {
    expect(o.dsoTrend).toEqual([
      { month: '2026-09', days: 10, pctInMonth: 1, invoices: 2 },
      { month: '2026-10', days: 30, pctInMonth: 0, invoices: 2 },
    ]);
  });
  test('no cohort rows gives null DSO, never 0', () => {
    expect(buildRetentionOverview([], [], 2, SNAP).dso).toEqual({ days: null, pctInMonth: null, invoices: 0 });
  });
});
