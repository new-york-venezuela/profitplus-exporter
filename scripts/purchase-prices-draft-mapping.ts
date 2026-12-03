// bun run purchase-prices:draft-mapping
// Proposes data/purchase-prices/mapping.draft.csv from data/purchase-prices/lista.txt by name matching
// against both ERPs. Read-only against the ERPs; never writes mapping.csv (the reviewed file).
import { readFileSync, writeFileSync } from 'node:fs';
import { getPool } from '@/lib/db/mssql';
import { getLegacyPool } from '@/lib/purchase-prices/legacy-pool';
import { fetchKnownArticles } from '@/lib/purchase-prices/erp-reader';
import { draftMapping } from '@/lib/purchase-prices/draft';
import { serializeMappingCsv } from '@/lib/purchase-prices/mapping';

const LISTA = 'data/purchase-prices/lista.txt';
const OUT = 'data/purchase-prices/mapping.draft.csv';

function readLista(): { nombre: string; categoria: 'Insumo' | 'Empaque' }[] {
  let categoria: 'Insumo' | 'Empaque' = 'Insumo';
  const out: { nombre: string; categoria: 'Insumo' | 'Empaque' }[] = [];
  for (const raw of readFileSync(LISTA, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (line === '# Insumo') categoria = 'Insumo';
    else if (line === '# Empaque') categoria = 'Empaque';
    else out.push({ nombre: line.replace(/\s+/g, ' '), categoria });
  }
  return out;
}

const actualPool = await getPool();
const legacyPool = await getLegacyPool();
const [actual, legacy] = [await fetchKnownArticles(actualPool), await fetchKnownArticles(legacyPool)];
const entries = draftMapping(readLista(), actual, legacy);
writeFileSync(OUT, serializeMappingCsv(entries.map(e => ({ ...e.row, revisar: e.revisar, candidatos: e.candidatos }))));
const count = (k: string) => entries.filter(e => e.revisar === k).length;
console.log(`${entries.length} items → ${OUT}: exacto ${count('exacto')}, aproximado ${count('aproximado')}, sin_match ${count('sin_match')}`);
await actualPool.close();
await legacyPool.close();
