import { beforeEach, describe, expect, mock, test } from 'bun:test';
import * as XLSX from 'xlsx';
import { NextRequest, NextResponse } from 'next/server';

let access: { ok: true; session: { sub: string } } | { ok: false; response: NextResponse } = {
  ok: false,
  response: NextResponse.json({ error: 'No autorizado' }, { status: 401 }),
};
let inputs: unknown = {
  items: [{ nombre: 'Azucar', categoria: 'Insumo', unidad: 'KG', nota: '', precioFijoUsd: null, gramosPorPieza: null, unidadesPorPaquete: null, articleCount: 1 },
    { nombre: 'Sal', categoria: 'Insumo', unidad: 'KG', nota: '', precioFijoUsd: null, gramosPorPieza: null, unidadesPorPaquete: null, articleCount: 0 }],
  purchases: [
    { nombre: 'Azucar', date: '2026-11-24', supplier: 'P', docNum: 'D1', renglon: 1, productCode: 'A1', quantity: 10, unitCode: 'KG', priceUsd: 1.8, discardReason: null },
    { nombre: 'Azucar', date: '2026-11-25', supplier: 'P', docNum: 'D2', renglon: 1, productCode: 'A1', quantity: 1, unitCode: 'SAC', priceUsd: null, discardReason: 'unidad' },
  ],
  stock: [{ nombre: 'Azucar', productCode: 'A1', warehouseCode: '14', warehouseName: 'Materia Prima', unitCode: 'KG', stock: 350 }],
  loadedAtUtc: '2026-12-03T10:00:00.000Z',
};
let reads = 0;
let failRead = false;
const captured: unknown[] = [];
mock.module('@/lib/dwh/access', () => ({ requireDwhAccess: async () => access }));
mock.module('@/lib/db/dwh-mssql', () => ({ getDwhPool: async () => ({}) }));
mock.module('@/lib/purchase-prices/dwh-reader', () => ({
  fetchDwhPriceInputs: async () => { reads++; if (failRead) throw new Error('db down'); return inputs; },
}));
mock.module('@/lib/analytics/posthog', () => ({ captureException: (e: unknown) => { captured.push(e); } }));
const { GET } = await import('../route');

const req = (q = '') => new NextRequest(`http://localhost/api/dwh/precios-insumos${q}`);
beforeEach(() => { reads = 0; failRead = false; captured.length = 0; });

describe('GET /api/dwh/precios-insumos', () => {
  test('401 without a session, nothing read', async () => {
    access = { ok: false, response: NextResponse.json({ error: 'No autorizado' }, { status: 401 }) };
    expect((await GET(req())).status).toBe(401);
    expect(reads).toBe(0);
  });
  test('403 without the dwh module, nothing read', async () => {
    access = { ok: false, response: NextResponse.json({ error: 'Prohibido' }, { status: 403 }) };
    expect((await GET(req())).status).toBe(403);
    expect(reads).toBe(0);
  });
  test('200 JSON with priced rows, discards and the load date', async () => {
    access = { ok: true, session: { sub: '1' } };
    const res = await GET(req());
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.rows[0]).toMatchObject({ nombre: 'Azucar', lastPriceUsd: 1.8, estado: 'ok' });
    expect(body.descartados).toHaveLength(1);
    expect(body.rows[0].stock).toMatchObject({ total: 350, unit: 'KG', sameUnit: true });
    expect(body.loadedAtUtc).toBe('2026-12-03T10:00:00.000Z');
  });
  test('an empty DWH answers 200 with no rows and no load date', async () => {
    access = { ok: true, session: { sub: '1' } };
    const keep = inputs;
    inputs = { items: [], purchases: [], loadedAtUtc: null };
    const res = await GET(req());
    inputs = keep;
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ rows: [], descartados: [], loadedAtUtc: null });
  });
  test('?format=xlsx downloads Precios, Sin compras and Descartados only', async () => {
    access = { ok: true, session: { sub: '1' } };
    const res = await GET(req('?format=xlsx'));
    expect(res.headers.get('Content-Type')).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    expect(res.headers.get('Content-Disposition')).toContain('precios-insumos-');
    const wb = XLSX.read(new Uint8Array(await res.arrayBuffer()), { type: 'array' });
    expect(wb.SheetNames).toEqual(['Precios', 'Sin compras', 'Descartados']);
    const precios = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets['Precios']);
    expect(precios[0]).toMatchObject({ Nombre: 'Azucar', Inventario: 350, 'Unidad inventario': 'KG' });
    expect(precios[1]).toMatchObject({ Nombre: 'Sal', Inventario: 'Sin datos' });
    expect(XLSX.utils.sheet_to_json(wb.Sheets['Sin compras'])).toEqual([{ Nombre: 'Sal', Motivo: 'Sin artículo mapeado' }]);
  });
  test('a failing read is captured and answered as { error } with 500', async () => {
    access = { ok: true, session: { sub: '1' } };
    failRead = true;
    const res = await GET(req());
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'Error al cargar precios de insumos' });
    expect(captured).toHaveLength(1);
  });
});
