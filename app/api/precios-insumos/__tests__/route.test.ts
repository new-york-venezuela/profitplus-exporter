import { beforeEach, describe, expect, mock, test } from 'bun:test';
import { NextRequest, NextResponse } from 'next/server';

let access: { ok: true; session: { sub: string } } | { ok: false; response: NextResponse } = {
  ok: false,
  response: NextResponse.json({ error: 'No autorizado' }, { status: 401 }),
};
const table = {
  rows: [{ nombre: 'Azucar', categoria: 'Insumo', unidad: 'KG', estado: 'ok', fuente: 'actual', nota: '', lastPriceUsd: 1.8, lastDate: '2026-11-24', lastSupplier: 'P', lastDoc: 'D1', lastArticle: 'A1', avgPriceUsd: 1.7, avgCount: 2, diffPct: 0.05, lastPerPieceUsd: null, avgPerPieceUsd: null }],
  sinCompras: [], descartados: [], candidatos: [],
};
let loaded = 0;
mock.module('@/lib/dwh/access', () => ({ requireDwhAccess: async () => access }));
mock.module('@/lib/db/mssql', () => ({ getPool: async () => ({}) }));
mock.module('@/lib/purchase-prices/load', () => ({ loadPriceTable: async () => { loaded++; return table; }, MappingError: class extends Error {} }));
mock.module('@/lib/analytics/posthog', () => ({ captureException: () => {} }));
const { GET } = await import('../route');

beforeEach(() => { loaded = 0; });

describe('GET /api/precios-insumos', () => {
  test('401 without a session, nothing loaded', async () => {
    access = { ok: false, response: NextResponse.json({ error: 'No autorizado' }, { status: 401 }) };
    const res = await GET(new NextRequest('http://localhost/api/precios-insumos'));
    expect(res.status).toBe(401);
    expect(loaded).toBe(0);
  });
  test('403 without the dwh module, nothing loaded', async () => {
    access = { ok: false, response: NextResponse.json({ error: 'Prohibido' }, { status: 403 }) };
    const res = await GET(new NextRequest('http://localhost/api/precios-insumos'));
    expect(res.status).toBe(403);
    expect(loaded).toBe(0);
  });
  test('200 JSON with rows for a dwh user', async () => {
    access = { ok: true, session: { sub: '1' } };
    const res = await GET(new NextRequest('http://localhost/api/precios-insumos'));
    expect(res.status).toBe(200);
    expect((await res.json()).rows[0].nombre).toBe('Azucar');
  });
  test('?format=xlsx returns a workbook download', async () => {
    access = { ok: true, session: { sub: '1' } };
    const res = await GET(new NextRequest('http://localhost/api/precios-insumos?format=xlsx'));
    expect(res.headers.get('Content-Type')).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    expect(res.headers.get('Content-Disposition')).toContain('precios-insumos-');
    expect((await res.arrayBuffer()).byteLength).toBeGreaterThan(100);
  });
});
