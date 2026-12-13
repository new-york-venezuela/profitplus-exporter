import sql from 'mssql';
import type { Customer, IsoDate, SaleDay } from './types';

// Reads only DWH_AlimentosNY. Customers are attributed by CustomerCode to their CURRENT Dim_Customer row.

const toKey = (d: IsoDate): number => Number(d.replace(/-/g, ''));
const fromKey = (k: number): IsoDate => { const s = String(k); return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`; };

export async function fetchDataRange(pool: sql.ConnectionPool): Promise<{ from: IsoDate; to: IsoDate } | null> {
  const r = await pool.request().query('SELECT MIN(fs.DateKey) AS FromKey, MAX(fs.DateKey) AS ToKey FROM fact.Fact_Sales fs WHERE fs.IsVoided = 0');
  const row = r.recordset[0];
  return row?.FromKey ? { from: fromKey(Number(row.FromKey)), to: fromKey(Number(row.ToKey)) } : null;
}

async function fetchUnits(pool: sql.ConnectionPool, table: string, column: string, from: IsoDate, to: IsoDate): Promise<SaleDay[]> {
  const result = await pool.request().input('from', toKey(from)).input('to', toKey(to)).query(`
    SELECT RTRIM(c.CustomerCode) AS Customer, RTRIM(p.ProductCode) AS Sku, f.DateKey, SUM(f.${column}) AS Units
    FROM ${table} f
    JOIN dim.Dim_Customer c ON c.CustomerKey = f.CustomerKey
    JOIN dim.Dim_Product p ON p.ProductKey = f.ProductKey
    WHERE f.IsVoided = 0 AND f.DateKey BETWEEN @from AND @to
    GROUP BY RTRIM(c.CustomerCode), RTRIM(p.ProductCode), f.DateKey
  `);
  return result.recordset.map(r => ({
    customerCode: String(r.Customer).trim(), sku: String(r.Sku).trim(), date: fromKey(Number(r.DateKey)), units: Number(r.Units),
  }));
}

export const fetchSales = (pool: sql.ConnectionPool, from: IsoDate, to: IsoDate) =>
  fetchUnits(pool, 'fact.Fact_Sales', 'QuantitySold', from, to);
export const fetchReturns = (pool: sql.ConnectionPool, from: IsoDate, to: IsoDate) =>
  fetchUnits(pool, 'fact.Fact_Returns', 'QuantityReturned', from, to);

export async function fetchCustomers(pool: sql.ConnectionPool, consignmentRoots: string[]): Promise<Customer[]> {
  const result = await pool.request().query(`
    SELECT RTRIM(cur.CustomerCode) AS Code, cur.CustomerName AS Name,
           ISNULL(r.SalesRepName, RTRIM(r.SalesRepCode)) AS SellerName,
           NULLIF(RTRIM(cur.ErpSegmentCode), '') AS SegCode, z.RouteNumber, cur.IsInactive,
           le.LegalEntityName AS EntityName, RTRIM(le.RootCustomerCode) AS RootCode
    FROM dim.Dim_Customer cur
    LEFT JOIN dim.Dim_LegalEntity le ON le.LegalEntityKey = cur.LegalEntityKey
    LEFT JOIN dim.Dim_Zone z ON z.ZoneCode = cur.ZoneCode AND z.IsRoute = 1
    LEFT JOIN dim.Dim_SalesRep r ON r.SalesRepCode = cur.DefaultSalesRepCode
    WHERE cur.IsCurrent = 1
  `);
  const roots = new Set(consignmentRoots.map(c => c.trim()));
  return result.recordset.map(r => {
    const code = String(r.Code).trim();
    const root = r.RootCode ? String(r.RootCode).trim() : null;
    return {
      code,
      name: String(r.Name ?? code).trim(),
      sellerName: r.SellerName ? String(r.SellerName).trim() : 'Sin vendedor',
      segmentCode: r.SegCode ? String(r.SegCode).trim() : null,
      route: r.RouteNumber === null || r.RouteNumber === undefined ? null : Number(r.RouteNumber),
      inactive: r.IsInactive === true || Number(r.IsInactive) === 1,
      consignmentRoot: root !== null && roots.has(root) ? { code: root, name: String(r.EntityName ?? root).trim() } : null,
    };
  });
}

/** SKUs sold in the 90 days before the last loaded sale. */
export async function fetchSkus(pool: sql.ConnectionPool, since: IsoDate): Promise<{ code: string; name: string }[]> {
  const result = await pool.request().input('since', toKey(since)).query(`
    SELECT RTRIM(p.ProductCode) AS Code, MAX(ISNULL(p.ProductName, RTRIM(p.ProductCode))) AS Name
    FROM fact.Fact_Sales fs
    JOIN dim.Dim_Product p ON p.ProductKey = fs.ProductKey
    WHERE fs.IsVoided = 0 AND fs.DateKey >= @since
    GROUP BY RTRIM(p.ProductCode)
    ORDER BY Name
  `);
  return result.recordset.map(r => ({ code: String(r.Code).trim(), name: String(r.Name).trim() }));
}
