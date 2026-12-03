import { readFileSync } from 'node:fs';
import { getPool } from '@/lib/db/mssql';
import { getDwhPool } from '@/lib/db/dwh-mssql';
import { MAPPING_PATH, MappingError } from '@/lib/purchase-prices/load';
import { syncMappingFromCsv } from '@/lib/purchase-prices/dwh-sync';

// Copies data/purchase-prices/mapping.csv (current-ERP codes only) into the DWH and refreshes Fact_PurchasePrice right away.
// `bun run dwh:incremental-load` does the same copy on every run, so this is only needed to see an edit immediately.
const erp = await getPool();
const dwh = await getDwhPool();
try {
  const { items, codes } = await syncMappingFromCsv({ csv: readFileSync(MAPPING_PATH, 'utf8'), erp, dwh });
  console.log(`DWH actualizado: ${items} insumos, ${codes} códigos de artículo; Fact_PurchasePrice recargado.`);
} catch (e) {
  if (e instanceof MappingError) {
    console.error(e.message);
    process.exit(1);
  }
  throw e;
} finally {
  await erp.close();
  await dwh.close();
}
