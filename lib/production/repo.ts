import { and, desc, eq, inArray, max } from 'drizzle-orm';
import {
  productionPlanCustomers as custT, productionPlanFlags as flagT, productionPlanLines as lineT,
  productionPlans as planT, productionSkus as skuT,
} from '@/lib/db/schema';
import type { AppDb } from '@/lib/geo/routes-repo';
import type { IsoDate, NewPlan, Plan } from './types';

export class PlanNotFoundError extends Error { constructor() { super('Plan no encontrado'); } }
export class PlanLockedError extends Error { constructor(message = 'La orden está aprobada; reábrela para editarla') { super(message); } }
export class DuplicatePlanError extends Error {
  constructor(readonly planId: number) { super('Ya existe un plan para esa fecha de horneado'); }
}

export interface PlanSummary { id: number; bakeDate: IsoDate; status: 'draft' | 'approved'; orderNumber: number | null; totalUnits: number }

export function readSkus(db: AppDb): { code: string; name: string }[] {
  return db.select().from(skuT).orderBy(skuT.name).all();
}

export function saveSkus(db: AppDb, skus: { code: string; name: string }[]): void {
  db.transaction(tx => {
    tx.delete(skuT).run();
    if (skus.length) tx.insert(skuT).values(skus.map(s => ({ code: s.code, name: s.name }))).run();
  });
}

/** SQLite caps the number of bound parameters, so big inserts go in slices. */
function chunks<T>(rows: T[], size = 200): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < rows.length; i += size) out.push(rows.slice(i, i + size));
  return out;
}

export function createPlan(db: AppDb, plan: NewPlan, createdBy: string): number {
  return db.transaction(tx => {
    const existing = tx.select({ id: planT.id }).from(planT).where(eq(planT.bakeDate, plan.bakeDate)).get();
    if (existing) throw new DuplicatePlanError(existing.id);
    const { id } = tx.insert(planT).values({
      bakeDate: plan.bakeDate, deliveryDates: JSON.stringify(plan.deliveryDates), skus: JSON.stringify(plan.skus),
      errors: JSON.stringify(plan.errors), chains: JSON.stringify(plan.chains), dataThrough: plan.dataThrough,
      createdBy, createdAt: Date.now(),
    }).returning({ id: planT.id }).get();
    for (const part of chunks(plan.lines)) {
      tx.insert(lineT).values(part.map(l => ({ ...l, planId: id, final: l.suggested }))).run();
    }
    for (const part of chunks(plan.customers)) {
      tx.insert(custT).values(part.map(c => ({
        planId: id, code: c.code, name: c.name, sellerName: c.sellerName, context: JSON.stringify(c.context),
      }))).run();
    }
    return id;
  });
}

export function readPlan(db: AppDb, id: number): Plan | null {
  const p = db.select().from(planT).where(eq(planT.id, id)).get();
  if (!p) return null;
  return {
    id: p.id, bakeDate: p.bakeDate, dataThrough: p.dataThrough, status: p.status, orderNumber: p.orderNumber,
    approvedBy: p.approvedBy, approvedAt: p.approvedAt,
    deliveryDates: JSON.parse(p.deliveryDates), skus: JSON.parse(p.skus), errors: JSON.parse(p.errors), chains: JSON.parse(p.chains),
    customers: db.select().from(custT).where(eq(custT.planId, id)).orderBy(custT.id).all()
      .map(c => ({ code: c.code, name: c.name, sellerName: c.sellerName, context: JSON.parse(c.context), reviewed: c.reviewed })),
    lines: db.select().from(lineT).where(eq(lineT.planId, id)).orderBy(lineT.id).all()
      .map(l => ({ id: l.id, lineType: l.lineType, customerCode: l.customerCode, sku: l.sku, deliveryDate: l.deliveryDate, suggested: l.suggested, final: l.final, average: l.average, median: l.median })),
    flags: db.select({ customerCode: flagT.customerCode, sku: flagT.sku }).from(flagT).where(eq(flagT.planId, id)).orderBy(flagT.id).all(),
  };
}

export function listPlans(db: AppDb): PlanSummary[] {
  const plans = db.select().from(planT).orderBy(desc(planT.bakeDate)).all();
  return plans.map(p => ({
    id: p.id, bakeDate: p.bakeDate, status: p.status, orderNumber: p.orderNumber,
    totalUnits: db.select({ final: lineT.final }).from(lineT).where(eq(lineT.planId, p.id)).all().reduce((t, l) => t + l.final, 0),
  }));
}

function findPlan(db: Pick<AppDb, 'select'>, id: number) {
  const p = db.select().from(planT).where(eq(planT.id, id)).get();
  if (!p) throw new PlanNotFoundError();
  return p;
}

function draftPlan(db: Pick<AppDb, 'select'>, id: number) {
  const p = findPlan(db, id);
  if (p.status === 'approved') throw new PlanLockedError();
  return p;
}

export function setFinal(db: AppDb, planId: number, changes: { lineId: number; final: number }[]): void {
  db.transaction(tx => {
    draftPlan(tx, planId);
    for (const c of changes) {
      const own = and(eq(lineT.id, c.lineId), eq(lineT.planId, planId));
      if (!tx.select({ id: lineT.id }).from(lineT).where(own).get()) throw new PlanNotFoundError();
      tx.update(lineT).set({ final: c.final }).where(own).run();
    }
  });
}

export function setReviewed(db: AppDb, planId: number, customerCodes: string[], reviewed: boolean): void {
  db.transaction(tx => {
    draftPlan(tx, planId);
    for (const part of chunks(customerCodes)) {
      tx.update(custT).set({ reviewed }).where(and(eq(custT.planId, planId), inArray(custT.code, part))).run();
    }
  });
}

export function setFlag(db: AppDb, planId: number, customerCode: string, sku: string, on: boolean): void {
  db.transaction(tx => {
    draftPlan(tx, planId);
    if (on) tx.insert(flagT).values({ planId, customerCode, sku }).onConflictDoNothing().run();
    else tx.delete(flagT).where(and(eq(flagT.planId, planId), eq(flagT.customerCode, customerCode), eq(flagT.sku, sku))).run();
  });
}

export function approvePlan(db: AppDb, planId: number, userName: string, now: number): number {
  return db.transaction(tx => {
    const p = draftPlan(tx, planId);
    const last = tx.select({ n: max(planT.orderNumber) }).from(planT).get()?.n ?? 0;
    const orderNumber = p.orderNumber ?? last + 1;
    tx.update(planT).set({ status: 'approved', orderNumber, approvedBy: userName, approvedAt: now }).where(eq(planT.id, planId)).run();
    return orderNumber;
  });
}

/** Only a draft that never got an order number: an order that existed once stays on record. */
export function deletePlan(db: AppDb, planId: number): void {
  db.transaction(tx => {
    if (findPlan(tx, planId).orderNumber !== null) {
      throw new PlanLockedError('Solo se puede eliminar un borrador que nunca fue aprobado');
    }
    tx.delete(planT).where(eq(planT.id, planId)).run(); // lines, customers and flags cascade
  });
}

export function reopenPlan(db: AppDb, planId: number): void {
  findPlan(db, planId);
  db.update(planT).set({ status: 'draft', approvedBy: null, approvedAt: null }).where(eq(planT.id, planId)).run();
}
