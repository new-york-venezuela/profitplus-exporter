import { and, eq } from 'drizzle-orm';
import type { BunSQLiteDatabase } from 'drizzle-orm/bun-sqlite';
import { NextRequest, NextResponse } from 'next/server';
import * as schema from '@/lib/db/schema';
import { getDb } from '@/lib/db/sqlite';
import { getSessionFromRequest } from '@/lib/inventory/access';
import type { SessionPayload } from '@/lib/auth/session';

export async function hasProductionAccess(db: BunSQLiteDatabase<typeof schema>, userId: string, role: 'user' | 'admin'): Promise<boolean> {
  if (role === 'admin') return true;
  const grant = db.select({ id: schema.userModules.id }).from(schema.userModules)
    .where(and(eq(schema.userModules.userId, parseInt(userId, 10)), eq(schema.userModules.module, 'production')))
    .get();
  return grant !== undefined;
}

export async function requireProductionAccess(request: NextRequest): Promise<
  { ok: true; session: SessionPayload } | { ok: false; response: NextResponse }
> {
  const session = await getSessionFromRequest(request);
  if (!session) return { ok: false, response: NextResponse.json({ error: 'No autorizado' }, { status: 401 }) };
  if (!(await hasProductionAccess(getDb(), session.sub, session.role))) {
    return { ok: false, response: NextResponse.json({ error: 'Prohibido' }, { status: 403 }) };
  }
  return { ok: true, session };
}
