import { describe, expect, mock, test } from 'bun:test';
import { NextRequest } from 'next/server';

// The size guard's HTTP mapping: a too-large result is a 422 with a machine-readable code and the counts.
mock.module('@/lib/analytics/posthog', () => ({ captureException: () => {}, captureEvent: () => {} }));
mock.module('@/lib/db/dwh-mssql', () => ({ getDwhPool: async () => ({ request: () => ({ input() { return this; }, async query() { return { recordset: [] }; } }) }) }));
mock.module('@/lib/dwh/access', () => ({ requireDwhAccess: async () => ({ ok: true, session: { sub: '1', role: 'admin', name: 'T' } }) }));
mock.module('@/lib/productos/matriz-queries', () => ({
  fetchMatriz: async () => ({ tooLarge: { stores: 900, skus: 400, limit: 60000 } }),
  fetchVendedores: async () => [],
  fetchRutas: async () => [],
}));
const { GET } = await import('../route');

describe('GET /api/dwh/productos section=matriz size guard', () => {
  test('too-large result is HTTP 422 with code and counts', async () => {
    const res = await GET(new NextRequest('http://localhost/api/dwh/productos?section=matriz&dateRange=12m'));
    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.code).toBe('too_large');
    expect(body.stores).toBe(900);
    expect(body.skus).toBe(400);
    expect(body.limit).toBe(60000);
    expect(typeof body.error).toBe('string');
  });
});
