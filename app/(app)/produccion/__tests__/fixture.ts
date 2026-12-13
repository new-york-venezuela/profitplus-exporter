import type { Plan } from '@/lib/production/types';

export const fixture = (over: Partial<Plan> = {}): Plan => ({
  id: 1, bakeDate: '2026-12-14', deliveryDates: ['2026-12-15'], dataThrough: '2026-12-11', status: 'draft', orderNumber: null,
  approvedBy: null, approvedAt: null, skus: [{ code: 'A', name: 'Pan Blanco' }, { code: 'B', name: 'Baguette' }],
  periodDates: ['2026-12-01', '2026-12-08'],
  items: [
    { sku: 'A', periods: [10, 14], suggested: 12, final: 12, error: 0.12, buyers: [
      { code: 'C1', name: 'Alfa', sellerName: 'Ana', units: [9, 12] },
      { code: 'C2', name: 'Beta', sellerName: 'Luis', units: [1, 2] },
    ] },
    { sku: 'B', periods: [0, 0], suggested: 0, final: 0, error: null, buyers: [] },
  ],
  opportunities: [{ customerCode: 'C1', name: 'Alfa', sellerName: 'Ana', sku: 'A', weekly: 3, similar: 9, returnRate: 0.1 }],
  flags: [], ...over,
});
