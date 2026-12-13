import { describe, test, expect } from 'bun:test';
import { noticesOf, queueOf, staleDays, totalsOf } from '../view';
import type { Plan } from '../types';

const ctx = (opportunity: boolean) => [{ sku: 'A', weekly: 3, similar: 9, opportunity, returnRate: null }];
const line = (id: number, lineType: 'regular' | 'otros' | 'consignacion', customerCode: string, final: number) =>
  ({ id, lineType, customerCode, sku: 'A', deliveryDate: '2026-12-15', suggested: 0, final });
const plan: Plan = {
  id: 1, bakeDate: '2026-12-14', deliveryDates: ['2026-12-15'], dataThrough: '2026-12-12', status: 'draft', orderNumber: null,
  approvedBy: null, approvedAt: null, skus: [{ code: 'A', name: 'Pan' }], errors: { A: 0.12 }, chains: [],
  customers: [
    { code: 'B', name: 'Beta', sellerName: 'Luis', context: ctx(false), reviewed: false },
    { code: 'Z', name: 'Zeta', sellerName: 'Ana', context: ctx(true), reviewed: false },
    { code: 'O', name: 'Omega', sellerName: 'Ana', context: ctx(true), reviewed: true },
    { code: 'A', name: 'Alfa', sellerName: 'Luis', context: ctx(false), reviewed: false },
  ],
  lines: [line(1, 'regular', 'B', 4), line(2, 'regular', 'Z', 6), line(3, 'otros', '', 2), line(4, 'consignacion', 'R', 10)],
  flags: [{ customerCode: 'Z', sku: 'A' }, { customerCode: 'B', sku: 'A' }, { customerCode: 'O', sku: 'A' }],
};

describe('production view model', () => {
  test('queue: unreviewed first, then opportunities, then name', () => {
    expect(queueOf(plan).map(q => q.code)).toEqual(['Z', 'A', 'B', 'O']);
    expect(queueOf(plan)[0]).toEqual({ code: 'Z', name: 'Zeta', sellerName: 'Ana', reviewed: false, hasOpportunity: true });
  });
  test('totals add the three parts from final quantities', () => {
    expect(totalsOf(plan)).toEqual([{
      sku: 'A', name: 'Pan', byDate: { '2026-12-15': { regular: 10, otros: 2, consignacion: 10, total: 22 } }, total: 22, error: 0.12,
    }]);
  });
  test('notices are grouped by seller', () => {
    expect(noticesOf(plan)).toEqual([
      { sellerName: 'Ana', text: 'Oportunidades para esta semana:\n• Zeta: Pan, pide 3, tiendas similares 9\n• Omega: Pan, pide 3, tiendas similares 9' },
      { sellerName: 'Luis', text: 'Oportunidades para esta semana:\n• Beta: Pan, pide 3, tiendas similares 9' },
    ]);
  });
  test('stale working days skip weekends', () => {
    expect(staleDays('2026-12-08', '2026-12-14')).toBe(3);
    expect(staleDays('2026-12-11', '2026-12-14')).toBe(0);
  });
});
