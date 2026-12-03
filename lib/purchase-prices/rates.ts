import type { RateFor, Source } from './types';

export interface RateRow {
  /** YYYY-MM-DD */
  date: string;
  /** Bs per 1 USD */
  rate: number;
}

function lookup(sorted: RateRow[], dateKey: string): number | null {
  let found: number | null = null;
  for (const r of sorted) {
    if (r.date <= dateKey) found = r.rate;
    else break;
  }
  return found;
}

/** Latest rate on or before the date in the line's own ERP, else the other ERP's, else null. */
export function buildRateLookup(tables: { actual: RateRow[]; legacy: RateRow[] }): RateFor {
  const sorted: Record<Source, RateRow[]> = {
    actual: [...tables.actual].sort((a, b) => a.date.localeCompare(b.date)),
    legacy: [...tables.legacy].sort((a, b) => a.date.localeCompare(b.date)),
  };
  return (source, dateKey) => {
    const other: Source = source === 'actual' ? 'legacy' : 'actual';
    return lookup(sorted[source], dateKey) ?? lookup(sorted[other], dateKey);
  };
}
