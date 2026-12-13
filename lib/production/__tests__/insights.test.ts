import { describe, test, expect } from 'bun:test';
import { customerContext, opportunitiesOf } from '../insights';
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

describe('opportunitiesOf', () => {
  test('lists under-buying stores with their seller; chains and inactive stores are left out', () => {
    const codes = ['P1', 'P2', 'P3', 'P4', 'P5', 'LOW'];
    const sales = [...codes.slice(0, 5).flatMap(c => [sale(c, 'A', 50), sale(c, 'B', 50)]), sale('LOW', 'A', 90), sale('LOW', 'B', 10)];
    const customers = [
      ...codes.map(customer),
      { ...customer('CH'), consignmentRoot: { code: 'R', name: 'Cadena' } }, { ...customer('OFF'), inactive: true },
    ];
    expect(opportunitiesOf({ customers, sales, returns: [], skus: ['B'], through: THROUGH })).toEqual([
      { customerCode: 'LOW', name: 'LOW', sellerName: 'V1', sku: 'B', weekly: 1, similar: 6, returnRate: 0 },
    ]);
  });
});
