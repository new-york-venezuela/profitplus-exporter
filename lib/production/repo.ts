import { and, desc, eq, max } from 'drizzle-orm';
import {
  productionOrderNumbers as numberT, productionPlanFlags as flagT, productionPlanItems as itemT, productionPlans as planT, productionSkus as skuT,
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

export function createPlan(db: AppDb, plan: NewPlan, createdBy: string): number {
  return db.transaction(tx => {
    const existing = tx.select({ id: planT.id }).from(planT).where(eq(planT.bakeDate, plan.bakeDate)).get();
    if (existing) throw new DuplicatePlanError(existing.id);
    const { id } = tx.insert(planT).values({
      bakeDate: plan.bakeDate, deliveryDates: JSON.stringify(plan.deliveryDates), skus: JSON.stringify(plan.skus),
      periodDates: JSON.stringify(plan.periodDates), opportunities: JSON.stringify(plan.opportunities),
      dataThrough: plan.dataThrough, createdBy, createdAt: Date.now(),
    }).returning({ id: planT.id }).get();
    // One row per product: a product list is short, and each row carries its buyers as JSON.
    for (const i of plan.items) {
      tx.insert(itemT).values({
        planId: id, sku: i.sku, periods: JSON.stringify(i.periods), buyers: JSON.stringify(i.buyers),
        suggested: i.suggested, final: i.suggested, error: i.error,
      }).run();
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
    deliveryDates: JSON.parse(p.deliveryDates), skus: JSON.parse(p.skus),
    periodDates: JSON.parse(p.periodDates), opportunities: JSON.parse(p.opportunities),
    items: db.select().from(itemT).where(eq(itemT.planId, id)).orderBy(itemT.id).all().map(i => ({
      sku: i.sku, periods: JSON.parse(i.periods), buyers: JSON.parse(i.buyers), suggested: i.suggested, final: i.final, error: i.error,
    })),
    flags: db.select({ customerCode: flagT.customerCode, sku: flagT.sku }).from(flagT).where(eq(flagT.planId, id)).orderBy(flagT.id).all(),
  };
}

export function listPlans(db: AppDb): PlanSummary[] {
  const plans = db.select().from(planT).orderBy(desc(planT.bakeDate)).all();
  return plans.map(p => ({
    id: p.id, bakeDate: p.bakeDate, status: p.status, orderNumber: p.orderNumber,
    totalUnits: db.select({ final: itemT.final }).from(itemT).where(eq(itemT.planId, p.id)).all().reduce((t, i) => t + i.final, 0),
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

export function setFinal(db: AppDb, planId: number, sku: string, final: number): void {
  db.transaction(tx => {
    draftPlan(tx, planId);
    const own = and(eq(itemT.planId, planId), eq(itemT.sku, sku));
    if (!tx.select({ id: itemT.id }).from(itemT).where(own).get()) throw new PlanNotFoundError();
    tx.update(itemT).set({ final }).where(own).run();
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
    let orderNumber = p.orderNumber;
    if (orderNumber === null) {
      orderNumber = (tx.select({ n: max(numberT.number) }).from(numberT).get()?.n ?? 0) + 1;
      tx.insert(numberT).values({ number: orderNumber }).run();
    }
    tx.update(planT).set({ status: 'approved', orderNumber, approvedBy: userName, approvedAt: now }).where(eq(planT.id, planId)).run();
    return orderNumber;
  });
}

/** An order that existed stays on record unless an admin removes it. */
export function deletePlan(db: AppDb, planId: number, by: { admin: boolean } = { admin: false }): void {
  db.transaction(tx => {
    if (findPlan(tx, planId).orderNumber !== null && !by.admin) {
      throw new PlanLockedError('Solo un administrador puede eliminar una orden');
    }
    tx.delete(planT).where(eq(planT.id, planId)).run(); // items and flags cascade
  });
}

export function reopenPlan(db: AppDb, planId: number): void {
  findPlan(db, planId);
  db.update(planT).set({ status: 'draft', approvedBy: null, approvedAt: null }).where(eq(planT.id, planId)).run();
}
