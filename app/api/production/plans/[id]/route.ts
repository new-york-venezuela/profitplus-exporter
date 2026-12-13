import { NextRequest, NextResponse } from 'next/server';
import { captureEvent, captureException } from '@/lib/analytics/posthog';
import { getDb } from '@/lib/db/sqlite';
import { requireProductionAccess } from '@/lib/production/access';
import {
  approvePlan, deletePlan, PlanLockedError, PlanNotFoundError, readPlan, reopenPlan, setFinal, setFlag, setReviewed,
} from '@/lib/production/repo';
import { parsePatch } from '@/lib/production/validators';

export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string }> };

const notFound = () => NextResponse.json({ error: 'Plan no encontrado' }, { status: 404 });

export async function GET(request: NextRequest, { params }: Context) {
  const auth = await requireProductionAccess(request);
  if (!auth.ok) return auth.response;
  const plan = readPlan(getDb(), Number((await params).id) || 0);
  return plan ? NextResponse.json(plan) : notFound();
}

export async function PATCH(request: NextRequest, { params }: Context) {
  const auth = await requireProductionAccess(request);
  if (!auth.ok) return auth.response;
  const id = Number((await params).id) || 0;
  const patch = parsePatch(await request.json().catch(() => null));
  if ('error' in patch) return NextResponse.json(patch, { status: 400 });

  try {
    const db = getDb();
    switch (patch.action) {
      case 'lines': setFinal(db, id, patch.changes); break;
      case 'reviewed': setReviewed(db, id, patch.customerCodes, patch.reviewed); break;
      case 'flag': setFlag(db, id, patch.customerCode, patch.sku, patch.on); break;
      case 'approve': approvePlan(db, id, auth.session.name, Date.now()); break;
      case 'reopen': reopenPlan(db, id); break;
    }
    captureEvent(auth.session.sub, 'production_plan_updated', { planId: id, action: patch.action });
    const plan = readPlan(db, id);
    return plan ? NextResponse.json(plan) : notFound();
  } catch (error) {
    if (error instanceof PlanNotFoundError) return notFound();
    if (error instanceof PlanLockedError) return NextResponse.json({ error: error.message }, { status: 409 });
    console.error('[production/plans/:id]', error);
    captureException(error, auth.session.sub);
    return NextResponse.json({ error: 'Error interno' }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest, { params }: Context) {
  const auth = await requireProductionAccess(request);
  if (!auth.ok) return auth.response;
  const id = Number((await params).id) || 0;
  try {
    deletePlan(getDb(), id);
    captureEvent(auth.session.sub, 'production_plan_deleted', { planId: id });
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof PlanNotFoundError) return notFound();
    if (error instanceof PlanLockedError) return NextResponse.json({ error: error.message }, { status: 409 });
    console.error('[production/plans/:id]', error);
    captureException(error, auth.session.sub);
    return NextResponse.json({ error: 'Error interno' }, { status: 500 });
  }
}
