import { describe, test, expect } from 'bun:test';
import { parseNewPlan, parsePatch } from '@/lib/production/validators';

const body = (over: Record<string, unknown> = {}) => ({
  bakeDate: '2026-12-14', deliveryDates: ['2026-12-15'], skus: [{ code: 'A', name: 'Pan' }], ...over,
});
const err = (v: object) => 'error' in v;

describe('parseNewPlan', () => {
  test('accepts a valid body', () => {
    expect(parseNewPlan(body())).toEqual(body());
  });
  test('rejects delivery dates that are not after the bake date or not working days', () => {
    for (const d of ['2026-12-14', '2026-12-13', '2026-12-19', '2026-12-25', '2026-02-30', 'mañana']) {
      expect(err(parseNewPlan(body({ deliveryDates: [d] })))).toBe(true);
    }
  });
  test('rejects missing or repeated values', () => {
    expect(err(parseNewPlan(body({ skus: [] })))).toBe(true);
    expect(err(parseNewPlan(body({ deliveryDates: [] })))).toBe(true);
    expect(err(parseNewPlan(body({ deliveryDates: ['2026-12-15', '2026-12-15'] })))).toBe(true);
    expect(err(parseNewPlan(body({ skus: [{ code: 'A', name: 'Pan' }, { code: 'A', name: 'Pan' }] })))).toBe(true);
    expect(err(parseNewPlan(body({ bakeDate: 'hoy' })))).toBe(true);
    expect(err(parseNewPlan(null))).toBe(true);
  });
});

describe('parsePatch', () => {
  test('quantities are whole numbers of 0 or more', () => {
    for (const final of [-1, 2.5, '3', null, 1e9]) {
      expect(err(parsePatch({ action: 'lines', changes: [{ lineId: 1, final }] }))).toBe(true);
    }
    expect(parsePatch({ action: 'lines', changes: [{ lineId: 1, final: 0 }] })).toEqual({ action: 'lines', changes: [{ lineId: 1, final: 0 }] });
  });
  test('other actions', () => {
    expect(parsePatch({ action: 'approve' })).toEqual({ action: 'approve' });
    expect(parsePatch({ action: 'flag', customerCode: 'C1', sku: 'A', on: true })).toEqual({ action: 'flag', customerCode: 'C1', sku: 'A', on: true });
    expect(err(parsePatch({ action: 'reviewed', customerCodes: [], reviewed: true }))).toBe(true);
    expect(err(parsePatch({ action: 'borrar' }))).toBe(true);
  });
});
