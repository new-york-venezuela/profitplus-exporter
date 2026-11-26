import { describe, test, expect } from 'bun:test';
import { compareTotals, type Totals } from '../reconcile';

const t = (over: Partial<Totals> = {}): Totals => ({ invoices: 10, subtotal: 1000, vat: 160, retentionPending: 100, ...over });

describe('compareTotals', () => {
  test('equal totals within tolerance produce no differences', () => {
    expect(compareTotals({ agent: t(), nonAgent: t() }, { agent: t({ vat: 160.005 }), nonAgent: t() }, 0.01)).toEqual([]);
  });
  test('reports each metric that differs by more than the tolerance', () => {
    const diffs = compareTotals({ agent: t(), nonAgent: t() }, { agent: t({ retentionPending: 90 }), nonAgent: t({ invoices: 9 }) }, 0.01);
    expect(diffs).toEqual([
      { group: 'agent', metric: 'retentionPending', erp: 100, dwh: 90 },
      { group: 'nonAgent', metric: 'invoices', erp: 10, dwh: 9 },
    ]);
  });
});
