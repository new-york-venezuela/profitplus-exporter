import { describe, expect, test } from 'bun:test';
import { buildPriceTable } from '../build';
import type { MappingRow, PurchaseLine, RateFor } from '../types';

const rateFor: RateFor = () => 1000;
function m(over: Partial<MappingRow> = {}): MappingRow {
  return { nombre: 'Azucar', categoria: 'Insumo', unidad: 'KG', coArtActual: ['A1'], coArtLegacy: ['L1'], nota: '', precioFijoUsd: null, gramosPorPieza: null, unidadesPorPaquete: null, ...over };
}
function l(over: Partial<PurchaseLine> = {}): PurchaseLine {
  return { source: 'actual', docNum: 'D1', renglon: 1, coArt: 'A1', artDes: 'Azucar', coUni: 'KG', coMone: 'BSD', fecEmis: '2026-11-24', costUnitBsd: 1000, costUnitOm: null, quantity: 100, supplier: 'Prov', ...over };
}

describe('buildPriceTable', () => {
  test('current wins over legacy', () => {
    const t = buildPriceTable({ mapping: [m()], lines: [l(), l({ source: 'legacy', coArt: 'L1', docNum: 'L', costUnitBsd: 5000 })], rateFor, includeLegacy: true });
    expect(t.rows[0].fuente).toBe('actual');
    expect(t.rows[0].lastPriceUsd).toBe(1);
  });
  test('legacy only is used when current has none; excluded when includeLegacy is false', () => {
    const lines = [l({ source: 'legacy', coArt: 'L1', fecEmis: '2026-02-01' })];
    const withLegacy = buildPriceTable({ mapping: [m()], lines, rateFor, includeLegacy: true });
    expect(withLegacy.rows[0].fuente).toBe('legacy');
    const without = buildPriceTable({ mapping: [m()], lines, rateFor, includeLegacy: false });
    expect(without.rows[0].estado).toBe('sin_compras');
    expect(without.sinCompras.map(s => s.nombre)).toEqual(['Azucar']);
  });
  test('several current articles: latest across all, article named', () => {
    const t = buildPriceTable({
      mapping: [m({ nombre: 'Extra', coArtActual: ['A1', 'A2', 'A3'], coArtLegacy: [] })],
      lines: [l({ coArt: 'A1', fecEmis: '2026-10-01' }), l({ coArt: 'A3', fecEmis: '2026-11-05', docNum: 'D3' }), l({ coArt: 'A2', fecEmis: '2026-09-01' })],
      rateFor, includeLegacy: false,
    });
    expect(t.rows[0].lastArticle).toBe('A3');
    expect(t.rows[0].lastDoc).toBe('D3');
    expect(t.rows[0].lastSupplier).toBe('Prov');
  });
  test('fixed price row', () => {
    const t = buildPriceTable({ mapping: [m({ nombre: 'Agua', coArtActual: [], coArtLegacy: [], precioFijoUsd: 0.5 })], lines: [], rateFor, includeLegacy: true });
    expect(t.rows[0]).toMatchObject({ estado: 'fijo', fuente: 'fijo', lastPriceUsd: 0.5, lastDate: null });
    expect(t.sinCompras).toHaveLength(0);
  });
  test('all lines discarded: sin compras, nulls, discards listed', () => {
    const t = buildPriceTable({ mapping: [m()], lines: [l({ coUni: 'SAC' })], rateFor, includeLegacy: true });
    expect(t.rows[0]).toMatchObject({ estado: 'sin_compras', lastPriceUsd: null, avgPriceUsd: null, diffPct: null });
    expect(t.sinCompras).toHaveLength(1);
    expect(t.descartados[0]).toMatchObject({ nombre: 'Azucar', reason: 'unidad', docNum: 'D1' });
  });
  test('diffPct is last/avg - 1', () => {
    const t = buildPriceTable({
      mapping: [m({ coArtLegacy: [] })],
      lines: [l({ fecEmis: '2026-11-24', costUnitBsd: 1500, quantity: 100 }), l({ docNum: 'D0', fecEmis: '2026-11-10', costUnitBsd: 500, quantity: 100 })],
      rateFor, includeLegacy: false,
    });
    expect(t.rows[0].avgPriceUsd).toBe(1);
    expect(t.rows[0].diffPct).toBeCloseTo(0.5, 10);
    expect(t.rows[0].avgCount).toBe(2);
  });
  test('per-piece prices use mapping data', () => {
    const t = buildPriceTable({ mapping: [m({ gramosPorPieza: 4 })], lines: [l({ costUnitBsd: 8000 })], rateFor, includeLegacy: false });
    expect(t.rows[0].lastPerPieceUsd).toBeCloseTo(0.032, 10);
  });
  test('unmapped purchased articles are candidatos; mapped ones are not', () => {
    const t = buildPriceTable({ mapping: [m()], lines: [l(), l({ coArt: 'ZZ', artDes: 'Otro', fecEmis: '2026-10-01' }), l({ coArt: 'ZZ', artDes: 'Otro', fecEmis: '2026-10-05', docNum: 'D9' })], rateFor, includeLegacy: false });
    expect(t.candidatos).toEqual([{ source: 'actual', coArt: 'ZZ', artDes: 'Otro', lastDate: '2026-10-05', lines: 2 }]);
  });
  test('nota is copied and rows follow mapping order', () => {
    const t = buildPriceTable({ mapping: [m({ nombre: 'B', nota: 'Sustituto: girasol' }), m({ nombre: 'A' })], lines: [l()], rateFor, includeLegacy: false });
    expect(t.rows.map(r => r.nombre)).toEqual(['B', 'A']);
    expect(t.rows[0].nota).toBe('Sustituto: girasol');
  });
});
