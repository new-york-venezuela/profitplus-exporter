import { describe, test, expect } from 'bun:test';
import { windowDates } from '../calendar';
import { customerContext, typicalErrors } from '../insights';
import type { Customer, SaleDay } from '../types';

const THROUGH = '2026-12-12';
const customer = (code: string): Customer => ({
  code, name: code, sellerName: 'V1', segmentCode: 'S', route: 1, inactive: false, consignmentRoot: null,
});
const sale = (customerCode: string, sku: string, units: number, date = '2026-12-08'): SaleDay => ({ customerCode, sku, units, date });

describe('customerContext', () => {
  const codes = ['P1', 'P2', 'P3', 'P4', 'P5', 'LOW'];
  const sales = [
    ...codes.slice(0, 5).flatMap(c => [sale(c, 'A', 50), sale(c, 'B', 50)]),
    sale('LOW', 'A', 90), sale('LOW', 'B', 10),
  ];
  const context = (over: { customers?: Customer[]; returns?: SaleDay[] } = {}) => customerContext({
    customers: over.customers ?? codes.map(customer), sales, returns: over.returns ?? [], skus: ['B'], codes: ['LOW'], through: THROUGH,
  }).get('LOW')![0];

  test('store buying under half its peers is an opportunity, in weekly units', () => {
    expect(context()).toEqual({ sku: 'B', weekly: 1, similar: 6, opportunity: true, returnRate: 0 });
  });
  test('no peer group', () => {
    expect(context({ customers: [customer('P1'), customer('LOW')] })).toMatchObject({ similar: null, opportunity: false });
  });
  test('no opportunity when similar stores buy under one unit a week', () => {
    const tiny = [
      ...codes.slice(0, 5).flatMap(c => [sale(c, 'A', 50), sale(c, 'B', 2)]),
      sale('LOW', 'A', 100),
    ];
    const out = customerContext({
      customers: codes.map(customer), sales: tiny, returns: [], skus: ['B'], codes: ['LOW'], through: THROUGH,
    }).get('LOW')![0];
    expect(out).toMatchObject({ weekly: 0, similar: 0, opportunity: false });
  });
  test('return rate is returned over sold', () => {
    expect(context({ returns: [sale('LOW', 'B', 0.9)] }).returnRate).toBeCloseTo(0.09);
  });
  test('sales older than 56 days are ignored', () => {
    const out = customerContext({
      customers: [customer('P1')], sales: [sale('P1', 'A', 80, '2026-01-06')], returns: [], skus: ['A'], codes: ['P1'], through: THROUGH,
    }).get('P1')![0];
    expect(out).toMatchObject({ weekly: 0, returnRate: null });
  });
});

describe('typicalErrors', () => {
  const tuesdays = windowDates('2026-12-15', THROUGH, '2026-01-01', 17);
  const input = (skus: string[]) => ({
    customers: [customer('C1')], sales: tuesdays.map(d => sale('C1', 'A', 10, d)), skus,
    deliveryDates: ['2026-12-15'], through: THROUGH, dataFrom: '2026-01-01',
  });
  test('steady demand has zero error', () => {
    expect(typicalErrors(input(['A'])).A).toBe(0);
  });
  test('is measured even when the data ends weeks before the delivery date', () => {
    expect(typicalErrors({ ...input(['A']), deliveryDates: ['2027-02-16'] }).A).toBe(0);
  });
  test('sku with no history is null, not 0', () => {
    expect(typicalErrors(input(['NEW'])).NEW).toBeNull();
  });
  test('fewer than 4 testable days is null', () => {
    expect(typicalErrors({ ...input(['A']), dataFrom: tuesdays[3] }).A).toBeNull();
  });
});
