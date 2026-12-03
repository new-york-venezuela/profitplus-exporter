import { describe, expect, test } from 'bun:test';
import * as XLSX from 'xlsx';
import type { PriceRow, PriceTable } from '../build';
import { buildPriceWorkbook } from '../workbook';

const row = (over: Partial<PriceRow>): PriceRow => ({
  nombre: 'Azucar', categoria: 'Insumo', unidad: 'KG', estado: 'ok', fuente: 'actual', nota: '',
  lastPriceUsd: 1.8, lastDate: '2026-11-24', lastSupplier: 'Prov', lastDoc: 'D1', lastArticle: 'A1',
  avgPriceUsd: 1.6, avgCount: 2, diffPct: 0.125, lastPerPieceUsd: null, avgPerPieceUsd: null, ...over,
});
const table: PriceTable = {
  rows: [row({}), row({ nombre: 'Orégano', estado: 'sin_compras', fuente: null, lastPriceUsd: null, lastDate: null, avgPriceUsd: null, diffPct: null, avgCount: 0 }), row({ nombre: 'Agua', estado: 'fijo', fuente: 'fijo', lastPriceUsd: 0.5, lastDate: null, avgPriceUsd: null, diffPct: null })],
  sinCompras: [{ nombre: 'Orégano', motivo: 'Sin compras registradas' }],
  descartados: [{ nombre: 'Azucar', source: 'actual', docNum: 'D9', coArt: 'A1', fecEmis: '2026-06-23', coUni: 'SAC', quantity: 3, reason: 'unidad' }],
  candidatos: [{ source: 'actual', coArt: 'ZZ', artDes: 'Otro', lastDate: '2026-10-05', lines: 2 }],
};

describe('buildPriceWorkbook', () => {
  const wb = XLSX.read(buildPriceWorkbook(table), { type: 'buffer' });
  const sheet = (name: string) => XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[name]);
  test('four sheets in order', () => {
    expect(wb.SheetNames).toEqual(['Precios', 'Sin compras', 'Descartados', 'Candidatos']);
  });
  test('inventory columns appear only for the DWH export', () => {
    const withStock = { ...table, rows: [{ ...table.rows[0], stock: { total: 350, unit: 'KG', sameUnit: true, byWarehouse: [], coverageDays: null } }, { ...table.rows[1], stock: null }] } as unknown as PriceTable;
    const on = XLSX.read(buildPriceWorkbook(withStock, { includeStock: true }), { type: 'buffer' });
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(on.Sheets['Precios']);
    expect(rows[0]).toMatchObject({ Inventario: 350, 'Unidad inventario': 'KG' });
    expect(rows[1]).toMatchObject({ Inventario: 'Sin datos' });
    const off = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets['Precios']);
    expect(Object.keys(off[0])).not.toContain('Inventario');
  });
  test('the DWH export leaves the Candidatos sheet out', () => {
    const slim = XLSX.read(buildPriceWorkbook(table, { includeCandidatos: false }), { type: 'buffer' });
    expect(slim.SheetNames).toEqual(['Precios', 'Sin compras', 'Descartados']);
  });
  test('numeric price stays numeric; percent is a number', () => {
    const [a] = sheet('Precios');
    expect(a['Último precio (USD)']).toBe(1.8);
    expect(a['Dif. último vs prom. (%)']).toBe(12.5);
    expect(a['Fuente']).toBe('Actual');
  });
  test('null price renders Sin datos, never 0', () => {
    const o = sheet('Precios')[1];
    expect(o['Último precio (USD)']).toBe('Sin datos');
    expect(o['Promedio 2 meses (USD)']).toBe('Sin datos');
  });
  test('fixed estimate shows Fijo', () => {
    const w = sheet('Precios')[2];
    expect(w['Fuente']).toBe('Fijo');
    expect(w['Último precio (USD)']).toBe(0.5);
  });
  test('side sheets carry their rows', () => {
    expect(sheet('Sin compras')[0]).toMatchObject({ Nombre: 'Orégano' });
    expect(sheet('Descartados')[0]).toMatchObject({ Motivo: 'unidad', Documento: 'D9' });
    expect(sheet('Candidatos')[0]).toMatchObject({ Artículo: 'Otro', Líneas: 2 });
  });
});
