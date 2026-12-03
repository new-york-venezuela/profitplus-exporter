import { readFileSync } from 'node:fs';
import type sql from 'mssql';
import { buildPriceTable, type PriceTable } from './build';
import { fetchKnownArticles, fetchPurchaseLines, fetchUsdRates } from './erp-reader';
import { parseMappingCsv, validateMapping } from './mapping';
import { buildRateLookup } from './rates';

export const MAPPING_PATH = 'data/purchase-prices/mapping.csv';

export class MappingError extends Error {
  constructor(public problems: string[]) {
    super(`Mapeo inválido:\n${problems.join('\n')}`);
  }
}

/** Reads the mapping, queries the given ERP pool(s) (read-only) and builds the table. Legacy only when a pool is given. */
export async function loadPriceTable(pools: { actual: sql.ConnectionPool; legacy?: sql.ConnectionPool }): Promise<PriceTable> {
  const mapping = parseMappingCsv(readFileSync(MAPPING_PATH, 'utf8'));
  const known = {
    actual: new Set((await fetchKnownArticles(pools.actual)).map(a => a.coArt)),
    legacy: new Set(pools.legacy ? (await fetchKnownArticles(pools.legacy)).map(a => a.coArt) : mapping.flatMap(m => m.coArtLegacy)),
  };
  const problems = validateMapping(mapping, known);
  if (problems.length) throw new MappingError(problems);
  const lines = [
    ...(await fetchPurchaseLines(pools.actual, 'actual')),
    ...(pools.legacy ? await fetchPurchaseLines(pools.legacy, 'legacy') : []),
  ];
  const rateFor = buildRateLookup({
    actual: await fetchUsdRates(pools.actual),
    legacy: pools.legacy ? await fetchUsdRates(pools.legacy) : [],
  });
  return buildPriceTable({ mapping, lines, rateFor, includeLegacy: !!pools.legacy });
}
