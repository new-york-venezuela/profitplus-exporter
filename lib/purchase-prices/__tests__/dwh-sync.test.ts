import { describe, expect, test } from 'bun:test';
import { planMappingSync, syncMappingToDwh, type SyncPlan } from '../dwh-sync';
import type { MappingRow } from '../types';

const row = (o: Partial<MappingRow>): MappingRow => ({
  nombre: 'X', categoria: 'Insumo', unidad: 'KG', coArtActual: [], coArtLegacy: [], nota: '',
  precioFijoUsd: null, gramosPorPieza: null, unidadesPorPaquete: null, ...o,
});

describe('planMappingSync', () => {
  test('keeps CSV order, trims codes and ignores legacy codes', () => {
    const plan = planMappingSync([
      row({ nombre: 'Harina', coArtActual: [' 0000084 ', '0000170'], coArtLegacy: ['0152'], nota: 'REVISAR' }),
      row({ nombre: 'Agua', precioFijoUsd: 0.5 }),
      row({ nombre: 'Bolsa', categoria: 'Empaque', unidad: 'UNID', gramosPorPieza: 3, unidadesPorPaquete: 100 }),
    ]);
    expect(plan.items.map(i => [i.nombre, i.sortOrder, i.codes])).toEqual([
      ['Harina', 0, ['0000084', '0000170']], ['Agua', 1, []], ['Bolsa', 2, []],
    ]);
    expect(plan.items[1].precioFijoUsd).toBe(0.5);
    expect(plan.items[2]).toMatchObject({ categoria: 'Empaque', unidad: 'UNID', gramosPorPieza: 3, unidadesPorPaquete: 100 });
    expect(plan.items[0].nota).toBe('REVISAR');
  });
});

// Records what the sync sends, in order, without a database.
function fakePool(failOn?: string, failLoad = false) {
  const log: { sql: string; inputs: Record<string, unknown> }[] = [];
  const confs: unknown[] = [];
  let events: string[] = [];
  let nextKey = 100;
  const request = (conf?: unknown) => {
    confs.push(conf);
    const inputs: Record<string, unknown> = {};
    const req = {
      input(name: string, _t: unknown, value?: unknown) { inputs[name] = value ?? _t; return req; },
      async query(text: string) {
        log.push({ sql: text, inputs: { ...inputs } });
        if (failOn && text.includes(failOn)) throw new Error('boom');
        return { recordset: [{ ItemKey: nextKey++ }] };
      },
      async execute(name: string) { log.push({ sql: `EXEC ${name}`, inputs: {} }); if (failLoad) throw new Error('Timeout: Request failed to complete in 15000ms'); return { recordset: [] }; },
    };
    return req;
  };
  const tx = {
    async begin() { events.push('begin'); }, async commit() { events.push('commit'); }, async rollback() { events.push('rollback'); },
    request,
  };
  return { pool: { transaction: () => tx, request } as never, log, confs, events: () => events };
}

const plan: SyncPlan = {
  items: [
    { nombre: 'Harina', categoria: 'Insumo', unidad: 'KG', nota: '', precioFijoUsd: null, gramosPorPieza: null, unidadesPorPaquete: null, sortOrder: 0, codes: ['0000084', '0000170'] },
    { nombre: 'Agua', categoria: 'Insumo', unidad: 'KG', nota: '', precioFijoUsd: 0.5, gramosPorPieza: null, unidadesPorPaquete: null, sortOrder: 1, codes: [] },
  ],
};

describe('syncMappingToDwh', () => {
  test('upserts each item, replaces its codes, deletes removed items, commits, then reloads the fact', async () => {
    const f = fakePool();
    const result = await syncMappingToDwh(f.pool, plan);
    expect(result).toEqual({ items: 2, codes: 2 });
    expect(f.events()).toEqual(['begin', 'commit']);
    const sqls = f.log.map(l => l.sql);
    expect(sqls.filter(s => /MERGE dim\.Dim_PurchaseItem /.test(s)).length).toBe(2);
    expect(sqls.filter(s => /INSERT INTO dim\.Dim_PurchaseItemArticle/.test(s)).length).toBe(2);
    const del = f.log.find(l => /DELETE FROM dim\.Dim_PurchaseItem\b(?!Article)/.test(l.sql))!;
    expect(Object.values(del.inputs)).toEqual(['Harina', 'Agua']);
    expect(sqls[sqls.length - 1]).toBe('EXEC dwh.Load_Fact_PurchasePrice');
  });

  test('replaces codes with the key returned by the upsert', async () => {
    const f = fakePool();
    await syncMappingToDwh(f.pool, plan);
    const ins = f.log.filter(l => /INSERT INTO dim\.Dim_PurchaseItemArticle/.test(l.sql));
    expect(ins.map(l => [l.inputs.key, l.inputs.code])).toEqual([[100, '0000084'], [100, '0000170']]);
  });

  test('rolls back and rethrows when a statement fails; the fact is not reloaded', async () => {
    const f = fakePool('Dim_PurchaseItemArticle');
    await expect(syncMappingToDwh(f.pool, plan)).rejects.toThrow('boom');
    expect(f.events()).toEqual(['begin', 'rollback']);
    expect(f.log.some(l => l.sql.startsWith('EXEC'))).toBe(false);
  });

  test('the reload gets a long request timeout, since it scans every purchase line', async () => {
    const f = fakePool();
    await syncMappingToDwh(f.pool, plan);
    expect(f.confs[f.confs.length - 1]).toEqual({ requestTimeout: 600_000 });
  });

  test('a failed reload says the mapping WAS synced and the fact was not refreshed', async () => {
    const f = fakePool(undefined, true);
    await expect(syncMappingToDwh(f.pool, plan)).rejects.toThrow(/Mapeo sincronizado[\s\S]*Fact_PurchasePrice no se recargó[\s\S]*Timeout/);
    expect(f.events()).toEqual(['begin', 'commit']);
  });

  test('an empty plan deletes every item', async () => {
    const f = fakePool();
    await syncMappingToDwh(f.pool, { items: [] });
    expect(f.log.some(l => /DELETE FROM dim\.Dim_PurchaseItem\b(?!Article)/.test(l.sql))).toBe(true);
  });
});
