import type { Plan } from '@/lib/production/types';

export const fixture = (over: Partial<Plan> = {}): Plan => ({
  id: 1, bakeDate: '2026-12-14', deliveryDates: ['2026-12-15'], dataThrough: '2026-12-11', status: 'draft', orderNumber: null,
  approvedBy: null, approvedAt: null, skus: [{ code: 'A', name: 'Pan Blanco' }, { code: 'B', name: 'Baguette' }],
  errors: { A: 0.12, B: null }, chains: [{ code: 'R', name: 'Cadena' }],
  customers: [
    { code: 'C1', name: 'Alfa', sellerName: 'Ana', reviewed: false, context: [
      { sku: 'A', weekly: 3, similar: 9, opportunity: true, returnRate: 0.1 },
      { sku: 'B', weekly: 5, similar: null, opportunity: false, returnRate: null },
    ] },
    { code: 'C2', name: 'Beta', sellerName: 'Luis', reviewed: false, context: [] },
  ],
  lines: [
    { id: 1, lineType: 'regular', customerCode: 'C1', sku: 'A', deliveryDate: '2026-12-15', suggested: 4, final: 4, average: 10 / 6, median: 0 },
    { id: 2, lineType: 'regular', customerCode: 'C1', sku: 'B', deliveryDate: '2026-12-15', suggested: 5, final: 5 },
    { id: 3, lineType: 'otros', customerCode: '', sku: 'A', deliveryDate: '2026-12-15', suggested: 2, final: 2 },
    { id: 4, lineType: 'consignacion', customerCode: 'R', sku: 'A', deliveryDate: '2026-12-15', suggested: 10, final: 10 },
  ],
  flags: [], ...over,
});
