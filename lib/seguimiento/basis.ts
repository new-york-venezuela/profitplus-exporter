import type { Dual, RootMetrics } from './types';

/** Basis of the month projection, the goal status and the goal attainment: net (brutas - devoluciones) or gross. */
export type SalesBasis = 'neta' | 'bruta';
export const DEFAULT_SALES_BASIS: SalesBasis = 'neta';

export const BASIS_NOUN: Record<SalesBasis, string> = { neta: 'netas', bruta: 'brutas' };

export interface SalesProjection {
  projected: Dual | null;
  attainment: number | null;
  withConsignment: Dual | null;
}

// Pure selectors over the gross and net figures the server computes. Fields that an older cached response lacks
// read as null; a missing USD stays null ("Sin datos"), never 0.
export function salesProjection(m: RootMetrics, basis: SalesBasis): SalesProjection {
  return basis === 'neta'
    ? { projected: m.projectedNet ?? null, attainment: m.projectedNetAttainment ?? null, withConsignment: m.projectedNetWithConsignment ?? null }
    : { projected: m.projected, attainment: m.projectedAttainment, withConsignment: m.projectedWithConsignment };
}

export interface SalesActual {
  value: Dual;
  /** Actual sales on the basis / sales goal (USD). */
  attainment: number | null;
  /** Consignment roots' sales on the same basis (excluded from `value`). */
  excluded: Dual;
}

export function salesActual(m: RootMetrics, basis: SalesBasis): SalesActual {
  return basis === 'neta'
    ? { value: m.net, attainment: m.netAttainment ?? null, excluded: m.excludedNet ?? m.excludedSales }
    : { value: m.sales, attainment: m.attainment, excluded: m.excludedSales };
}

export interface UnitsView {
  actual: number;
  projected: number | null;
  attainment: number | null;
  projectedAttainment: number | null;
  withConsignment: number | null;
  projectedWithConsignment: number | null;
}

export function unitsView(m: RootMetrics, basis: SalesBasis): UnitsView {
  return basis === 'neta'
    ? {
        actual: m.netUnits, projected: m.projectedNetUnits ?? null, attainment: m.netUnitsAttainment ?? null,
        projectedAttainment: m.projectedNetUnitsAttainment ?? null,
        withConsignment: m.netUnitsWithConsignment ?? null, projectedWithConsignment: m.projectedNetUnitsWithConsignment ?? null,
      }
    : {
        actual: m.units, projected: m.projectedUnits, attainment: m.unitsAttainment,
        projectedAttainment: m.projectedUnitsAttainment,
        withConsignment: m.unitsWithConsignment ?? null, projectedWithConsignment: m.projectedUnitsWithConsignment ?? null,
      };
}
