// Read-only parity check: the SQL body of dwh.Load_Fact_PurchasePrice (run on temp-table copies of the live ERP purchase
// tables and DWH rate tables) must price exactly like lib/purchase-prices (what the Excel report uses).
// Excluded from `test`/`test:unit`: bun run test:purchase-prices-sql
import { readFileSync } from 'node:fs';
import { afterAll, describe, expect, test } from 'bun:test';
import { getPool } from '@/lib/db/mssql';
import { buildPriceTable } from '@/lib/purchase-prices/build';
import { buildDwhPriceResponse, type DwhPurchaseRow } from '@/lib/purchase-prices/dwh-view';
import { fetchPurchaseLines, fetchUsdRates } from '@/lib/purchase-prices/erp-reader';
import { MAPPING_PATH } from '@/lib/purchase-prices/load';
import { parseMappingCsv } from '@/lib/purchase-prices/mapping';
import { buildRateLookup } from '@/lib/purchase-prices/rates';
import { priceReal } from './purchase-prices-core-sql';

describe('SQL pricing parity with lib/purchase-prices (current ERP)', async () => {
  const pool = await getPool();
  afterAll(() => pool.close());

  const mapping = parseMappingCsv(readFileSync(MAPPING_PATH, 'utf8'));
  const sqlRows = await priceReal(pool, mapping.map(m => ({ unidad: m.unidad, precioFijoUsd: m.precioFijoUsd, codes: m.coArtActual })));
  const purchases: DwhPurchaseRow[] = sqlRows.map(r => ({
    nombre: mapping[r.itemKey - 1].nombre,
    date: `${String(r.dateKey).slice(0, 4)}-${String(r.dateKey).slice(4, 6)}-${String(r.dateKey).slice(6, 8)}`,
    supplier: null, docNum: r.invoice, renglon: r.line, productCode: r.productCode, quantity: r.quantity,
    unitCode: r.unitCode, priceUsd: r.priceUsd, discardReason: r.reason as DwhPurchaseRow['discardReason'],
  }));
  const fromSql = buildDwhPriceResponse({
    items: mapping.map(m => ({ nombre: m.nombre, categoria: m.categoria, unidad: m.unidad, nota: m.nota, precioFijoUsd: m.precioFijoUsd, gramosPorPieza: m.gramosPorPieza, unidadesPorPaquete: m.unidadesPorPaquete, articleCount: m.coArtActual.length })),
    purchases, loadedAtUtc: null,
  });
  const fromTs = buildPriceTable({
    mapping,
    lines: await fetchPurchaseLines(pool, 'actual'),
    rateFor: buildRateLookup({ actual: await fetchUsdRates(pool), legacy: [] }),
    includeLegacy: false,
  });

  test('sanity: the data is not empty', () => {
    expect(sqlRows.length).toBeGreaterThan(50);
    expect(fromTs.rows.filter(r => r.lastPriceUsd != null).length).toBeGreaterThan(20);
  });

  test('every item has the same state, last purchase, average and difference', () => {
    const close = (a: number | null, b: number | null, tol: number) =>
      a == null || b == null ? expect(a).toBe(b) : expect(Math.abs(a - b)).toBeLessThanOrEqual(tol * Math.max(1, Math.abs(b)));
    expect(fromSql.rows.map(r => r.nombre)).toEqual(fromTs.rows.map(r => r.nombre));
    fromSql.rows.forEach((r, i) => {
      const t = fromTs.rows[i];
      expect([r.nombre, r.estado, r.lastDate, r.avgCount]).toEqual([t.nombre, t.estado, t.lastDate, t.avgCount]);
      close(r.lastPriceUsd, t.lastPriceUsd, 1e-5);
      close(r.avgPriceUsd, t.avgPriceUsd, 1e-5);
      close(r.diffPct, t.diffPct, 1e-4);
    });
  });

  test('the same lines are discarded for the same reasons', () => {
    const key = (d: { nombre: string; docNum: string; coArt: string; reason: string }) => `${d.nombre}|${d.docNum}|${d.coArt.trim()}|${d.reason}`;
    expect(fromSql.descartados.map(key).sort()).toEqual(fromTs.descartados.map(key).sort());
  });
});
