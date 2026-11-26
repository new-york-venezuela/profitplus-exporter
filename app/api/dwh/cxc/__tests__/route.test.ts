import { describe, test, expect } from 'bun:test';
import { GET } from '../route';
import { NextRequest } from 'next/server';

describe('GET /api/dwh/cxc', () => {
  test('rejects unauthenticated requests with 401', async () => {
    const req = new NextRequest('http://localhost/api/dwh/cxc');
    const res = await GET(req);
    expect(res.status).toBe(401);
  });

  test('rejects unauthenticated requests with 401 for section=debtConcentration', async () => {
    const req = new NextRequest('http://localhost/api/dwh/cxc?section=debtConcentration');
    const res = await GET(req);
    expect(res.status).toBe(401);
  });

  test('the weekday-by-vencimiento query is gone from the route', async () => {
    const source = await Bun.file(new URL('../route.ts', import.meta.url)).text();
    expect(source).not.toContain('weekdayVencimiento');
    expect(source).not.toContain('WEEKDAY_VENCIMIENTO');
  });

  test('rejects unauthenticated requests with 401 for section=clientes', async () => {
    const req = new NextRequest('http://localhost/api/dwh/cxc?section=clientes');
    const res = await GET(req);
    expect(res.status).toBe(401);
  });
});
