import { describe, test, expect } from 'bun:test';
import { buildRetentionOverview, type OpenInvoiceRow, type CohortRow } from '../retention-overview';

const SNAP = '2026-11-26';
const agentMissing: OpenInvoiceRow = { saldo: 111.6, subtotal: 110, vat: 1.6, isAgent: true, retentionReceived: 0, invoiceDate: '2026-09-10', rate: 2, isFact: true };
const agentPaidRet: OpenInvoiceRow = { saldo: 110.4, subtotal: 109, vat: 1.6, isAgent: true, retentionReceived: 1.2, invoiceDate: '2026-11-02', rate: 2, isFact: true };
const nonAgent: OpenInvoiceRow = { saldo: 116, subtotal: 100, vat: 16, isAgent: false, retentionReceived: null, invoiceDate: '2026-11-05', rate: 2, isFact: true };

describe('buildRetentionOverview', () => {
  const o = buildRetentionOverview([agentMissing, agentPaidRet, nonAgent], [], SNAP);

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
    const noRate = buildRetentionOverview([{ ...agentMissing, rate: null }], [], SNAP);
    expect(noRate.retentionPending).toEqual({ bs: 1.2, usd: null });
    const empty = buildRetentionOverview([], [], SNAP);
    expect(empty.retentionPending).toEqual({ bs: 0, usd: 0 });
    expect(empty.openInvoices).toBe(0);
  });
  test('a snapshot that predates the retención columns gives null amounts, not zeros', () => {
    const legacy: OpenInvoiceRow = { saldo: 100, subtotal: null, vat: null, isAgent: false, retentionReceived: null, invoiceDate: null, rate: 2, isFact: true };
    const r = buildRetentionOverview([legacy], [], SNAP);
    expect(r.openInvoices).toBe(1);
    expect(r.subtotal).toBeNull();
    expect(r.vat).toBeNull();
    expect(r.cashPending).toBeNull();
    expect(r.retentionPending).toBeNull();
    expect(r.invoicesWithoutRetention).toBeNull();
  });
  test('an agent invoice with IVA 0 is not counted as without retención', () => {
    const exempt: OpenInvoiceRow = { saldo: 50, subtotal: 50, vat: 0, isAgent: true, retentionReceived: 0, invoiceDate: '2026-11-01', rate: 2, isFact: true };
    expect(buildRetentionOverview([exempt], [], SNAP).invoicesWithoutRetention).toBe(0);
  });
  test('agent invoices without an issue date are left out of the late buckets only', () => {
    const noDate = { ...agentMissing, invoiceDate: null };
    const r = buildRetentionOverview([noDate], [], SNAP);
    expect(r.retentionPending!.bs).toBe(1.2);
    expect(r.lateBuckets.every(b => b.count === 0)).toBe(true);
  });
});

describe('retención DSO from the cohort rows', () => {
  const cohort: CohortRow[] = [
    { bucket: '2026-09-10', receivedInvoices: 2, receivedAmount: 100, weightedDays: 10, inMonthCount: 2 },
    { bucket: '2026-09-11', receivedInvoices: 2, receivedAmount: 300, weightedDays: 30, inMonthCount: 0 },
  ];
  const o = buildRetentionOverview([], cohort, SNAP);
  test('headline DSO is amount weighted and % in month counts invoices', () => {
    expect(o.dso).toEqual({ days: 25, pctInMonth: 0.5, invoices: 4 });
  });
  test('trend has one point per month', () => {
    expect(o.dsoTrend).toEqual([
      { bucket: '2026-09-10', days: 10, pctInMonth: 1, invoices: 2 },
      { bucket: '2026-09-11', days: 30, pctInMonth: 0, invoices: 2 },
    ]);
  });
  test('no cohort rows gives null DSO, never 0', () => {
    expect(buildRetentionOverview([], [], SNAP).dso).toEqual({ days: null, pctInMonth: null, invoices: 0 });
  });
});

describe('USD at the invoice-date rate (regression: D007970)', () => {
  test('subtotal, IVA and retención match the ERP dollar figures, not the snapshot-date conversion', () => {
    const d007970: OpenInvoiceRow = {
      saldo: 2587.61, subtotal: 118811.86, vat: 3450.14, isAgent: true, retentionReceived: 0, invoiceDate: '2026-04-01', rate: 473.92, isFact: true,
    };
    const o = buildRetentionOverview([d007970], [], '2026-11-26');
    expect(o.subtotal).toEqual({ bs: 118811.86, usd: 250.7 });
    expect(o.vat).toEqual({ bs: 3450.14, usd: 7.28 });
    expect(o.retentionPending).toEqual({ bs: 2587.61, usd: 5.46 });
  });
  test('invoices from different dates are each converted at their own rate', () => {
    const a: OpenInvoiceRow = { saldo: 100, subtotal: 100, vat: 0, isAgent: false, retentionReceived: null, invoiceDate: '2026-01-01', rate: 10, isFact: true };
    const b: OpenInvoiceRow = { ...a, saldo: 300, subtotal: 300, rate: 30 };
    expect(buildRetentionOverview([a, b], [], '2026-11-26').subtotal).toEqual({ bs: 400, usd: 20 });
  });
});

describe('cash = saldo total - retenciones, over every non-credit-note document', () => {
  const fact: OpenInvoiceRow = { saldo: 111.6, subtotal: 110, vat: 1.6, isAgent: true, retentionReceived: 0, invoiceDate: '2026-11-01', rate: 2, isFact: true };
  const other: OpenInvoiceRow = { saldo: 40, subtotal: null, vat: null, isAgent: false, retentionReceived: null, invoiceDate: '2026-11-02', rate: 2, isFact: false };

  test('a non-FACT document adds its saldo to cash only, and does not count as an invoice or flip to legacy', () => {
    const o = buildRetentionOverview([fact, other], [], SNAP);
    expect(o.openInvoices).toBe(1);
    expect(o.subtotal).toEqual({ bs: 110, usd: 55 });
    expect(o.cashPending).toEqual({ bs: 150.4, usd: 75.2 }); // 110.4 + 40
    expect(o.retentionPending).toEqual({ bs: 1.2, usd: 0.6 });
  });
  test('efectivo + retenciones equals the saldo total, in Bs and in USD', () => {
    const o = buildRetentionOverview([fact, other], [], SNAP);
    expect(o.cashPending!.bs + o.retentionPending!.bs).toBeCloseTo(111.6 + 40, 2);
    expect(o.cashPending!.usd! + o.retentionPending!.usd!).toBeCloseTo((111.6 + 40) / 2, 2);
  });
});
