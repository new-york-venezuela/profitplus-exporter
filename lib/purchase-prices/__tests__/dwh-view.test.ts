import { describe, expect, test } from 'bun:test';
import { buildPriceTable } from '../build';
import { buildDwhPriceResponse, type DwhItem, type DwhPurchaseRow } from '../dwh-view';
import type { MappingRow, PurchaseLine } from '../types';

const item = (o: Partial<DwhItem> & Pick<DwhItem, 'nombre'>): DwhItem => ({
  categoria: 'Insumo', unidad: 'KG', nota: '', precioFijoUsd: null, gramosPorPieza: null, unidadesPorPaquete: null, articleCount: 1, ...o,
});
const buy = (o: Partial<DwhPurchaseRow> & Pick<DwhPurchaseRow, 'nombre' | 'date' | 'priceUsd'>): DwhPurchaseRow => ({
  supplier: 'Prov A', docNum: 'D1', renglon: 1, productCode: '0001', quantity: 10, unitCode: 'KG', discardReason: null, ...o,
});
const build = (items: DwhItem[], purchases: DwhPurchaseRow[], loadedAtUtc: string | null = '2026-12-03T10:00:00.000Z') =>
  buildDwhPriceResponse({ items, purchases, loadedAtUtc });

describe('buildDwhPriceResponse', () => {
  test('empty inputs: no rows, no load date', () => {
    expect(build([], [], null)).toEqual({ rows: [], descartados: [], loadedAtUtc: null });
  });

  test('fixed price item: fijo row, per-piece when available, no detail', () => {
    const r = build([item({ nombre: 'Agua', precioFijoUsd: 0.5, gramosPorPieza: 1000 })], []).rows[0];
    expect(r).toMatchObject({ estado: 'fijo', fuente: 'fijo', lastPriceUsd: 0.5, lastPerPieceUsd: 0.5, detail: null });
  });

  test('item without accepted purchases: sin_compras with nulls, never zero', () => {
    const r = build([item({ nombre: 'Sal' })], [buy({ nombre: 'Sal', date: '2026-11-01', priceUsd: null, discardReason: 'sin_tasa' })]).rows[0];
    expect(r).toMatchObject({ estado: 'sin_compras', fuente: null, lastPriceUsd: null, avgPriceUsd: null, diffPct: null, detail: null });
  });

  test('last, weighted 60-day average and diff match buildPriceTable for the same lines', () => {
    const buys = [
      buy({ nombre: 'Harina', date: '2026-09-01', priceUsd: 0.9, quantity: 100, docNum: 'A' }),
      buy({ nombre: 'Harina', date: '2026-10-20', priceUsd: 0.8, quantity: 300, docNum: 'B' }),
      buy({ nombre: 'Harina', date: '2026-11-15', priceUsd: 0.7, quantity: 100, docNum: 'C', supplier: 'Prov B' }),
    ];
    const mapping: MappingRow = { nombre: 'Harina', categoria: 'Insumo', unidad: 'KG', coArtActual: ['0001'], coArtLegacy: [], nota: '', precioFijoUsd: null, gramosPorPieza: null, unidadesPorPaquete: null };
    const lines: PurchaseLine[] = buys.map(b => ({
      source: 'actual', docNum: b.docNum, renglon: 1, coArt: '0001', artDes: '', coUni: 'KG', coMone: 'USD', fecEmis: b.date,
      costUnitBsd: 0, costUnitOm: b.priceUsd!, quantity: b.quantity, supplier: b.supplier,
    }));
    const expected = buildPriceTable({ mapping: [mapping], lines, rateFor: () => null, includeLegacy: false }).rows[0];
    const got = build([item({ nombre: 'Harina' })], buys).rows[0];
    expect(got).toMatchObject({
      estado: 'ok', fuente: 'actual', lastPriceUsd: expected.lastPriceUsd, lastDate: expected.lastDate, lastSupplier: 'Prov B',
      lastDoc: 'C', lastArticle: '0001', avgPriceUsd: expected.avgPriceUsd, avgCount: expected.avgCount, diffPct: expected.diffPct,
    });
    expect(got.detail!.frequency.purchases).toBe(3);
  });

  test('sin_compras says why: no mapped article, everything discarded, or simply nothing bought', () => {
    const res = build([item({ nombre: 'A', articleCount: 0 }), item({ nombre: 'B' }), item({ nombre: 'C' })], [
      buy({ nombre: 'B', date: '2026-11-01', priceUsd: null, discardReason: 'unidad' }),
    ]);
    expect(res.rows.map(r => r.motivo)).toEqual(['Sin artículo mapeado', 'Todas las líneas descartadas', 'Sin compras registradas']);
  });

  test('priced and fixed items have no motivo', () => {
    const res = build([item({ nombre: 'X' }), item({ nombre: 'Agua', precioFijoUsd: 0.5 })], [buy({ nombre: 'X', date: '2026-11-01', priceUsd: 1 })]);
    expect(res.rows.map(r => r.motivo)).toEqual([null, null]);
  });

  test('same-day purchases: the later document number wins', () => {
    const r = build([item({ nombre: 'X' })], [
      buy({ nombre: 'X', date: '2026-11-01', priceUsd: 1, docNum: 'D1' }),
      buy({ nombre: 'X', date: '2026-11-01', priceUsd: 2, docNum: 'D2' }),
    ]).rows[0];
    expect(r.lastPriceUsd).toBe(2);
  });

  test('purchase without supplier: no last supplier, grouped as Sin proveedor in the detail', () => {
    const r = build([item({ nombre: 'X' })], [buy({ nombre: 'X', date: '2026-11-01', priceUsd: 1, supplier: null })]).rows[0];
    expect(r.lastSupplier).toBeNull();
    expect(r.detail!.suppliers[0].supplier).toBe('Sin proveedor');
  });

  test('per-piece prices follow the mapping', () => {
    const r = build([item({ nombre: 'Bobina', gramosPorPieza: 4 })], [buy({ nombre: 'Bobina', date: '2026-11-01', priceUsd: 5 })]).rows[0];
    expect(r.lastPerPieceUsd).toBeCloseTo(0.02);
  });

  test('discarded lines go to descartados and never to the price or the detail', () => {
    const res = build([item({ nombre: 'X' })], [
      buy({ nombre: 'X', date: '2026-11-01', priceUsd: 1, docNum: 'OK' }),
      buy({ nombre: 'X', date: '2026-11-05', priceUsd: 99, docNum: 'BAD', discardReason: 'atipica' }),
    ]);
    expect(res.rows[0].lastPriceUsd).toBe(1);
    expect(res.rows[0].detail!.series.map(s => s.priceUsd)).toEqual([1]);
    expect(res.descartados).toEqual([{ nombre: 'X', source: 'actual', docNum: 'BAD', coArt: '0001', fecEmis: '2026-11-05', coUni: 'KG', quantity: 10, reason: 'atipica' }]);
  });

  test('rows keep the item order and the load date is passed through', () => {
    const res = build([item({ nombre: 'B' }), item({ nombre: 'A' })], []);
    expect(res.rows.map(r => r.nombre)).toEqual(['B', 'A']);
    expect(res.loadedAtUtc).toBe('2026-12-03T10:00:00.000Z');
  });
});
