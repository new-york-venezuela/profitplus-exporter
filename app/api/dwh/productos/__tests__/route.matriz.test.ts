import { beforeEach, describe, expect, mock, test } from 'bun:test';
import { NextRequest, NextResponse } from 'next/server';

interface Captured { sql: string; inputs: Record<string, unknown> }
const queries: Captured[] = [];
const captured: unknown[] = [];
let failWith: Error | null = null;
let denied = false;

// Fixture: one segmento X, route 1. S1 (seller 1) is the store under test; S2..S7 (seller 2) are its peers.
// Every store buys 100 units in total; peers buy 20 of K and 80 of OTHER, S1 only 3 of K.
const CODES = ['S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7'];
const ATTRS = CODES.map(code => ({
  Code: code, Name: `Tienda ${code}`, LegalEntityKey: null, LegalEntityName: null, SegCode: 'X', SegmentName: 'Tipo X',
  RouteNumber: 1, IsInactive: 0, SalesRepKey: code === 'S1' ? 1 : 2, SalesRepName: code === 'S1' ? 'Juan' : 'Ana',
}));
const SKU_ROWS = CODES.flatMap(code => [
  { Store: code, Sku: 'K', SkuName: 'Pan K', Linea: 'Panes', Sublinea: 'Pan A', Units: code === 'S1' ? 3 : 20 },
  { Store: code, Sku: 'OTHER', SkuName: 'Otro', Linea: 'Panes', Sublinea: 'Pan A', Units: code === 'S1' ? 97 : 80 },
]);
const TOTALS = CODES.map(code => ({ Store: code, Units: 100 }));

function respond(text: string): unknown[] {
  if (text.includes('SalesOnRoot')) return [];
  if (text.includes('FROM dim.Dim_Customer cur') && text.includes('LegalEntityName')) return ATTRS;
  if (text.includes('Dim_Product p')) return SKU_ROWS;
  if (text.includes('Dim_SalesRep r') && text.includes('EXISTS')) return [{ SalesRepKey: 1, Name: 'Juan' }, { SalesRepKey: 2, Name: 'Ana' }];
  if (text.includes('Dim_Zone z') && text.includes('ORDER BY z.RouteNumber')) return [{ RouteNumber: 1, ZoneName: 'Ruta 1' }];
  if (text.includes('fact.Fact_Sales')) return TOTALS;
  return [];
}

function makeRequest() {
  const inputs: Record<string, unknown> = {};
  const req = {
    input(name: string, a: unknown, b?: unknown) { inputs[name] = b === undefined ? a : b; return req; },
    async query(text: string) {
      if (failWith) throw failWith;
      queries.push({ sql: text, inputs });
      return { recordset: respond(text) };
    },
  };
  return req;
}
mock.module('@/lib/analytics/posthog', () => ({
  captureException: (err: unknown) => { captured.push(err); },
  captureEvent: () => {},
}));
mock.module('@/lib/db/dwh-mssql', () => ({ getDwhPool: async () => ({ request: makeRequest }) }));
mock.module('@/lib/dwh/access', () => ({
  requireDwhAccess: async () => (denied
    ? { ok: false, response: NextResponse.json({ error: 'Acceso denegado' }, { status: 403 }) }
    : { ok: true, session: { sub: '1', role: 'admin', name: 'T' } }),
}));
const { GET } = await import('../route');

const get = (qs: string) => GET(new NextRequest(`http://localhost/api/dwh/productos?${qs}`));
beforeEach(() => { queries.length = 0; captured.length = 0; failWith = null; denied = false; });

const cellOf = (body: { cells: { store: string; sku: string; units: number; expected: number | null }[] }, store: string, sku: string) =>
  body.cells.find(c => c.store === store && c.sku === sku);

describe('GET /api/dwh/productos section=matriz', () => {
  test('returns stores, skus and cells with expected units from peers', async () => {
    const res = await get('section=matriz&dateRange=month:2026-10');
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.stores.map((s: { code: string }) => s.code).sort()).toEqual(CODES);
    expect(body.skus.map((k: { code: string }) => k.code).sort()).toEqual(['K', 'OTHER']);
    expect(body.stores.find((s: { code: string }) => s.code === 'S1').seller).toEqual({ key: 1, name: 'Juan' });
    expect(cellOf(body, 'S1', 'K')?.units).toBe(3);
    expect(cellOf(body, 'S1', 'K')?.expected).toBeCloseTo(20, 6);
  });

  test('the seller / ruta / grupo filters narrow the rows but never change any expected value', async () => {
    const all = await (await get('section=matriz&dateRange=month:2026-10')).json();
    const filtered = await (await get('section=matriz&dateRange=month:2026-10&vendedor=1&ruta=1&grupo=X')).json();
    expect(filtered.stores.map((s: { code: string }) => s.code)).toEqual(['S1']);
    expect(cellOf(filtered, 'S1', 'K')?.expected).toBe(cellOf(all, 'S1', 'K')?.expected);
    // Store-side filters are applied in TypeScript: nothing user-controlled reaches the SQL text.
    for (const q of queries) {
      expect(q.sql).not.toContain('@ruta');
      expect(q.sql).not.toContain('@grupo');
    }
  });

  test('product filters are bound with .input() and never concatenated', async () => {
    await get(`section=matriz&dateRange=month:2026-10&q=pan'--&categoria=Fresco&lineas=Panes`);
    const skuQ = queries.find(q => q.sql.includes('Dim_Product p'))!;
    expect(skuQ.sql).not.toContain("pan'--");
    expect(skuQ.sql).toContain('@categoria');
    expect(skuQ.inputs.categoria).toBe('Fresco');
    expect(skuQ.inputs.q).toBe("%pan'--%");
    expect(skuQ.inputs.linea0).toBe('Panes');
  });

  test('denied access returns the guard response without querying', async () => {
    denied = true;
    const res = await get('section=matriz');
    expect(res.status).toBe(403);
    expect(queries).toHaveLength(0);
  });

  test('a database error is a 500 { error } and is captured', async () => {
    failWith = new Error('boom');
    const res = await get('section=matriz');
    expect(res.status).toBe(500);
    expect(typeof (await res.json()).error).toBe('string');
    expect(captured).toHaveLength(1);
  });
});

describe('GET /api/dwh/productos option lists', () => {
  test('?vendedores=1 lists sellers', async () => {
    const body = await (await get('vendedores=1')).json();
    expect(body.vendedores).toEqual([{ value: '1', label: 'Juan' }, { value: '2', label: 'Ana' }]);
  });
  test('?rutas=1 lists routes', async () => {
    const body = await (await get('rutas=1')).json();
    expect(body.rutas).toEqual([{ value: '1', label: 'Ruta 1' }]);
  });
});
