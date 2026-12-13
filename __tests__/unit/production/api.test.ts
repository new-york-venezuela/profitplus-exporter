process.env.JWT_SECRET = 'test-secret-key-for-testing-only';

import { describe, test, expect, mock, beforeAll } from 'bun:test';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { NextRequest } from 'next/server';

// A throwaway database: getDb() reads SQLITE_PATH when it is first imported, so set it before any import of it.
const dir = mkdtempSync(path.join(tmpdir(), 'production-api-'));
mkdirSync(path.join(dir, 'data'));
process.env.SQLITE_PATH = dir;

function recordsetFor(sql: string): Record<string, unknown>[] {
  if (sql.includes('MIN(fs.DateKey)')) return [{ FromKey: 20260316, ToKey: 20261208 }];
  if (sql.includes('cur.CustomerName')) return [{ Code: 'C1', Name: 'Tienda', SellerName: 'V1', SegCode: 'S', RouteNumber: 1, IsInactive: false, EntityName: 'Tienda', RootCode: 'C1' }];
  return [];
}
mock.module('@/lib/db/dwh-mssql', () => ({
  getDwhPool: async () => ({
    request: () => {
      const req = { input: () => req, query: async (sql: string) => ({ recordset: recordsetFor(sql) }) };
      return req;
    },
  }),
}));

const { migrate } = await import('drizzle-orm/bun-sqlite/migrator');
const { getDb } = await import('@/lib/db/sqlite');
const schema = await import('@/lib/db/schema');
const { signToken } = await import('@/lib/auth/session');
const plans = await import('@/app/api/production/plans/route');
const planById = await import('@/app/api/production/plans/[id]/route');

let admin = '';
let planner = '';
let outsider = '';
beforeAll(async () => {
  const db = getDb();
  migrate(db, { migrationsFolder: './migrations/sqlite' });
  const id = db.insert(schema.users).values({ email: 'u@example.com', name: 'u', passwordHash: 'x', role: 'user', createdAt: 1 })
    .returning({ id: schema.users.id }).get()!.id;
  admin = await signToken({ sub: '1000', role: 'admin', name: 'Ana' });
  const plannerId = db.insert(schema.users).values({ email: 'p@example.com', name: 'p', passwordHash: 'x', role: 'user', createdAt: 1 })
    .returning({ id: schema.users.id }).get()!.id;
  db.insert(schema.userModules).values({ userId: plannerId, module: 'production' }).run();
  planner = await signToken({ sub: String(plannerId), role: 'user', name: 'p' });
  outsider = await signToken({ sub: String(id), role: 'user', name: 'u' });
});

const request = (method: string, body: unknown, token?: string) => new NextRequest('http://localhost/api/production/plans', {
  method, body: body === undefined ? undefined : JSON.stringify(body), headers: token ? { cookie: `session=${token}` } : {},
});
const newPlan = { bakeDate: '2026-12-14', deliveryDates: ['2026-12-15'], skus: [{ code: 'A', name: 'Pan' }] };
const params = (id: string) => ({ params: Promise.resolve({ id }) });

describe('production plans API', () => {
  test('401 without a session, 403 without the module', async () => {
    expect((await plans.POST(request('POST', newPlan))).status).toBe(401);
    expect((await plans.POST(request('POST', newPlan, outsider))).status).toBe(403);
    expect((await planById.GET(request('GET', undefined, outsider), params('1'))).status).toBe(403);
    expect((await planById.PATCH(request('PATCH', { action: 'approve' }, outsider), params('1'))).status).toBe(403);
  });
  test('create, duplicate, approve, then edits are refused', async () => {
    const created = await plans.POST(request('POST', newPlan, admin));
    expect(created.status).toBe(201);
    const { id } = await created.json();
    const again = await plans.POST(request('POST', newPlan, admin));
    expect(again.status).toBe(409);
    expect((await again.json()).planId).toBe(id);

    const approved = await planById.PATCH(request('PATCH', { action: 'approve' }, admin), params(String(id)));
    const plan = await approved.json();
    expect(plan).toMatchObject({ status: 'approved', orderNumber: 1, approvedBy: 'Ana' });
    const locked = await planById.PATCH(request('PATCH', { action: 'quantity', sku: 'A', final: 5 }, admin), params(String(id)));
    expect(locked.status).toBe(409);
  });
  test('a refused duplicate keeps the saved SKU list; delete frees only never-approved drafts', async () => {
    const draft = { ...newPlan, bakeDate: '2026-12-16', deliveryDates: ['2026-12-17'] };
    const { id } = await (await plans.POST(request('POST', draft, admin))).json();
    await plans.POST(request('POST', { ...draft, skus: [{ code: 'Z', name: 'Otro' }] }, admin));
    const { readSkus } = await import('@/lib/production/repo');
    expect(readSkus(getDb()).map(s => s.code)).toEqual(['A']);
    expect((await planById.DELETE(request('DELETE', undefined, outsider), params(String(id)))).status).toBe(403);
    expect((await planById.DELETE(request('DELETE', undefined, admin), params(String(id)))).status).toBe(200);
    expect((await planById.DELETE(request('DELETE', undefined, admin), params(String(id)))).status).toBe(404);
    expect((await planById.DELETE(request('DELETE', undefined, planner), params('1'))).status).toBe(409);
    expect((await planById.DELETE(request('DELETE', undefined, admin), params('1'))).status).toBe(200);
  });
  test('400 on a bad body, 404 on an unknown plan', async () => {
    expect((await plans.POST(request('POST', { ...newPlan, skus: [] }, admin))).status).toBe(400);
    expect((await planById.GET(request('GET', undefined, admin), params('999'))).status).toBe(404);
    expect((await planById.GET(request('GET', undefined, admin), params('abc'))).status).toBe(404);
  });
});
