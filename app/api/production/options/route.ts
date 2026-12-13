import { NextRequest, NextResponse } from 'next/server';
import { captureException } from '@/lib/analytics/posthog';
import { getDwhPool } from '@/lib/db/dwh-mssql';
import { getDb } from '@/lib/db/sqlite';
import { localIsoDate } from '@/lib/local-date';
import { requireProductionAccess } from '@/lib/production/access';
import { defaultDeliveryDates, nextBakeDate } from '@/lib/production/calendar';
import { fetchDataRange, fetchSkus } from '@/lib/production/queries';
import { listPlans, readSkus } from '@/lib/production/repo';
import { addDays } from '@/lib/seguimiento/iso-date';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const auth = await requireProductionAccess(request);
  if (!auth.ok) return auth.response;
  try {
    const pool = await getDwhPool();
    const range = await fetchDataRange(pool);
    const skus = range ? await fetchSkus(pool, addDays(range.to, -90)) : [];
    const db = getDb();
    const bakeDate = nextBakeDate(localIsoDate());
    return NextResponse.json({
      skus, savedSkus: readSkus(db).map(s => s.code), bakeDate, deliveryDates: defaultDeliveryDates(bakeDate), plans: listPlans(db),
    });
  } catch (error) {
    console.error('[production/options]', error);
    captureException(error, auth.session.sub);
    return NextResponse.json({ error: 'Error al leer los datos de ventas' }, { status: 500 });
  }
}
