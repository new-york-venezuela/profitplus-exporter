import { describe, test, expect } from 'bun:test';
import { buildPlan } from '@/lib/production/build';
import { windowDates } from '@/lib/production/calendar';
import type { Customer } from '@/lib/production/types';

const customer = (code: string, over: Partial<Customer> = {}): Customer => ({
  code, name: `Tienda ${code}`, sellerName: 'V1', segmentCode: 'S', route: 1, inactive: false, consignmentRoot: null, ...over,
});
const tuesdays = windowDates('2026-12-15', '2026-12-08', '2026-01-01');

describe('buildPlan', () => {
  const out = buildPlan({
    bakeDate: '2026-12-14', deliveryDates: ['2026-12-15'], skus: [{ code: 'A', name: 'Pan' }],
    today: '2026-12-13', dataFrom: '2026-01-01', dataTo: '2026-12-08', returns: [],
    customers: [customer('REG'), customer('RARE'), customer('CH', { consignmentRoot: { code: 'ROOT', name: 'Cadena' } })],
    sales: [
      ...tuesdays.map(date => ({ customerCode: 'REG', sku: 'A', date, units: 10 })),
      { customerCode: 'RARE', sku: 'A', date: tuesdays[0], units: 4 },
      { customerCode: 'CH', sku: 'A', date: tuesdays[0], units: 80 },
      { customerCode: 'REG', sku: 'A', date: '2026-12-11', units: 999 }, // after the loaded data
    ],
  });
  test('data ends at the last loaded day when the DWH is behind', () => {
    expect(out.dataThrough).toBe('2026-12-08');
  });
  test('only regular customers are queued, with context', () => {
    expect(out.customers.map(c => c.code)).toEqual(['REG']);
    expect(out.customers[0]).toMatchObject({ name: 'Tienda REG', sellerName: 'V1' });
    expect(out.customers[0].context[0]).toMatchObject({ sku: 'A', weekly: 10 });
  });
  test('chains are named and errors are keyed by sku', () => {
    expect(out.chains).toEqual([{ code: 'ROOT', name: 'Cadena' }]);
    expect(Object.keys(out.errors)).toEqual(['A']);
  });
  test('today bounds the data even if the DWH claims later days', () => {
    const p = buildPlan({
      bakeDate: '2026-12-14', deliveryDates: ['2026-12-15'], skus: [], today: '2026-12-13', dataFrom: '2026-01-01',
      dataTo: '2026-12-20', sales: [], returns: [], customers: [],
    });
    expect(p.dataThrough).toBe('2026-12-12');
  });
});
