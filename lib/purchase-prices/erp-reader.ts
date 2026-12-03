import type sql from 'mssql';
import type { RateRow } from './rates';
import type { PurchaseLine, Source } from './types';

const str = (v: unknown) => String(v ?? '').trim();

export function toPurchaseLine(row: Record<string, unknown>, source: Source): PurchaseLine {
  const d = row.fec_emis as Date;
  return {
    source,
    docNum: str(row.doc_num),
    renglon: Number(row.reng_num),
    coArt: str(row.co_art),
    artDes: str(row.art_des),
    coUni: str(row.co_uni),
    coMone: str(row.co_mone),
    fecEmis: d.toISOString().slice(0, 10),
    costUnitBsd: Number(row.cost_unit),
    costUnitOm: row.cost_unit_om == null ? null : Number(row.cost_unit_om),
    quantity: Number(row.total_art),
    supplier: row.supplier == null ? null : str(row.supplier),
  };
}

/** All non-voided purchase lines of an ERP, supplier name included. Read-only. */
export async function fetchPurchaseLines(pool: sql.ConnectionPool, source: Source): Promise<PurchaseLine[]> {
  const result = await pool.request().query(`
    SELECT RTRIM(r.doc_num) AS doc_num, r.reng_num, RTRIM(r.co_art) AS co_art, RTRIM(a.art_des) AS art_des,
           RTRIM(r.co_uni) AS co_uni, RTRIM(f.co_mone) AS co_mone, f.fec_emis,
           r.cost_unit, r.cost_unit_om, r.total_art, RTRIM(p.prov_des) AS supplier
    FROM saFacturaCompraReng r
    INNER JOIN saFacturaCompra f ON f.doc_num = r.doc_num
    LEFT JOIN saArticulo a ON a.co_art = r.co_art
    LEFT JOIN saProveedor p ON p.co_prov = f.co_prov
    WHERE ISNULL(f.anulado, 0) = 0
  `);
  return result.recordset.map(r => toPurchaseLine(r, source));
}

/** USD saTasa rows (`USD` in the current ERP, `US$` in the legacy one), ascending by date. */
export async function fetchUsdRates(pool: sql.ConnectionPool): Promise<RateRow[]> {
  const result = await pool.request().query(`
    SELECT fecha, tasa_v FROM saTasa WHERE co_mone IN ('USD', 'US$') ORDER BY fecha
  `);
  return result.recordset.map(r => ({ date: (r.fecha as Date).toISOString().slice(0, 10), rate: Number(r.tasa_v) }));
}

/** Distinct articles that appear on at least one purchase line. */
export async function fetchKnownArticles(
  pool: sql.ConnectionPool,
): Promise<{ coArt: string; artDes: string; coUni: string }[]> {
  const result = await pool.request().query(`
    SELECT DISTINCT RTRIM(r.co_art) AS co_art, RTRIM(a.art_des) AS art_des, RTRIM(r.co_uni) AS co_uni
    FROM saFacturaCompraReng r
    LEFT JOIN saArticulo a ON a.co_art = r.co_art
  `);
  return result.recordset.map(r => ({ coArt: str(r.co_art), artDes: str(r.art_des), coUni: str(r.co_uni) }));
}
