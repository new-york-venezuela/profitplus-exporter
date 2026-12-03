import sql from 'mssql';
import { fetchKnownArticles } from './erp-reader';
import { MappingError } from './load';
import { parseMappingCsv, validateMapping } from './mapping';
import type { MappingRow } from './types';

const LOAD_TIMEOUT_MS = 600_000;

export interface SyncItem {
  nombre: string;
  categoria: string;
  unidad: string;
  nota: string;
  precioFijoUsd: number | null;
  gramosPorPieza: number | null;
  unidadesPorPaquete: number | null;
  sortOrder: number;
  codes: string[];
}
export interface SyncPlan { items: SyncItem[] }

/** What the DWH copy of the mapping holds: current-ERP codes only (the legacy ERP never reaches the DWH). */
export function planMappingSync(mapping: MappingRow[]): SyncPlan {
  return {
    items: mapping.map((m, sortOrder) => ({
      nombre: m.nombre, categoria: m.categoria, unidad: m.unidad, nota: m.nota,
      precioFijoUsd: m.precioFijoUsd, gramosPorPieza: m.gramosPorPieza, unidadesPorPaquete: m.unidadesPorPaquete,
      sortOrder, codes: m.coArtActual.map(c => c.trim()).filter(Boolean),
    })),
  };
}

/**
 * Mirrors the plan into dim.Dim_PurchaseItem / dim.Dim_PurchaseItemArticle in one transaction (upsert by Nombre so
 * ItemKey stays stable, replace the codes, delete items no longer listed; their fact rows go with them by cascade),
 * then refreshes fact.Fact_PurchasePrice so the change shows without waiting for the nightly load.
 */
export async function syncMappingToDwh(
  pool: sql.ConnectionPool,
  plan: SyncPlan,
  opts: { reload?: boolean } = {},
): Promise<{ items: number; codes: number }> {
  const tx = pool.transaction();
  await tx.begin();
  let codes = 0;
  try {
    for (const item of plan.items) {
      const merged = await tx.request()
        .input('nombre', sql.VarChar(120), item.nombre)
        .input('categoria', sql.VarChar(10), item.categoria)
        .input('unidad', sql.VarChar(6), item.unidad)
        .input('nota', sql.VarChar(300), item.nota)
        .input('fijo', sql.Decimal(18, 5), item.precioFijoUsd)
        .input('gramos', sql.Decimal(18, 5), item.gramosPorPieza)
        .input('paquete', sql.Decimal(18, 5), item.unidadesPorPaquete)
        .input('orden', sql.Int, item.sortOrder)
        .query(`
          MERGE dim.Dim_PurchaseItem AS t
          USING (SELECT @nombre AS Nombre) AS s ON t.Nombre = s.Nombre
          WHEN MATCHED THEN UPDATE SET Categoria = @categoria, Unidad = @unidad, Nota = @nota, PrecioFijoUsd = @fijo,
              GramosPorPieza = @gramos, UnidadesPorPaquete = @paquete, SortOrder = @orden, LoadedAtUtc = SYSUTCDATETIME()
          WHEN NOT MATCHED THEN INSERT (Nombre, Categoria, Unidad, Nota, PrecioFijoUsd, GramosPorPieza, UnidadesPorPaquete, SortOrder)
              VALUES (@nombre, @categoria, @unidad, @nota, @fijo, @gramos, @paquete, @orden)
          OUTPUT inserted.ItemKey;`);
      const key = merged.recordset[0].ItemKey as number;
      await tx.request().input('key', sql.Int, key).query(`DELETE FROM dim.Dim_PurchaseItemArticle WHERE ItemKey = @key`);
      for (const code of item.codes) {
        await tx.request().input('key', sql.Int, key).input('code', sql.Char(30), code)
          .query(`INSERT INTO dim.Dim_PurchaseItemArticle (ItemKey, ProductCode) VALUES (@key, @code)`);
        codes += 1;
      }
    }
    const del = tx.request();
    const marks = plan.items.map((it, i) => {
      del.input(`n${i}`, sql.VarChar(120), it.nombre);
      return `@n${i}`;
    });
    await del.query(marks.length ? `DELETE FROM dim.Dim_PurchaseItem WHERE Nombre NOT IN (${marks.join(', ')})` : `DELETE FROM dim.Dim_PurchaseItem`);
    await tx.commit();
  } catch (e) {
    await tx.rollback();
    throw e;
  }
  if (opts.reload === false) return { items: plan.items.length, codes };
  try {
    // The proc scans every purchase line of the ERP: allow far more than mssql's 15 s default.
    // mssql accepts per-request overrides at runtime; its typings only declare request().
    const withTimeout = pool as unknown as { request(overrides: { requestTimeout: number }): sql.Request };
    await withTimeout.request({ requestTimeout: LOAD_TIMEOUT_MS }).execute('dwh.Load_Fact_PurchasePrice');
  } catch (e) {
    throw new Error(`Mapeo sincronizado, pero Fact_PurchasePrice no se recargó (${(e as Error).message}). Ejecuta dwh:incremental-load para recargarlo.`);
  }
  return { items: plan.items.length, codes };
}

/** Validates the mapping CSV against the current ERP's articles (legacy codes are not checked) and mirrors it into the DWH. */
export async function syncMappingFromCsv(input: {
  csv: string;
  erp: sql.ConnectionPool;
  dwh: sql.ConnectionPool;
  reload?: boolean;
}): Promise<{ items: number; codes: number }> {
  const mapping = parseMappingCsv(input.csv);
  const known = {
    actual: new Set((await fetchKnownArticles(input.erp)).map(a => a.coArt)),
    legacy: new Set(mapping.flatMap(m => m.coArtLegacy)),
  };
  const problems = validateMapping(mapping, known);
  if (problems.length) throw new MappingError(problems);
  return syncMappingToDwh(input.dwh, planMappingSync(mapping), { reload: input.reload });
}
