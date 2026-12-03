import { describe, expect, test } from 'bun:test';
import { fetchDwhPriceInputs } from '../dwh-reader';

// Fake pool answering the two reads in order: items, then purchase rows.
function fakePool(items: Record<string, unknown>[], purchases: Record<string, unknown>[], stock: Record<string, unknown>[] = []) {
  const answers = [items, purchases, stock];
  const queries: string[] = [];
  return {
    pool: { request: () => ({ query: async (q: string) => { queries.push(q); return { recordset: answers.shift() ?? [] }; } }) } as never,
    queries,
  };
}

describe('fetchDwhPriceInputs', () => {
  test('maps items and purchase rows, trims chars and turns DateKey into YYYY-MM-DD', async () => {
    const { pool, queries } = fakePool(
      [{ Nombre: 'Harina', Categoria: 'Insumo', Unidad: 'KG', Nota: 'x', PrecioFijoUsd: null, GramosPorPieza: null, UnidadesPorPaquete: '100.00000', ArticleCount: 2 }],
      [{ Nombre: 'Harina', DateKey: 20261115, Supplier: 'Prov B  ', InvoiceNumber: 'C   ', LineNumber: 2, ProductCode: '0001  ', Quantity: '100.00000', UnitCode: 'KG', PriceUsd: '0.700000', DiscardReason: null, LoadedAtUtc: new Date('2026-12-03T10:00:00Z') }],
    );
    const out = await fetchDwhPriceInputs(pool);
    expect(out.items).toEqual([{ nombre: 'Harina', categoria: 'Insumo', unidad: 'KG', nota: 'x', precioFijoUsd: null, gramosPorPieza: null, unidadesPorPaquete: 100, articleCount: 2 }]);
    expect(out.purchases).toEqual([{
      nombre: 'Harina', date: '2026-11-15', supplier: 'Prov B', docNum: 'C', renglon: 2, productCode: '0001',
      quantity: 100, unitCode: 'KG', priceUsd: 0.7, discardReason: null,
    }]);
    expect(out.loadedAtUtc).toBe('2026-12-03T10:00:00.000Z');
    expect(queries[0]).toContain('dim.Dim_PurchaseItem');
    expect(queries[0]).toContain('SortOrder');
    expect(queries[1]).toContain('fact.Fact_PurchasePrice');
  });

  test('null price and null supplier stay null; an empty DWH has no load date', async () => {
    const { pool } = fakePool([], []);
    expect(await fetchDwhPriceInputs(pool)).toEqual({ items: [], purchases: [], stock: [], loadedAtUtc: null });
    const f = fakePool(
      [{ Nombre: 'X', Categoria: 'Insumo', Unidad: 'KG', Nota: '', PrecioFijoUsd: null, GramosPorPieza: null, UnidadesPorPaquete: null, ArticleCount: 0 }],
      [{ Nombre: 'X', DateKey: 20261101, Supplier: null, InvoiceNumber: 'D', LineNumber: 1, ProductCode: 'A', Quantity: 1, UnitCode: 'KG', PriceUsd: null, DiscardReason: 'sin_tasa', LoadedAtUtc: new Date('2026-12-03T10:00:00Z') }],
    );
    const out = await fetchDwhPriceInputs(f.pool);
    expect(out.purchases[0]).toMatchObject({ supplier: null, priceUsd: null, discardReason: 'sin_tasa' });
  });

  test('reads the inventory rows with trimmed codes and numeric stock', async () => {
    const { pool, queries } = fakePool([], [], [{ Nombre: 'Harina', ProductCode: '0001  ', WarehouseCode: '14', WarehouseName: 'Materia Prima', UnitCode: 'KG', Stock: '1891.00000' }]);
    const out = await fetchDwhPriceInputs(pool);
    expect(out.stock).toEqual([{ nombre: 'Harina', productCode: '0001', warehouseCode: '14', warehouseName: 'Materia Prima', unitCode: 'KG', stock: 1891 }]);
    expect(queries[2]).toContain('fact.Fact_PurchaseItemStock');
  });
});
