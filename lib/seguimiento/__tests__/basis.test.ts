import { describe, expect, test } from 'bun:test';
import { salesActual, salesProjection, unitsView } from '../basis';
import type { RootMetrics } from '../types';

const m = {
  sales: { bs: 100, usd: 10 }, net: { bs: 80, usd: null }, attainment: 0.5, netAttainment: null,
  excludedSales: { bs: 5, usd: 1 }, excludedNet: { bs: 4, usd: 0.5 },
  projected: { bs: 100, usd: 10 }, projectedAttainment: 1.0, projectedWithConsignment: { bs: 120, usd: 12 },
  projectedNet: { bs: 80, usd: null }, projectedNetAttainment: null, projectedNetWithConsignment: { bs: 90, usd: null },
  units: 20, netUnits: 17, projectedUnits: 40, projectedNetUnits: 34,
  unitsAttainment: 0.5, netUnitsAttainment: 0.4, projectedUnitsAttainment: 1, projectedNetUnitsAttainment: 0.85,
  unitsWithConsignment: 25, netUnitsWithConsignment: 21, projectedUnitsWithConsignment: 50, projectedNetUnitsWithConsignment: 42,
} as unknown as RootMetrics;

describe('basis selectors', () => {
  test('neta picks net fields, keeping null USD as null', () => {
    expect(salesProjection(m, 'neta')).toEqual({ projected: { bs: 80, usd: null }, attainment: null, withConsignment: { bs: 90, usd: null } });
    expect(salesActual(m, 'neta')).toEqual({ value: { bs: 80, usd: null }, attainment: null, excluded: { bs: 4, usd: 0.5 } });
    expect(unitsView(m, 'neta').actual).toBe(17);
    expect(unitsView(m, 'neta').projectedAttainment).toBe(0.85);
  });
  test('bruta picks gross fields', () => {
    expect(salesProjection(m, 'bruta').attainment).toBe(1.0);
    expect(salesActual(m, 'bruta').value).toEqual({ bs: 100, usd: 10 });
    expect(unitsView(m, 'bruta').projected).toBe(40);
    expect(unitsView(m, 'bruta').withConsignment).toBe(25);
  });
});
