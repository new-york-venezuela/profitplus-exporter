import type sql from 'mssql';
import { bindItemFilter, itemFilterSql, type ItemFilter } from './item-filter';
import type { MatrizCell, MatrizData, MatrizSku, MatrizStore } from './matriz';
import { buildPeerContext, expectedUnits, MIN_EXPECTED_UNITS, type PeerStore, type StoreSkuUnits } from './matriz-expected';
import type { TiendaFilter } from './tienda-filter';

// Productos Matriz data. Everything is read from the DWH through the caller's pool, attributed to the customer's
// CURRENT Dim_Customer row (by CustomerCode). Peers, store totals and the median ignore the store-side filters
// (grupo, ruta, vendedor, tienda), so filtering never changes what "expected" means.

/** Placeholder: tune against production-sized data (the local DWH copy is stale). */
export const MAX_MATRIX_CELLS = 60_000;
const NO_LINEA = 'Sin línea';
const NO_SUBLINEA = 'Sin sublínea';
/** Pseudo SKU carrying a store's units on products outside the product filters, so its total stays complete. */
const REST_SKU = '\u0000rest';

export interface MatrizQueryOptions {
  dateWhere: string;
  filter: ItemFilter;
  tienda: TiendaFilter | null;
  categoria: string | null;
  vendedor: number | null;
  /** Customer codes of consignment roots: shown as rows, never peers, never get an expected value. */
  consignmentRoots: string[];
}

export type MatrizResult = MatrizData | { tooLarge: { stores: number; skus: number; limit: number } };

interface StoreRow extends MatrizStore { route: number | null; inactive: boolean }

function numOrNull(v: unknown): number | null {
  return v === null || v === undefined ? null : Number(v);
}

async function fetchStoreAttributes(pool: sql.ConnectionPool): Promise<StoreRow[]> {
  const result = await pool.request().query(`
    SELECT RTRIM(cur.CustomerCode) AS Code, cur.CustomerName AS Name,
           le.LegalEntityKey, le.LegalEntityName,
           NULLIF(RTRIM(cur.ErpSegmentCode), '') AS SegCode, sg.SegmentName,
           z.RouteNumber, cur.IsInactive,
           r.SalesRepKey, ISNULL(r.SalesRepName, RTRIM(r.SalesRepCode)) AS SalesRepName
    FROM dim.Dim_Customer cur
    LEFT JOIN dim.Dim_LegalEntity le ON le.LegalEntityKey = cur.LegalEntityKey
    LEFT JOIN dim.Dim_Segment sg ON sg.ErpSegmentCode = cur.ErpSegmentCode
    LEFT JOIN dim.Dim_Zone z ON z.ZoneCode = cur.ZoneCode AND z.IsRoute = 1
    LEFT JOIN dim.Dim_SalesRep r ON r.SalesRepCode = cur.DefaultSalesRepCode
    WHERE cur.IsCurrent = 1
  `);
  return result.recordset.map(r => {
    const code = String(r.Code).trim();
    const entityKey = numOrNull(r.LegalEntityKey);
    return {
      code,
      name: String(r.Name ?? code).trim(),
      clienteId: entityKey !== null ? String(entityKey) : `C:${code}`,
      clienteName: String(r.LegalEntityName ?? r.Name ?? code).trim(),
      segmentCode: r.SegCode ? String(r.SegCode).trim() : null,
      segmentName: r.SegmentName ? String(r.SegmentName).trim() : null,
      seller: numOrNull(r.SalesRepKey) !== null ? { key: Number(r.SalesRepKey), name: String(r.SalesRepName ?? r.SalesRepKey).trim() } : null,
      route: numOrNull(r.RouteNumber),
      inactive: r.IsInactive === true || Number(r.IsInactive) === 1,
    };
  });
}

function matchesStoreFilters(s: StoreRow, o: MatrizQueryOptions): boolean {
  if (o.filter.grupo !== null && s.segmentCode !== o.filter.grupo) return false;
  if (o.filter.ruta !== null && s.route !== o.filter.ruta) return false;
  if (o.vendedor !== null && s.seller?.key !== o.vendedor) return false;
  if (o.tienda !== null) {
    if (o.tienda.kind === 'tienda' && s.code !== o.tienda.code) return false;
    if (o.tienda.kind === 'entidad' && s.clienteId !== String(o.tienda.key)) return false;
  }
  return true;
}

