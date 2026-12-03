// bun run purchase-prices:export [-- --out <path>]
// Full report (current + legacy ERP) as one Excel workbook. Read-only; never overwrites an existing file.
import { existsSync, writeFileSync } from 'node:fs';
import { getPool } from '@/lib/db/mssql';
import { getLegacyPool } from '@/lib/purchase-prices/legacy-pool';
import { loadPriceTable, MappingError } from '@/lib/purchase-prices/load';
import { buildPriceWorkbook } from '@/lib/purchase-prices/workbook';

const args = process.argv.slice(2);
const outIdx = args.indexOf('--out');
const today = new Date().toISOString().slice(0, 10);
const out = outIdx >= 0 ? args[outIdx + 1] : `data/purchase-prices/precios-insumos-${today}.xlsx`;
if (!out) {
  console.error('--out needs a path');
  process.exit(2);
}
if (existsSync(out)) {
  console.error(`${out} already exists; refusing to overwrite`);
  process.exit(2);
}

const actual = await getPool();
const legacy = await getLegacyPool();
try {
  const table = await loadPriceTable({ actual, legacy });
  writeFileSync(out, buildPriceWorkbook(table));
  const priced = table.rows.filter(r => r.lastPriceUsd != null).length;
  console.log(`${out}: ${table.rows.length} items, ${priced} priced, ${table.sinCompras.length} sin compras, ${table.descartados.length} descartados, ${table.candidatos.length} candidatos`);
} catch (e) {
  if (e instanceof MappingError) {
    console.error(e.message);
    process.exit(1);
  }
  throw e;
} finally {
  await actual.close();
  await legacy.close();
}
