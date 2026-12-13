import { describe, test, expect, beforeAll, beforeEach } from 'bun:test';
import { Database } from 'bun:sqlite';
import { drizzle } from 'drizzle-orm/bun-sqlite';
import { migrate } from 'drizzle-orm/bun-sqlite/migrator';
import * as schema from '@/lib/db/schema';
import {
  approvePlan, createPlan, deletePlan, DuplicatePlanError, listPlans, PlanLockedError, PlanNotFoundError, readPlan, readSkus,
  reopenPlan, saveSkus, setFinal, setFlag,
} from '@/lib/production/repo';
import type { NewPlan } from '@/lib/production/types';

const sqlite = new Database(':memory:');
sqlite.exec('PRAGMA foreign_keys = ON;');
const db = drizzle(sqlite, { schema });

beforeAll(() => { migrate(db, { migrationsFolder: './migrations/sqlite' }); });
beforeEach(() => { sqlite.exec('DELETE FROM production_order_numbers'); sqlite.exec('DELETE FROM production_plans'); sqlite.exec('DELETE FROM production_skus'); });

const plan = (bakeDate = '2026-12-14'): NewPlan => ({
  bakeDate, deliveryDates: ['2026-12-15'], dataThrough: '2026-12-12', skus: [{ code: 'A', name: 'Pan' }, { code: 'B', name: 'Baguette' }],
  periodDates: ['2026-12-08'],
  items: [
    { sku: 'A', periods: [4], suggested: 4, error: null, buyers: [{ code: 'C1', name: 'Tienda', sellerName: 'V1', units: [4] }] },
    { sku: 'B', periods: [2], suggested: 2, error: 0.3, buyers: [] },
  ],
  opportunities: [{ customerCode: 'C1', name: 'Tienda', sellerName: 'V1', sku: 'A', weekly: 3, similar: 9, returnRate: null }],
});
const finals = (id: number) => readPlan(db, id)!.items.map(i => i.final);

describe('production repo', () => {
  test('create then read round-trips and final equals suggested', () => {
    const id = createPlan(db, plan(), 'Ana');
    const out = readPlan(db, id)!;
    expect(out).toMatchObject({ bakeDate: '2026-12-14', status: 'draft', orderNumber: null, periodDates: ['2026-12-08'], flags: [] });
    expect(out.items).toEqual(plan().items.map(i => ({ ...i, final: i.suggested })));
    expect(out.opportunities).toEqual(plan().opportunities);
    expect(listPlans(db)).toEqual([{ id, bakeDate: '2026-12-14', status: 'draft', orderNumber: null, totalUnits: 6 }]);
  });
  test('second plan for a bake date is a DuplicatePlanError with the first id', () => {
    const id = createPlan(db, plan(), 'Ana');
    let caught: unknown;
    try { createPlan(db, plan(), 'Ana'); } catch (e) { caught = e; }
    expect(caught).toBeInstanceOf(DuplicatePlanError);
    expect((caught as DuplicatePlanError).planId).toBe(id);
    expect(listPlans(db)).toHaveLength(1);
  });
  test('order numbers count up and survive reopen', () => {
    const a = createPlan(db, plan('2026-12-14'), 'Ana');
    const b = createPlan(db, plan('2026-12-16'), 'Ana');
    expect(approvePlan(db, a, 'Ana', 1)).toBe(1);
    expect(approvePlan(db, b, 'Ana', 1)).toBe(2);
    reopenPlan(db, a);
    expect(readPlan(db, a)!.status).toBe('draft');
    expect(approvePlan(db, a, 'Ana', 2)).toBe(1);
  });
  test('an approved plan is locked and unchanged', () => {
    const id = createPlan(db, plan(), 'Ana');
    approvePlan(db, id, 'Ana', 1);
    expect(() => setFinal(db, id, 'A', 99)).toThrow(PlanLockedError);
    expect(() => setFlag(db, id, 'C1', 'A', true)).toThrow(PlanLockedError);
    expect(() => approvePlan(db, id, 'Ana', 2)).toThrow(PlanLockedError);
    expect(finals(id)).toEqual([4, 2]);
  });
  test('setFinal writes one product of one plan; an unknown product is rejected', () => {
    const a = createPlan(db, plan('2026-12-14'), 'Ana');
    const b = createPlan(db, plan('2026-12-16'), 'Ana');
    setFinal(db, a, 'A', 0);
    expect(finals(a)).toEqual([0, 2]);
    expect(finals(b)).toEqual([4, 2]);
    expect(() => setFinal(db, a, 'ZZ', 1)).toThrow(PlanNotFoundError);
  });
  test('flags', () => {
    const id = createPlan(db, plan(), 'Ana');
    setFlag(db, id, 'C1', 'A', true);
    setFlag(db, id, 'C1', 'A', true);
    expect(readPlan(db, id)!.flags).toEqual([{ customerCode: 'C1', sku: 'A' }]);
    setFlag(db, id, 'C1', 'A', false);
    expect(readPlan(db, id)!.flags).toEqual([]);
  });
  test('a draft that was never approved can be deleted and its date reused', () => {
    const id = createPlan(db, plan(), 'Ana');
    deletePlan(db, id);
    expect(readPlan(db, id)).toBeNull();
    expect(createPlan(db, plan(), 'Ana')).toBeGreaterThan(0);
  });
  test('a plan with an order number cannot be deleted, even reopened', () => {
    const id = createPlan(db, plan(), 'Ana');
    approvePlan(db, id, 'Ana', 1);
    expect(() => deletePlan(db, id)).toThrow(PlanLockedError);
    reopenPlan(db, id);
    expect(() => deletePlan(db, id)).toThrow(PlanLockedError);
    expect(() => deletePlan(db, 999)).toThrow(PlanNotFoundError);
  });
  test('an admin can delete an order; its date is free and its number is never used again', () => {
    const id = createPlan(db, plan(), 'Ana');
    approvePlan(db, id, 'Ana', 1);
    setFlag(db, createPlan(db, plan('2026-12-16'), 'Ana'), 'C1', 'A', true);
    deletePlan(db, id, { admin: true });
    expect(readPlan(db, id)).toBeNull();
    expect(approvePlan(db, createPlan(db, plan(), 'Ana'), 'Ana', 2)).toBe(2);
  });
  test('unknown plan', () => {
    expect(readPlan(db, 999)).toBeNull();
    expect(() => reopenPlan(db, 999)).toThrow(PlanNotFoundError);
  });
  test('saveSkus replaces the list', () => {
    saveSkus(db, [{ code: 'A', name: 'Pan' }, { code: 'B', name: 'Baguette' }]);
    saveSkus(db, [{ code: 'B', name: 'Baguette' }]);
    expect(readSkus(db)).toEqual([{ code: 'B', name: 'Baguette' }]);
  });
});