export async function fetchMatriz(pool: sql.ConnectionPool, o: MatrizQueryOptions): Promise<MatrizResult> {
  // Product-side filters only (lineas, sublineas, q, categoria): the store-side ones are applied in TypeScript below.
  const productFilter: ItemFilter = { ...o.filter, grupo: null, ruta: null };
  const productWhere = `${itemFilterSql(productFilter)} ${o.categoria !== null ? 'AND p.CategoryName = @categoria' : ''}`;

  const skuReq = pool.request();
  bindItemFilter(skuReq, productFilter);
  if (o.categoria !== null) skuReq.input('categoria', o.categoria);
  const skuResult = await skuReq.query(`
    SELECT RTRIM(c.CustomerCode) AS Store, RTRIM(p.ProductCode) AS Sku,
           MAX(ISNULL(p.ProductName, RTRIM(p.ProductCode))) AS SkuName,
           MAX(ISNULL(p.LineName, '${NO_LINEA}')) AS Linea,
           MAX(ISNULL(p.SubLineName, '${NO_SUBLINEA}')) AS Sublinea,
           SUM(fs.QuantitySold) AS Units
    FROM fact.Fact_Sales fs
    JOIN dim.Dim_Product p ON p.ProductKey = fs.ProductKey
    JOIN dim.Dim_Customer c ON c.CustomerKey = fs.CustomerKey
    WHERE fs.IsVoided = 0 ${o.dateWhere} ${productWhere}
    GROUP BY RTRIM(c.CustomerCode), RTRIM(p.ProductCode)
  `);
  const totalsResult = await pool.request().query(`
    SELECT RTRIM(c.CustomerCode) AS Store, SUM(fs.QuantitySold) AS Units
    FROM fact.Fact_Sales fs
    JOIN dim.Dim_Customer c ON c.CustomerKey = fs.CustomerKey
    WHERE fs.IsVoided = 0 ${o.dateWhere}
    GROUP BY RTRIM(c.CustomerCode)
  `);
  const attrs = await fetchStoreAttributes(pool);

  const skuUnits: StoreSkuUnits[] = [];
  const skuMeta = new Map<string, MatrizSku>();
  const soldByStore = new Map<string, number>();
  for (const r of skuResult.recordset) {
    const store = String(r.Store).trim();
    const sku = String(r.Sku).trim();
    const units = Number(r.Units ?? 0);
    skuUnits.push({ store, sku, units });
    soldByStore.set(store, (soldByStore.get(store) ?? 0) + units);
    if (!skuMeta.has(sku)) skuMeta.set(sku, { code: sku, name: String(r.SkuName).trim(), linea: String(r.Linea), sublinea: String(r.Sublinea) });
  }
  const unitsForPeers: StoreSkuUnits[] = [...skuUnits];
  for (const r of totalsResult.recordset) {
    const store = String(r.Store).trim();
    const rest = Number(r.Units ?? 0) - (soldByStore.get(store) ?? 0);
    if (rest > 0) unitsForPeers.push({ store, sku: REST_SKU, units: rest });
  }

  const roots = new Set(o.consignmentRoots.map(c => c.trim()));
  const peerStores: PeerStore[] = attrs.map(s => ({
    code: s.code, segmentCode: s.segmentCode, route: s.route, inactive: s.inactive, consignment: roots.has(s.code),
  }));
  const ctx = buildPeerContext(peerStores, unitsForPeers);

  const unitsByPair = new Map<string, number>();
  const storesWithSales = new Set<string>();
  for (const u of skuUnits) { unitsByPair.set(`${u.store}|${u.sku}`, u.units); if (u.units > 0) storesWithSales.add(u.store); }

  const rows = attrs.filter(s => storesWithSales.has(s.code) && matchesStoreFilters(s, o));
  const skus = [...skuMeta.values()];
  const cells: MatrizCell[] = [];
  for (const s of rows) {
    for (const k of skus) {
      const units = unitsByPair.get(`${s.code}|${k.code}`) ?? 0;
      const expected = expectedUnits(ctx, s.code, k.code);
      if (units > 0 || (expected !== null && expected >= MIN_EXPECTED_UNITS)) {
        cells.push({ store: s.code, sku: k.code, units, expected });
        if (cells.length > MAX_MATRIX_CELLS) return { tooLarge: { stores: rows.length, skus: skus.length, limit: MAX_MATRIX_CELLS } };
      }
    }
  }
  const stores: MatrizStore[] = rows.map(s => ({
    code: s.code, name: s.name, clienteId: s.clienteId, clienteName: s.clienteName,
    segmentCode: s.segmentCode, segmentName: s.segmentName, seller: s.seller,
  }));
  return { stores, skus, cells };
}

export async function fetchVendedores(pool: sql.ConnectionPool): Promise<{ value: string; label: string }[]> {
  const result = await pool.request().query(`
    SELECT r.SalesRepKey, ISNULL(r.SalesRepName, RTRIM(r.SalesRepCode)) AS Name
    FROM dim.Dim_SalesRep r
    WHERE EXISTS (SELECT 1 FROM dim.Dim_Customer cur
                  WHERE cur.IsCurrent = 1 AND cur.IsInactive = 0 AND cur.DefaultSalesRepCode = r.SalesRepCode)
    ORDER BY Name
  `);
  return result.recordset.map(r => ({ value: String(r.SalesRepKey), label: String(r.Name).trim() }));
}

export async function fetchRutas(pool: sql.ConnectionPool): Promise<{ value: string; label: string }[]> {
  const result = await pool.request().query(`
    SELECT z.RouteNumber, z.ZoneName
    FROM dim.Dim_Zone z
    WHERE z.IsRoute = 1 AND z.RouteNumber IS NOT NULL
    ORDER BY z.RouteNumber
  `);
  return result.recordset.map(r => ({ value: String(r.RouteNumber), label: String(r.ZoneName).trim() }));
}
