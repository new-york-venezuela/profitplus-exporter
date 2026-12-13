import { describe, test, expect } from 'bun:test';
import { windowDates } from '../calendar';
import { suggest, type SuggestInput } from '../forecast';
import type { Customer, SaleDay } from '../types';

const TUE = '2026-12-15';
const THROUGH = '2026-12-12';
const W = windowDates(TUE, THROUGH, '2026-01-01');

const customer = (code: string, over: Partial<Customer> = {}): Customer => ({
  code, name: code, sellerName: 'V1', segmentCode: 'S', route: 1, inactive: false, consignmentRoot: null, ...over,
});
const sales = (code: string, sku: string, units: number[]): SaleDay[] =>
  units.map((u, i) => ({ customerCode: code, sku, date: W[i], units: u }));
const run = (over: Partial<SuggestInput>) => suggest({
  customers: [customer('C1')], sales: [], skus: ['A'], deliveryDates: [TUE], through: THROUGH, dataFrom: '2026-01-01', ...over,
});
const value = (lines: ReturnType<typeof run>, type: string, sku = 'A', date = TUE) =>
  lines.find(l => l.lineType === type && l.sku === sku && l.deliveryDate === date)?.suggested;

describe('suggest', () => {
  test('invoiced 4 of 8 is regular: average of the invoiced days', () => {
    const out = run({ sales: sales('C1', 'A', [10, 12, 14, 16]) });
    expect(value(out, 'regular')).toBe(13);
    expect(value(out, 'otros')).toBe(0);
  });
  test('bought on 2 of 6 invoiced days: average suggests 2, median 0 is kept for the operator', () => {
    const out = run({ skus: ['A', 'B'], sales: [...sales('C1', 'B', [9, 9, 9, 9, 9, 9]), ...sales('C1', 'A', [0, 5, 0, 5])] });
    const line = out.find(l => l.lineType === 'regular' && l.sku === 'A')!;
    expect(line.suggested).toBe(2);
    expect(line.average).toBeCloseTo(10 / 6);
    expect(line.median).toBe(0);
  });
  test('a date the customer is not regular on has no average or median', () => {
    const out = run({ deliveryDates: [TUE, '2026-12-16'], sales: sales('C1', 'A', [10, 10, 10, 10]) });
    const wed = out.find(l => l.lineType === 'regular' && l.deliveryDate === '2026-12-16')!;
    expect([wed.average, wed.median]).toEqual([null, null]);
  });
  test('invoiced 3 of 8 is not regular; units go to otros', () => {
    const out = run({ sales: sales('C1', 'A', [8, 8, 8]) });
    expect(value(out, 'regular')).toBeUndefined();
    expect(value(out, 'otros')).toBe(3);
  });
  test('sku absent on an invoiced day counts 0 in the average', () => {
    const out = run({ skus: ['A', 'B'], sales: [...sales('C1', 'A', [5, 5, 5, 5]), ...sales('C1', 'B', [9])] });
    expect(value(out, 'regular', 'B')).toBe(2); // 9 over 4 invoiced days
  });
  test('inactive customer contributes nothing', () => {
    const out = run({ customers: [customer('C1', { inactive: true })], sales: sales('C1', 'A', [10, 10, 10, 10]) });
    expect(value(out, 'regular')).toBeUndefined();
    expect(value(out, 'otros')).toBe(0);
  });
  test('consignment chain gets the weekly average divided by 5', () => {
    const root = { code: 'ROOT', name: 'Cadena' };
    const out = run({ customers: [customer('C1', { consignmentRoot: root })], sales: sales('C1', 'A', [100, 100, 100, 100]) });
    const line = out.find(l => l.lineType === 'consignacion');
    expect(line).toMatchObject({ customerCode: 'ROOT', suggested: 10 });
    expect(value(out, 'regular')).toBeUndefined();
    expect(value(out, 'otros')).toBe(0);
  });
  test('a customer regular on one date gets a 0 line on the other', () => {
    const WED = '2026-12-16';
    const out = run({ deliveryDates: [TUE, WED], sales: sales('C1', 'A', [10, 10, 10, 10]) });
    expect(value(out, 'regular', 'A', WED)).toBe(0);
  });
  test('sku with no history is 0 everywhere', () => {
    const out = run({ skus: ['NEW'], sales: sales('C1', 'A', [10, 10, 10, 10]) });
    expect(out.every(l => l.suggested === 0)).toBe(true);
  });
  test('no data window: nobody is regular and otros is 0', () => {
    const out = run({ dataFrom: '2027-01-01', sales: sales('C1', 'A', [10, 10, 10, 10]) });
    expect(out.some(l => l.lineType === 'regular')).toBe(false);
    expect(value(out, 'otros')).toBe(0);
  });
});
