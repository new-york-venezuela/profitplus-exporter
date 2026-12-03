import { describe, expect, test } from 'bun:test';
import { buildItemDetail, NO_SUPPLIER, type AcceptedPurchase } from '../stats';

const p = (date: string, priceUsd: number, quantity = 10, supplier: string | null = 'A', docNum = 'D1', renglon = 1): AcceptedPurchase =>
  ({ date, supplier, docNum, renglon, quantity, priceUsd });

describe('buildItemDetail', () => {
  test('empty list gives null', () => {
    expect(buildItemDetail([])).toBeNull();
  });

  test('a single purchase: only purchases and avg quantity are known', () => {
    const d = buildItemDetail([p('2026-11-01', 2, 5)])!;
    expect(d.frequency).toEqual({ purchases: 1, medianGapDays: null, avgQtyPerPurchase: 5, qtyPerDay: null });
    expect(d.stability).toEqual({ minUsd: 2, maxUsd: 2, cv: null });
    expect(d.suppliers).toEqual([{ supplier: 'A', purchases: 1, avgUsd: 2, lastUsd: 2, lastDate: '2026-11-01' }]);
    expect(d.series).toEqual([{ date: '2026-11-01', supplier: 'A', priceUsd: 2, quantity: 5 }]);
  });

  test('purchases older than 365 days before the last one are ignored', () => {
    const d = buildItemDetail([p('2025-01-01', 9), p('2026-01-10', 1), p('2026-11-01', 1)])!;
    expect(d.frequency.purchases).toBe(2);
    expect(d.series.map(s => s.date)).toEqual(['2026-01-10', '2026-11-01']);
    expect(d.stability!.maxUsd).toBe(1);
  });

  test('purchases are counted by distinct day', () => {
    const d = buildItemDetail([p('2026-11-01', 1, 4, 'A', 'D1'), p('2026-11-01', 1, 6, 'A', 'D2'), p('2026-11-11', 1, 10)])!;
    expect(d.frequency.purchases).toBe(2);
    expect(d.frequency.avgQtyPerPurchase).toBe(10); // 20 kg over 2 days
  });

  test('median gap needs 3 distinct days; qty per day excludes the last purchase', () => {
    const two = buildItemDetail([p('2026-11-01', 1, 30), p('2026-11-11', 1, 50)])!;
    expect(two.frequency.medianGapDays).toBeNull();
    expect(two.frequency.qtyPerDay).toBe(3); // 30 kg consumed over 10 days

    const four = buildItemDetail([p('2026-10-01', 1, 10), p('2026-10-11', 1, 10), p('2026-10-31', 1, 10), p('2026-11-10', 1, 10)])!;
    expect(four.frequency.medianGapDays).toBe(10); // gaps 10, 20, 10
    expect(four.frequency.qtyPerDay).toBeCloseTo(30 / 40);
  });

  test('stability: min, max and population coefficient of variation', () => {
    const d = buildItemDetail([p('2026-10-01', 1), p('2026-10-10', 3)])!;
    expect(d.stability).toEqual({ minUsd: 1, maxUsd: 3, cv: 0.5 }); // mean 2, sd 1
  });

  test('suppliers grouped, null supplier named, ordered by purchases then name', () => {
    const d = buildItemDetail([
      p('2026-10-01', 2, 1, 'B'), p('2026-10-05', 4, 1, 'B'), p('2026-10-09', 3, 1, null), p('2026-10-12', 5, 1, 'A'),
    ])!;
    expect(d.suppliers.map(s => s.supplier)).toEqual(['B', 'A', NO_SUPPLIER]);
    expect(d.suppliers[0]).toEqual({ supplier: 'B', purchases: 2, avgUsd: 3, lastUsd: 4, lastDate: '2026-10-05' });
    expect(d.series.find(s => s.date === '2026-10-09')!.supplier).toBe(NO_SUPPLIER);
  });
});
