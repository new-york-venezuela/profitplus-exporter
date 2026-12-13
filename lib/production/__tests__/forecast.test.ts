import { describe, test, expect } from 'bun:test';
import { windowDates } from '../calendar';
import { forecast, typicalError, type ForecastInput } from '../forecast';
import type { Customer, SaleDay } from '../types';

const TUE = '2026-12-15';
const WED = '2026-12-16';
const THROUGH = '2026-12-12';
const tue = windowDates(TUE, THROUGH, '2026-01-01'); // newest first
const wed = windowDates(WED, THROUGH, '2026-01-01');

const customer = (code: string, over: Partial<Customer> = {}): Customer => ({
  code, name: `Tienda ${code}`, sellerName: 'V1', segmentCode: 'S', route: 1, inactive: false, consignmentRoot: null, ...over,
});
const sale = (customerCode: string, date: string, units: number, sku = 'A'): SaleDay => ({ customerCode, sku, date, units });
const run = (over: Partial<ForecastInput>) => forecast({
  customers: [customer('C1')], sales: [], skus: ['A'], deliveryDates: [TUE, WED], through: THROUGH, dataFrom: '2026-01-01', ...over,
})[0];

describe('forecast', () => {
  test('one number per bake: both delivery days of a week are one period, oldest first', () => {
    const out = run({ sales: [sale('C1', tue[0], 10), sale('C1', wed[0], 6), sale('C1', tue[7], 8)] });
    expect(out.periods).toEqual([8, 0, 0, 0, 0, 0, 0, 16]);
    expect(out.suggested).toBe(3); // 24 / 8
  });
  test('chains are one buyer counted like everyone else, and buyers add up to the total', () => {
    const root = { code: 'ROOT', name: 'Cadena' };
    const out = run({
      customers: [customer('C1'), customer('S1', { consignmentRoot: root }), customer('S2', { consignmentRoot: root })],
      sales: [sale('C1', tue[0], 4), sale('S1', tue[0], 200), sale('S2', wed[1], 40)],
    });
    expect(out.buyers.map(b => [b.code, b.name])).toEqual([['ROOT', 'Cadena'], ['C1', 'Tienda C1']]);
    expect(out.buyers[0].units).toEqual([0, 0, 0, 0, 0, 0, 40, 200]);
    out.periods.forEach((total, i) => expect(out.buyers.reduce((t, b) => t + b.units[i], 0)).toBe(total));
    expect(out.suggested).toBe(31); // 244 / 8
  });
  test('inactive customers and other weekdays do not count', () => {
    const out = run({ customers: [customer('C1', { inactive: true })], sales: [sale('C1', tue[0], 10)] });
    expect(out).toMatchObject({ suggested: 0, buyers: [] });
    expect(run({ sales: [sale('C1', '2026-12-11', 10)] }).suggested).toBe(0);
  });
  test('a short history averages the weeks there are; none gives 0', () => {
    expect(run({ dataFrom: tue[1], sales: [sale('C1', tue[0], 10)] })).toMatchObject({ periods: [0, 10], suggested: 5 });
    expect(run({ dataFrom: '2027-01-01', sales: [sale('C1', tue[0], 10)] })).toMatchObject({ periods: [], suggested: 0 });
  });
});

describe('typicalError', () => {
  test('steady demand has zero error', () => expect(typicalError(Array(16).fill(10))).toBe(0));
  test('compares each recent week with the average of the 8 before it', () => {
    expect(typicalError([10, 10, 10, 10, 20])).toBe(0.125); // 0, 0, 0 and |10 - 20| / 20
  });
  test('fewer than 4 testable weeks, or no sales, is null and never 0', () => {
    expect(typicalError([10, 10, 10, 10])).toBeNull();
    expect(typicalError(Array(16).fill(0))).toBeNull();
    expect(typicalError([])).toBeNull();
  });
});
