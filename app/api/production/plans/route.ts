import { NextRequest, NextResponse } from 'next/server';
import { captureEvent, captureException } from '@/lib/analytics/posthog';
import { DEFAULT_ROOT_SHARE_THRESHOLD, getFlaggedRootCodes } from '@/app/api/dwh/lib/consignment';
import { getDwhPool } from '@/lib/db/dwh-mssql';
import { getDb } from '@/lib/db/sqlite';
import { localIsoDate } from '@/lib/local-date';
import { requireProductionAccess } from '@/lib/production/access';
import { buildPlan } from '@/lib/production/build';
import { fetchCustomers, fetchDataRange, fetchReturns, fetchSales } from '@/lib/production/queries';
import { createPlan, DuplicatePlanError, listPlans, saveSkus } from '@/lib/production/repo';
import { parseNewPlan } from '@/lib/production/validators';
import { addDays } from '@/lib/seguimiento/iso-date';

export const dynamic = 'force-dynamic';

const LOAD_DAYS = 18 * 7; // 8 weeks shown, 8 more to measure the error, room for holidays
const CONSIGNMENT_DAYS = 365;

export async function GET(request: NextRequest) {
  const auth = await requireProductionAccess(request);
  if (!auth.ok) return auth.response;
  return NextResponse.json({ plans: listPlans(getDb()) });
}

export async function POST(request: NextRequest) {
  const auth = await requireProductionAccess(request);
  if (!auth.ok) return auth.response;
  const parsed = parseNewPlan(await request.json().catch(() => null));
  if ('error' in parsed) return NextResponse.json(parsed, { status: 400 });

  try {
    const pool = await getDwhPool();
    const range = await fetchDataRange(pool);
    if (!range) return NextResponse.json({ error: 'No hay ventas cargadas' }, { status: 409 });

    const today = localIsoDate();
    const loadFrom = addDays(range.to, -(LOAD_DAYS - 1));
    const dataFrom = loadFrom > range.from ? loadFrom : range.from;
    const key = (d: string) => Number(d.replace(/-/g, ''));
    // Both bounds are integers derived from the DWH's own DateKey range, never from the request.
    const roots = await getFlaggedRootCodes(
      `AND fs.DateKey BETWEEN ${key(addDays(range.to, -CONSIGNMENT_DAYS))} AND ${key(range.to)}`,
      DEFAULT_ROOT_SHARE_THRESHOLD,
    );
    const [sales, returns, customers] = await Promise.all([
      fetchSales(pool, dataFrom, range.to), fetchReturns(pool, dataFrom, range.to), fetchCustomers(pool, roots),
    ]);
    const plan = buildPlan({ ...parsed, today, dataFrom, dataTo: range.to, sales, returns, customers });

    const db = getDb();
    const id = createPlan(db, plan, auth.session.name);
    saveSkus(db, parsed.skus); // only after the plan exists: a refused duplicate changes nothing
    captureEvent(auth.session.sub, 'production_plan_created', { planId: id, skus: parsed.skus.length });
    return NextResponse.json({ id }, { status: 201 });
  } catch (error) {
    if (error instanceof DuplicatePlanError) {
      return NextResponse.json({ error: error.message, planId: error.planId }, { status: 409 });
    }
    console.error('[production/plans]', error);
    captureException(error, auth.session.sub);
    return NextResponse.json({ error: 'No se pudo generar la sugerencia' }, { status: 500 });
  }
}
