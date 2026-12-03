import { readFileSync } from 'node:fs';
import { getPool } from '@/lib/db/mssql';
import { getDwhPool } from '@/lib/db/dwh-mssql';
import { fetchKnownArticles } from '@/lib/purchase-prices/erp-reader';
import { MAPPING_PATH } from '@/lib/purchase-prices/load';
import { parseMappingCsv, validateMapping } from '@/lib/purchase-prices/mapping';
import { planMappingSync, syncMappingToDwh } from '@/lib/purchase-prices/dwh-sync';

// Copies data/purchase-prices/mapping.csv (current-ERP codes only) into the DWH and refreshes Fact_PurchasePrice.
// Run it after every edit of the CSV. The legacy ERP is never touched; legacy codes are ignored here.
const erp = await getPool();
const dwh = await getDwhPool();
try {
  const mapping = parseMappingCsv(readFileSync(MAPPING_PATH, 'utf8'));
  const known = {
    actual: new Set((await fetchKnownArticles(erp)).map(a => a.coArt)),
    legacy: new Set(mapping.flatMap(m => m.coArtLegacy)),
  };
  const problems = validateMapping(mapping, known);
  if (problems.length) {
    console.error(`Mapeo inválido:\n${problems.join('\n')}`);
    process.exit(1);
  }
  const { items, codes } = await syncMappingToDwh(dwh, planMappingSync(mapping));
  console.log(`DWH actualizado: ${items} insumos, ${codes} códigos de artículo; Fact_PurchasePrice recargado.`);
} finally {
  await erp.close();
  await dwh.close();
}
