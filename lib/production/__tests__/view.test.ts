import { describe, test, expect } from 'bun:test';
import { noticesOf, staleDays } from '../view';
import type { Plan } from '../types';
import { fixture } from '@/app/(app)/produccion/__tests__/fixture';

describe('production view model', () => {
  test('notices are grouped by seller: opportunities with peers, other marks with their average', () => {
    const plan: Plan = fixture({ flags: [{ customerCode: 'C2', sku: 'A' }, { customerCode: 'C1', sku: 'A' }] });
    expect(noticesOf(plan)).toEqual([
      { sellerName: 'Ana', text: 'Oportunidades para esta semana:\n• Alfa: Pan Blanco, pide 3, tiendas similares 9' },
      { sellerName: 'Luis', text: 'Oportunidades para esta semana:\n• Beta: Pan Blanco, promedio 1,5 por horneado' },
    ]);
  });
  test('stale working days skip weekends', () => {
    expect(staleDays('2026-12-08', '2026-12-14')).toBe(3);
    expect(staleDays('2026-12-11', '2026-12-14')).toBe(0);
  });
});
