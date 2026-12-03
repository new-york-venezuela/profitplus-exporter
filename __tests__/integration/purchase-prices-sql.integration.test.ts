// Read-only: runs the real body of dwh.Load_Fact_PurchasePrice (migrations/dwh/0050) on temp-table copies, rolled back.
// Excluded from `test`/`test:unit`: bun run test:purchase-prices-sql
import { afterAll, describe, expect, test } from 'bun:test';
import { getPool } from '@/lib/db/mssql';
import { priceSynthetic, stockSynthetic, type CoreItem, type CoreLine } from './purchase-prices-core-sql';

const items: CoreItem[] = [
  { unidad: 'KG', codes: ['A1', 'A2'] },
  { unidad: 'KG', precioFijoUsd: 0.5, codes: ['F1'] },
  { unidad: 'UNID', codes: ['U1'] },
];
const rates = [{ date: '2026-11-01', rate: 100 }, { date: '2026-11-10', rate: 200 }];
const line = (o: Partial<CoreLine> & Pick<CoreLine, 'doc'>): CoreLine => ({
  reng: 1, coArt: 'A1', coUni: 'KG', coMone: 'BSD', date: '2026-11-12', costUnit: 400, costUnitOm: 400, quantity: 10, ...o,
});

describe('Load_Fact_PurchasePrice core SQL', async () => {
  const pool = await getPool();
  afterAll(() => pool.close());
  const price = (lines: CoreLine[], suppliers?: { code: string; key: number }[]) =>
    priceSynthetic(pool, { items, lines, rates, suppliers });
  const only = async (l: CoreLine) => (await price([l]))[0];

  test('USD invoice prices at cost_unit_om, ignoring the BSD cost', async () => {
    const r = await only(line({ doc: 'D1', coMone: 'USD', costUnit: 1000, costUnitOm: 2.5 }));
    expect(r.priceUsd).toBeCloseTo(2.5, 6);
    expect(r.reason).toBeNull();
  });

  test('BSD invoice prices at cost_unit over the latest USD rate on or before the emission date', async () => {
    expect((await only(line({ doc: 'D2', date: '2026-11-12', costUnit: 400 }))).priceUsd).toBeCloseTo(2, 6); // rate 200
    expect((await only(line({ doc: 'D3', date: '2026-11-05', costUnit: 400 }))).priceUsd).toBeCloseTo(4, 6); // rate 100
  });

  test('no rate yet on the emission date: sin_tasa with a NULL price, never zero', async () => {
    const r = await only(line({ doc: 'D4', date: '2026-10-01' }));
    expect(r).toMatchObject({ priceUsd: null, reason: 'sin_tasa' });
  });

  test('USD invoice without cost_unit_om is sin_tasa', async () => {
    expect(await only(line({ doc: 'D5', coMone: 'USD', costUnitOm: null }))).toMatchObject({ priceUsd: null, reason: 'sin_tasa' });
  });

  test('BS invoices are moneda and other units are unidad, both without a price', async () => {
    expect(await only(line({ doc: 'D6', coMone: 'BS' }))).toMatchObject({ priceUsd: null, reason: 'moneda' });
    expect(await only(line({ doc: 'D7', coUni: 'UNID' }))).toMatchObject({ priceUsd: null, reason: 'unidad' });
    expect(await only(line({ doc: 'D8', coUni: 'kg' }))).toMatchObject({ reason: 'unidad' }); // unit match is case-sensitive
  });

  test('a line worth under 0.25 USD is atipica but keeps its price', async () => {
    const r = await only(line({ doc: 'D9', coMone: 'USD', costUnitOm: 0.02, quantity: 5 }));
    expect(r.reason).toBe('atipica');
    expect(r.priceUsd).toBeCloseTo(0.02, 6);
  });

  test('price more than 5x from the median (3+ valid lines, all codes of the item) is atipica', async () => {
    const mk = (doc: string, coArt: string, om: number) => line({ doc, coArt, coMone: 'USD', costUnitOm: om, costUnit: om * 100 });
    const rows = await price([mk('M1', 'A1', 1), mk('M2', 'A2', 1.1), mk('M3', 'A1', 0.9), mk('M4', 'A2', 10), mk('M5', 'A1', 0.1)]);
    const by = Object.fromEntries(rows.map(r => [r.invoice, r.reason]));
    expect(by).toEqual({ M1: null, M2: null, M3: null, M4: 'atipica', M5: 'atipica' });
  });

  test('fewer than 3 valid lines: no outlier rule', async () => {
    const mk = (doc: string, om: number) => line({ doc, coMone: 'USD', costUnitOm: om });
    const rows = await price([mk('N1', 1), mk('N2', 100)]);
    expect(rows.map(r => r.reason)).toEqual([null, null]);
  });

  test('voided invoices, fixed-price items and unmapped articles produce no rows', async () => {
    const rows = await price([line({ doc: 'V1', anulado: true }), line({ doc: 'V2', coArt: 'F1' }), line({ doc: 'V3', coArt: 'ZZ' })]);
    expect(rows).toEqual([]);
  });

  test('article codes match ignoring case, and rows carry the item key and the unit', async () => {
    const rows = await price([line({ doc: 'C1', coArt: 'a1' }), line({ doc: 'C2', coArt: 'U1', coUni: 'UNID' })]);
    expect(rows.map(r => [r.itemKey, r.invoice, r.unitCode])).toEqual([[1, 'C1', 'KG'], [3, 'C2', 'UNID']]);
  });

  test('supplier key is resolved when known and NULL when not', async () => {
    const rows = await price([line({ doc: 'S1', coProv: 'P1' }), line({ doc: 'S2', coProv: 'XX' })], [{ code: 'P1', key: 7 }]);
    expect(rows.map(r => r.supplierKey)).toEqual([7, null]);
  });

  describe('stock block', () => {
    const warehouses = [{ code: '14', name: 'Materia Prima' }, { code: '10', name: 'Empaque' }, { code: '13', name: 'Gastos' }];
    const units = [{ coArt: 'A1', unit: 'KG' }, { coArt: 'A2', unit: 'UNID' }, { coArt: 'U1', unit: 'UNID' }];
    const stock = (rows: { coArt: string; coAlma: string; stock: number; tipo?: string }[]) =>
      stockSynthetic(pool, { items, warehouses, primaryUnits: units, stock: rows });

    test('keeps only raw material (14) and packaging (10) warehouses, actual stock, non-zero', async () => {
      const rows = await stock([
        { coArt: 'A1', coAlma: '14', stock: 1891 },
        { coArt: 'A1', coAlma: '13', stock: 216 },            // Gastos: out
        { coArt: 'A1', coAlma: '10', stock: 0 },              // zero: out
        { coArt: 'U1', coAlma: '10', stock: 500 },
        { coArt: 'A1', coAlma: '14', stock: 7, tipo: 'LLE' }, // not actual stock: out
      ]);
      expect(rows.map(r => [r.itemKey, r.productCode, r.warehouseCode, r.stock])).toEqual([[1, 'A1', '14', 1891], [3, 'U1', '10', 500]]);
    });

    test('carries the warehouse name and the article primary unit', async () => {
      const rows = await stock([{ coArt: 'A2', coAlma: '14', stock: 12 }]);
      expect(rows[0]).toMatchObject({ warehouseName: 'Materia Prima', unitCode: 'UNID', stock: 12 });
    });

    test('unmapped and fixed-price articles have no stock rows', async () => {
      expect(await stock([{ coArt: 'ZZ', coAlma: '14', stock: 5 }, { coArt: 'F1', coAlma: '14', stock: 5 }])).toEqual([]);
    });

    test('article codes match ignoring case', async () => {
      expect((await stock([{ coArt: 'a1', coAlma: '14', stock: 3 }])).length).toBe(1);
    });
  });
});
