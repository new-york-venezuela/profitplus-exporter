import { describe, test, expect, beforeAll, beforeEach } from 'bun:test';
import { Database } from 'bun:sqlite';
import { drizzle } from 'drizzle-orm/bun-sqlite';
import { migrate } from 'drizzle-orm/bun-sqlite/migrator';
import * as schema from '@/lib/db/schema';
import {
  approvePlan, createPlan, deletePlan, DuplicatePlanError, listPlans, PlanLockedError, PlanNotFoundError, readPlan, readSkus,
  reopenPlan, saveSkus, setFinal, setFlag, setReviewed,
} from '@/lib/production/repo';
import type { NewPlan } from '@/lib/production/types';

const sqlite = new Database(':memory:');
sqlite.exec('PRAGMA foreign_keys = ON;');
const db = drizzle(sqlite, { schema });

beforeAll(() => { migrate(db, { migrationsFolder: './migrations/sqlite' }); });
beforeEach(() => { sqlite.exec('DELETE FROM production_plans'); sqlite.exec('DELETE FROM production_skus'); });

const plan = (bakeDate = '2026-12-14'): NewPlan => ({
  bakeDate, deliveryDates: ['2026-12-15'], dataThrough: '2026-12-12', skus: [{ code: 'A', name: 'Pan' }],
  errors: { A: null }, chains: [{ code: 'R', name: 'Cadena' }],
  customers: [{ code: 'C1', name: 'Tienda', sellerName: 'V1', context: [{ sku: 'A', weekly: 3, similar: 9, opportunity: true, returnRate: null }] }],
  lines: [
    { lineType: 'regular', customerCode: 'C1', sku: 'A', deliveryDate: '2026-12-15', suggested: 4 },
    { lineType: 'otros', customerCode: '', sku: 'A', deliveryDate: '2026-12-15', suggested: 2 },
  ],
});

describe('production repo', () => {
  test('create then read round-trips and final equals suggested', () => {
    const id = createPlan(db, plan(), 'Ana');
    const out = readPlan(db, id)!;
    expect(out).toMatchObject({ bakeDate: '2026-12-14', status: 'draft', orderNumber: null, chains: [{ code: 'R', name: 'Cadena' }], errors: { A: null }, flags: [] });
    expect(out.lines.map(l => [l.suggested, l.final])).toEqual([[4, 4], [2, 2]]);
    expect(out.customers[0]).toMatchObject({ code: 'C1', reviewed: false });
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
    const lineId = readPlan(db, id)!.lines[0].id;
    approvePlan(db, id, 'Ana', 1);
    expect(() => setFinal(db, id, [{ lineId, final: 99 }])).toThrow(PlanLockedError);
    expect(() => setReviewed(db, id, ['C1'], true)).toThrow(PlanLockedError);
    expect(() => setFlag(db, id, 'C1', 'A', true)).toThrow(PlanLockedError);
    expect(() => approvePlan(db, id, 'Ana', 2)).toThrow(PlanLockedError);
    expect(readPlan(db, id)!.lines[0].final).toBe(4);
  });
  test('a line of another plan is rejected and nothing is written', () => {
    const a = createPlan(db, plan('2026-12-14'), 'Ana');
    const b = createPlan(db, plan('2026-12-16'), 'Ana');
    const own = readPlan(db, a)!.lines[0].id;
    const foreign = readPlan(db, b)!.lines[0].id;
    expect(() => setFinal(db, a, [{ lineId: own, final: 50 }, { lineId: foreign, final: 50 }])).toThrow(PlanNotFoundError);
    expect(readPlan(db, a)!.lines[0].final).toBe(4);
  });
  test('setFinal, reviewed and flags', () => {
    const id = createPlan(db, plan(), 'Ana');
    setFinal(db, id, [{ lineId: readPlan(db, id)!.lines[0].id, final: 0 }]);
    setReviewed(db, id, ['C1'], true);
    setFlag(db, id, 'C1', 'A', true);
    setFlag(db, id, 'C1', 'A', true);
    let out = readPlan(db, id)!;
    expect(out.lines[0].final).toBe(0);
    expect(out.customers[0].reviewed).toBe(true);
    expect(out.flags).toEqual([{ customerCode: 'C1', sku: 'A' }]);
    setFlag(db, id, 'C1', 'A', false);
    out = readPlan(db, id)!;
    expect(out.flags).toEqual([]);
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
  test('average and median are kept with the line', () => {
    const base = plan();
    const id = createPlan(db, { ...base, lines: [{ ...base.lines[0], average: 1.5, median: 0 }] }, 'Ana');
    expect(readPlan(db, id)!.lines[0]).toMatchObject({ average: 1.5, median: 0 });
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
