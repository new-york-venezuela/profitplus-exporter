import { getDwhPool } from '@/lib/db/dwh-mssql';
import { NextResponse } from 'next/server';

// Every Analítica tab now renders its full report immediately on tab-mount
// (Part 1 of docs/superpowers/specs/2026-09-15-analitica-ui-and-margin-design.md
// — no more hidden-until-toggled sections), so every dwh/* route's success
// response should carry a short private HTTP cache window: 15 minutes is
// long enough to dedupe the burst of near-simultaneous requests a single
// tab-mount now fires (one per stacked section) and short enough that a
// user won't see meaningfully stale data. `private` (not `public`) because
// responses are gated by requireDwhAccess and must never be cached by a
// shared/proxy cache. Error responses (500s from a route's catch block)
// intentionally do NOT go through this helper — call NextResponse.json
// directly for those, so a transient DB error is never cached. This header
// is independent of each route's `export const dynamic = 'force-dynamic'`
// — that only disables Next.js's own server-side route-segment cache (no
// ISR/static generation); it does not touch the Cache-Control header sent
// to the browser, so this header reaches the client as intended.
export function jsonWithCache<T>(body: T, init?: ResponseInit): NextResponse {
  const response = NextResponse.json(body, init);
  response.headers.set('Cache-Control', 'private, max-age=900');
  return response;
}

export async function getUsdRate(): Promise<number | null> {
  try {
    const pool = await getDwhPool();
    const result = await pool
      .request()
      .query(
        `SELECT TOP 1 f.RateSell AS ExchangeRate
         FROM fact.Fact_ExchangeRate f
         JOIN dim.Dim_Currency c ON c.CurrencyKey = f.CurrencyKey
         WHERE f.DateKey = (SELECT MAX(DateKey) FROM fact.Fact_ExchangeRate)
           AND RTRIM(c.CurrencyCode) = 'USD'
         ORDER BY f.DateKey DESC`
      );
    return result.recordset?.[0]?.ExchangeRate ?? null;
  } catch {
    return null;
  }
}

/**
 * LEFT JOIN fragment resolving the USD exchange rate for a fact table's own
 * date, keyed to a scalar CurrencyKey lookup for 'USD' rather than a second
 * join to dim.Dim_Currency (Fact_ExchangeRate itself has no CurrencyCode
 * column, only CurrencyKey). This is the ONLY rate source dualAmountExpr
 * uses — see that function's doc comment for why the fact table's own
 * DocumentExchangeRate column is never used for the conversion.
 *
 * dateColumn defaults to 'DateKey' (Fact_Sales/Fact_Returns/Fact_Collections/
 * Fact_Purchases all use this name); Fact_AR_Snapshot uses 'SnapshotDateKey'
 * instead — pass it explicitly for that table.
 *
 * joinAlias defaults to 'fx' — pass a distinct alias (and the SAME alias to
 * dualAmountExpr's own joinAlias param) whenever a query needs more than one
 * usdConversionJoin in scope at once (e.g. a correlated subquery alongside
 * an outer query, both needing their own exchange-rate lookup) so the two
 * joins' aliases never collide. Do NOT rename the alias post-hoc with
 * string .replace() on this function's output — Fact_ExchangeRate's alias
 * appears multiple times in the returned fragment (the join's own alias,
 * plus every reference to it in the ON clause), so a naive .replace() only
 * renames the first occurrence and leaves the rest pointing at an alias
 * that's no longer in scope. Always pass the alias as a parameter instead.
 */
export function usdConversionJoin(factAlias: string, dateColumn: string = 'DateKey', joinAlias: string = 'fx'): string {
  return `LEFT JOIN fact.Fact_ExchangeRate ${joinAlias} ON ${joinAlias}.DateKey = ${factAlias}.${dateColumn} AND ${joinAlias}.CurrencyKey = (SELECT CurrencyKey FROM dim.Dim_Currency WHERE RTRIM(CurrencyCode) = 'USD')`;
}

/**
 * Fact_AR_Snapshot rows are ALWAYS valued at the rate of their own invoice date (Fact_AR_Snapshot.InvoiceDate,
 * the document's fec_emis), exactly as the ERP shows each document in USD, never at the snapshot date's rate.
 * A document with no InvoiceDate or no rate that day yields NULL = "Sin datos", never 0. Replaces the earlier
 * snapshot-date exception (usdConversionJoin('a', 'SnapshotDateKey')) for every AR consumer.
 */
export function arInvoiceRateJoin(snapshotAlias: string, joinAlias: string = 'fx'): string {
  return `LEFT JOIN fact.Fact_ExchangeRate ${joinAlias} ON ${joinAlias}.DateKey = CONVERT(int, FORMAT(${snapshotAlias}.InvoiceDate, 'yyyyMMdd')) AND ${joinAlias}.CurrencyKey = (SELECT CurrencyKey FROM dim.Dim_Currency WHERE RTRIM(CurrencyCode) = 'USD')`;
}

/**
 * Same contract as usdConversionJoin (same alias, same RateSell column, so
 * dualAmountExpr works unchanged), but for rows dated before the March 2026
 * ERP cutover — i.e. fact.Fact_Sales_Legacy / fact.Fact_Returns_Legacy.
 * Dim_Currency is loaded from the ERP's own co_mone codes, and the legacy ERP
 * (Ncake_a) calls the dollar 'US$' where the current one calls it 'USD', so
 * Dim_Currency holds both rows and the legacy window's rates can sit under
 * either key (often both, on the same day). usdConversionJoin's exact 'USD'
 * match then misses them and every USD figure comes back NULL.
 *
 * OUTER APPLY ... TOP 1 picks exactly one rate per row, preferring 'USD' over
 * 'US$', so a day carrying both can never fan the join out and double-count
 * the row. NULL when neither code has a rate that day, as with
 * usdConversionJoin.
 */
export function legacyUsdConversionJoin(factAlias: string, dateColumn: string = 'DateKey', joinAlias: string = 'fx'): string {
  return `OUTER APPLY (
      SELECT TOP 1 ${joinAlias}r.RateSell
      FROM fact.Fact_ExchangeRate ${joinAlias}r
      JOIN dim.Dim_Currency ${joinAlias}c ON ${joinAlias}c.CurrencyKey = ${joinAlias}r.CurrencyKey
      WHERE ${joinAlias}r.DateKey = ${factAlias}.${dateColumn} AND RTRIM(${joinAlias}c.CurrencyCode) IN ('USD', 'US$')
      ORDER BY CASE WHEN RTRIM(${joinAlias}c.CurrencyCode) = 'USD' THEN 0 ELSE 1 END
    ) ${joinAlias}`;
}

/**
 * Paired BS/USD SUM expression for a money column on a fact table (Fact_Sales,
 * Fact_Returns, Fact_Collections, Fact_AR_Snapshot, Fact_Purchases — see
 * docs/superpowers/specs/2026-09-23-historical-usd-conversion-design.md).
 * Requires the query to also include usdConversionJoin(factAlias, ...)'s
 * join, using the SAME joinAlias passed here (both default to 'fx' — pass a
 * matching non-default alias to both functions if a query needs more than
 * one such join in scope).
 *
 * The divisor is ALWAYS that row's own DateKey's fact.Fact_ExchangeRate.RateSell
 * — never the fact table's own DocumentExchangeRate column (sourced from the
 * ERP document's own `tasa`), even though that column exists and is
 * populated. Root-caused live (2026-09-28): `tasa` is not a reliable
 * BS→USD divisor across this ERP's real data — it is genuinely the exchange
 * rate only for documents denominated directly in USD (co_mone='USD'); for a
 * BS-denominated document (co_mone='BSD', the overwhelming majority) the ERP
 * sets tasa=1 as a "no conversion" placeholder, NOT because BS was ever at
 * parity with USD. Fact_Sales.NetAmount is BS regardless of co_mone (verified
 * live: the same product's prec_vta lands in the same BS magnitude on both a
 * tasa=1 invoice and a tasa=709 invoice), so dividing a tasa=1 row's BS
 * amount by 1 silently reports the raw BS figure as USD — an ~400-700x
 * inflation for exactly the rows where tasa=1, which is most rows. Confirmed
 * live: March 2026 had 300 Fact_Sales rows at tasa=1 totaling 2.65M BS,
 * reported as $2.65M USD instead of the correct ~$5,900 at that month's real
 * ~450 rate — this single bucket accounted for nearly all of a whole-dashboard
 * ~100-170x USD inflation once this per-row conversion shipped (previously
 * masked because the pre-2026-09-23 code never read DocumentExchangeRate at
 * all, and instead divided a BS-summed total by one current-day rate).
 * Fact_ExchangeRate.RateSell (sourced from Ncake_a.dbo.saTasa, independent of
 * any document) has no such ambiguity — it's the daily market rate, full stop.
 *
 * Division happens per-row, inside the SUM — NOT SUM(column) / rate — so a
 * group spanning multiple historical rates converts each row at its own
 * rate before aggregating, rather than distorting the whole group by
 * today's rate. NULLIF(...,0) on the divisor means a row whose own DateKey
 * has no matching Fact_ExchangeRate row produces NULL for that row's USD
 * contribution (SQL Server's SUM ignores NULLs), rather than a divide-by-zero
 * error.
 */
export function dualAmountExpr(factAlias: string, column: string, bsAlias: string, usdAlias: string, joinAlias: string = 'fx'): string {
  const col = `${factAlias}.${column}`;
  const rate = `NULLIF(${joinAlias}.RateSell, 0)`;
  return `SUM(${col}) AS ${bsAlias}, SUM(${col} / ${rate}) AS ${usdAlias}`;
}

/**
 * Which date a fact.Fact_Returns row is attributed to when it is windowed
 * into a period (see migrations/dwh/0036 and docs/ventas-netas-analysis.md):
 *  - 'devolucion' -> DateKey: the devolución (nota de crédito) date. This is
 *                    the DEFAULT: returns are reported as an event of the
 *                    period in which they happened.
 *  - 'factura'    -> OriginalInvoiceDateKey: the date of the factura the
 *                    returned line came from. The per-factura reconciliation
 *                    basis: a period's net matches a per-factura check, and a
 *                    later devolución restates the factura's (earlier) period.
 *                    Must be requested explicitly.
 * OriginalInvoiceDateKey is never NULL after 0036 (unlinked lines fall back
 * to DateKey). fact.Fact_Returns_Legacy has the same column since 0037.
 */
export type ReturnsBasis = 'factura' | 'devolucion';

export function parseReturnsBasis(value: string | null): ReturnsBasis {
  return value === 'factura' ? 'factura' : 'devolucion';
}

export function returnsDateColumn(basis: ReturnsBasis): 'OriginalInvoiceDateKey' | 'DateKey' {
  return basis === 'factura' ? 'OriginalInvoiceDateKey' : 'DateKey';
}

export function buildReturnsDateWhereClause(dateRange: string, tableName: string, basis: ReturnsBasis = 'devolucion'): string {
  return buildDateWhereClause(dateRange, tableName, returnsDateColumn(basis));
}

/**
 * USD rate join for a fact.Fact_Returns alias. A return line's NetAmount is
 * BS at the ORIGINAL factura's price (its prec_vta equals the factura
 * line's), so it is converted at the factura date's RateSell, not the
 * devolución date's — whatever basis the row was windowed by. Converting at
 * the devolución date understates USD returns by the BS devaluation in
 * between (the ERP books that difference as monto_reca, which the DWH does
 * not load). Use with dualAmountExpr(alias, ..., joinAlias) as usual.
 */
export function returnsUsdConversionJoin(factAlias: string = 'fr', joinAlias: string = 'fx'): string {
  return usdConversionJoin(factAlias, 'OriginalInvoiceDateKey', joinAlias);
}

/** returnsUsdConversionJoin for fact.Fact_Returns_Legacy — see legacyUsdConversionJoin. */
export function legacyReturnsUsdConversionJoin(factAlias: string = 'frl', joinAlias: string = 'fx'): string {
  return legacyUsdConversionJoin(factAlias, 'OriginalInvoiceDateKey', joinAlias);
}

/**
 * Two correlated scalar subqueries (BS, then USD) summing fact.Fact_Returns
 * NetAmount for use inside an outer SELECT list — a scalar subquery can only
 * return one column, so dualAmountExpr can't be used there. `extraJoins` and
 * `where` are spliced in as-is (callers build them from regex-validated
 * date keys and @-parameters only). USD converts each line at its original
 * factura's rate (returnsUsdConversionJoin); a set of rows with no rate at
 * all yields NULL USD, an empty set yields 0.
 */
export function returnsAmountSubqueries(opts: {
  alias: string;
  fxAlias: string;
  extraJoins?: string;
  where: string;
  bsAlias: string;
  usdAlias: string;
}): string {
  const { alias, fxAlias, extraJoins = '', where, bsAlias, usdAlias } = opts;
  return `(SELECT ISNULL(SUM(${alias}.NetAmount), 0)
         FROM fact.Fact_Returns ${alias}
         ${extraJoins}
         WHERE ${alias}.IsVoided = 0 ${where}) AS ${bsAlias},
      (SELECT CASE WHEN COUNT(${alias}.NetAmount) = 0 THEN 0 ELSE SUM(${alias}.NetAmount / NULLIF(${fxAlias}.RateSell, 0)) END
         FROM fact.Fact_Returns ${alias}
         ${extraJoins}
         ${returnsUsdConversionJoin(alias, fxAlias)}
         WHERE ${alias}.IsVoided = 0 ${where}) AS ${usdAlias}`;
}

const CUSTOM_RANGE_RE = /^custom:(\d{4}-\d{2}-\d{2}):(\d{4}-\d{2}-\d{2})$/;
const MONTH_RANGE_RE = /^month:(\d{4})-(\d{2})$/;
const YTD_RANGE_RE = /^ytd:(\d{4})$/;

function dateKey(d: Date): number {
  return parseInt(
    `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`
  );
}

// No hardcoded "no data before <year>" or similar installation-specific
// boundary anywhere here — an out-of-range month/year simply produces a
// DateKey window a fact table has no matching rows in, which is the correct,
// portable behavior for any installation's actual data range (see
// docs/superpowers/specs/2026-09-15-margen-operativo-accrual-design.md
// section 2.5).
//
// `column` defaults to 'DateKey'. Pass 'OriginalInvoiceDateKey' to window
// fact.Fact_Returns by the ORIGINAL factura's date instead of the
// devolución's own date (see buildReturnsDateWhereClause below).
// Last calendar day covered by buildDateWhereClause(dateRange) as a YYYYMMDD
// int. '30d', '12m' and any unrecognised value are trailing windows ending today.
export function rangeEndDateKey(dateRange: string, today: Date = new Date()): number {
  const custom = CUSTOM_RANGE_RE.exec(dateRange);
  if (custom) return parseInt(custom[2].replace(/-/g, ''));
  const month = MONTH_RANGE_RE.exec(dateRange);
  if (month) {
    return dateKey(new Date(Date.UTC(parseInt(month[1]), parseInt(month[2]), 0)));
  }
  const ytd = YTD_RANGE_RE.exec(dateRange);
  if (ytd) {
    const year = parseInt(ytd[1]);
    return year === today.getUTCFullYear() ? dateKey(today) : year * 10000 + 1231;
  }
  return dateKey(today);
}

// First calendar day covered by buildDateWhereClause(dateRange) as a YYYYMMDD
// int (mirrors its fallbacks: '30d' = today-29, anything unrecognised = today-365).
export function rangeStartDateKey(dateRange: string, today: Date = new Date()): number {
  const custom = CUSTOM_RANGE_RE.exec(dateRange);
  if (custom) return parseInt(custom[1].replace(/-/g, ''));
  const month = MONTH_RANGE_RE.exec(dateRange);
  if (month) return dateKey(new Date(Date.UTC(parseInt(month[1]), parseInt(month[2]) - 1, 1)));
  const ytd = YTD_RANGE_RE.exec(dateRange);
  if (ytd) return parseInt(ytd[1]) * 10000 + 101;
  const back = dateRange === '30d' ? 29 : 365;
  return dateKey(new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - back)));
}

// The calendar day before a YYYYMMDD key (rolls over month/year boundaries).
export function previousDayKey(key: number): number {
  const s = String(key);
  return dateKey(new Date(Date.UTC(parseInt(s.slice(0, 4)), parseInt(s.slice(4, 6)) - 1, parseInt(s.slice(6, 8)) - 1)));
}

export function buildDateWhereClause(
  dateRange: string,
  tableName: string = 'f',
  column: string = 'DateKey'
): string {
  const customMatch = CUSTOM_RANGE_RE.exec(dateRange);
  if (customMatch) {
    const [, start, end] = customMatch;
    const startKey = start.replace(/-/g, '');
    const endKey = end.replace(/-/g, '');
    return `AND ${tableName}.${column} >= ${startKey} AND ${tableName}.${column} <= ${endKey}`;
  }

  if (dateRange === '30d') {
    return `AND ${tableName}.${column} >= CONVERT(INT, FORMAT(DATEADD(DAY, -29, GETDATE()), 'yyyyMMdd'))`;
  }

  const monthMatch = MONTH_RANGE_RE.exec(dateRange);
  if (monthMatch) {
    const [, yearStr, monthStr] = monthMatch;
    const year = parseInt(yearStr);
    const month = parseInt(monthStr); // 1-indexed
    const startKey = dateKey(new Date(Date.UTC(year, month - 1, 1)));
    // Day 0 of the NEXT month is the last day of THIS month — this
    // automatically handles 28/29/30/31-day months and leap years without
    // a lookup table.
    const endKey = dateKey(new Date(Date.UTC(year, month, 0)));
    return `AND ${tableName}.${column} >= ${startKey} AND ${tableName}.${column} <= ${endKey}`;
  }

  const ytdMatch = YTD_RANGE_RE.exec(dateRange);
  if (ytdMatch) {
    const year = parseInt(ytdMatch[1]);
    const startKey = year * 10000 + 101; // YYYY0101
    const currentYear = new Date().getUTCFullYear();
    const endKey = year === currentYear
      ? parseInt(new Date().toISOString().slice(0, 10).replace(/-/g, ''))
      : year * 10000 + 1231; // YYYY1231
    return `AND ${tableName}.${column} >= ${startKey} AND ${tableName}.${column} <= ${endKey}`;
  }

  // '30d'/'90d' were removed from the UI (analitica-client.tsx) in favor of
  // month/YTD navigation — any value this function doesn't otherwise
  // recognize (including a stale bookmarked '30d'/'90d' URL) falls through
  // to the 365-day default rather than throwing, so an old link degrades
  // gracefully instead of erroring.
  return `AND ${tableName}.${column} >= CONVERT(INT, FORMAT(DATEADD(DAY, -365, GETDATE()), 'yyyyMMdd'))`;
}

/**
 * SQL expression for a trend chart's bucket key, over dim.Dim_Date aliased
 * `dateAlias`. Keys sort lexically in chronological order. Week keys mirror
 * weekOfYear() in analitica/lib/granularity.ts: Monday-first, week 1 holds
 * Jan 1, numbering restarts each calendar year. 1900-01-01 was a Monday, so
 * DATEDIFF from it mod 7 is days-since-Monday regardless of @@DATEFIRST.
 */
export function bucketKeyExpr(mode: 'day' | 'week' | 'month' | 'range', dateAlias: string = 'd'): string {
  switch (mode) {
    case 'month':
      return `${dateAlias}.YearMonth`;
    case 'day':
      return `CONVERT(char(10), ${dateAlias}.FullDate, 23)`;
    case 'range':
      // One bucket for the whole period. SQL Server rejects a pure constant
      // in GROUP BY/ORDER BY, so reference a never-NULL column (DateKey is
      // the table's PK) to make it a real expression.
      return `CASE WHEN ${dateAlias}.DateKey IS NOT NULL THEN 'range' END`;
    case 'week': {
      const jan1 = `DATEFROMPARTS(${dateAlias}.Year, 1, 1)`;
      const firstMonday = `DATEADD(DAY, -(DATEDIFF(DAY, '19000101', ${jan1}) % 7), ${jan1})`;
      const week = `(DATEDIFF(DAY, ${firstMonday}, ${dateAlias}.FullDate) / 7 + 1)`;
      return `CONCAT(${dateAlias}.Year, '-W', RIGHT('0' + CAST(${week} AS varchar(2)), 2))`;
    }
  }
}

/**
 * Previous-period window for the '30d' range: the 30 days immediately before
 * it (days -59..-30 relative to today), so a KPI Δ% compares like with like.
 * Shared by the ventas/resumen/clientes buildPrevPeriodDateWhereClause copies.
 */
export function buildPrevThirtyDayWhereClause(tableName: string, column: string = 'DateKey'): string {
  return `AND ${tableName}.${column} >= CONVERT(INT, FORMAT(DATEADD(DAY, -59, GETDATE()), 'yyyyMMdd')) AND ${tableName}.${column} < CONVERT(INT, FORMAT(DATEADD(DAY, -29, GETDATE()), 'yyyyMMdd'))`;
}

export type Dimension = 'cliente_entidad' | 'cliente_tienda' | 'producto' | 'vendedor' | 'proveedor';

/**
 * Short names for every fact table currently joined against via the generic
 * dimension mechanism (getDimensionSpec/isDimension) anywhere under
 * app/api/dwh/. Traced from actual call sites, not guessed:
 *  - 'sales'      -> fact.Fact_Sales      (ventas, vendedores)
 *  - 'returns'    -> fact.Fact_Returns    (devoluciones, and ventas'/
 *                     devoluciones' correlated Fact_Returns subqueries)
 *  - 'purchases'  -> fact.Fact_Purchases  (compras)
 *  - 'ar_snapshot'-> fact.Fact_AR_Snapshot (cxc's topDebtorsQuery)
 * fact.Fact_Collections and fact.Fact_CashMovements are also read under
 * app/api/dwh/, but never through getDimensionSpec/isDimension (their
 * queries hard-code their own columns), so they're intentionally omitted
 * here.
 */
export type FactTable = 'sales' | 'returns' | 'purchases' | 'ar_snapshot';

export interface DimensionSpec {
  /** SQL join fragment, assumes the base fact table is aliased `f`. */
  joinClause: string;
  /** Column(s) to GROUP BY (fully qualified, using this spec's own aliases). */
  groupByColumn: string;
  /** Display label expression, safe to alias as GroupLabel. */
  labelExpr: string;
  /** Value to return as the row's identifier, used as `parentValue` on drill-in. */
  valueExpr: string;
  /**
   * A correlation condition for use in a scalar subquery that needs to
   * re-aggregate a DIFFERENT fact table (e.g. Fact_Sales) for the same
   * dimension value as the outer query's row (built against Fact_Returns,
   * or Fact_AR_Snapshot, etc). `outerAlias`/`innerAlias` are the fact-table
   * aliases on each side (e.g. 'fr' outer, 'fs2' inner) — the function
   * builds its own inner join with a distinct alias so it never collides
   * with the outer query's join.
   */
  correlate: (outerAlias: string, innerAlias: string) => { innerJoin: string; condition: string };
  /**
   * Which fact tables this dimension is actually safe to join against (i.e.
   * `f`/the aliased fact table in joinClause has the key column this spec
   * joins on). Traced from real call sites under app/api/dwh/ — see
   * FactTable's doc comment. Used by isDimensionForFact to reject a
   * dimension that would otherwise reach the SQL layer and fail with
   * "Invalid column name" against a fact table that doesn't have the
   * relevant key column (e.g. 'proveedor' against Fact_Sales, which has no
   * SupplierKey).
   */
  readonly validFacts: readonly FactTable[];
}

const DIMENSION_SPECS: Record<Dimension, DimensionSpec> = {
  cliente_entidad: {
    // Used against Fact_Sales/Fact_Returns (ventas, devoluciones clienteDimension)
    // and Fact_AR_Snapshot (cxc topDebtorsQuery, via isClienteDimension).
    validFacts: ['sales', 'returns', 'ar_snapshot'],
    joinClause: 'JOIN dim.Dim_Customer c ON c.CustomerKey = f.CustomerKey JOIN dim.Dim_LegalEntity le ON le.LegalEntityKey = c.LegalEntityKey',
    groupByColumn: 'le.LegalEntityKey, le.LegalEntityName',
    labelExpr: 'le.LegalEntityName',
    valueExpr: 'CAST(le.LegalEntityKey AS varchar(20))',
    // NOTE: correlates on `le.LegalEntityKey`, not `${outerAlias}.CustomerKey`.
    // The outer query for this dimension is grouped by LegalEntityKey (via the
    // `le` alias this spec's own joinClause brings into scope), so `le` is the
    // only outer reference valid at that grain — SQL Server rejects a reference
    // to a non-grouped outer column (fs.CustomerKey) inside a nested subquery
    // with "invalid in the select list" even though it's only used for
    // correlation, not aggregation. `outerAlias`/`innerAlias` are accepted for
    // interface consistency with the other dimensions' correlate() but unused
    // here since `le` is already unambiguous and in scope.
    correlate: (_outerAlias, innerAlias) => ({
      innerJoin: `JOIN dim.Dim_Customer ${innerAlias}_c ON ${innerAlias}_c.CustomerKey = ${innerAlias}.CustomerKey`,
      condition: `${innerAlias}_c.LegalEntityKey = le.LegalEntityKey`,
    }),
  },
  cliente_tienda: {
    // Same usage as cliente_entidad: sales/returns (ventas, devoluciones) and
    // ar_snapshot (cxc, via isClienteDimension).
    validFacts: ['sales', 'returns', 'ar_snapshot'],
    joinClause: 'JOIN dim.Dim_Customer c ON c.CustomerKey = f.CustomerKey',
    groupByColumn: 'c.CustomerKey, ISNULL(c.CustomerName, c.CustomerCode)',
    labelExpr: 'ISNULL(c.CustomerName, c.CustomerCode)',
    valueExpr: 'CAST(c.CustomerKey AS varchar(20))',
    // Correlates on `c.CustomerKey` (this spec's own joined alias, which is
    // what the outer query actually GROUPs BY), not `${outerAlias}.CustomerKey`
    // (the fact-table alias) — SQL Server rejects a reference to a non-grouped
    // fact-table column inside a nested subquery even when it's join-equal to
    // a grouped dimension column. See cliente_entidad's note above.
    correlate: (_outerAlias, innerAlias) => ({
      innerJoin: '',
      condition: `${innerAlias}.CustomerKey = c.CustomerKey`,
    }),
  },
  producto: {
    // Used as breakdownBy against Fact_Sales (ventas, vendedores) and
    // Fact_Returns (devoluciones) only — never against Fact_AR_Snapshot
    // (cxc's topDebtorsQuery is only ever called with clienteDimension
    // values, never producto/vendedor).
    validFacts: ['sales', 'returns'],
    joinClause: 'JOIN dim.Dim_Product p ON p.ProductKey = f.ProductKey',
    groupByColumn: 'p.ProductKey, ISNULL(p.ProductName, p.ProductCode)',
    labelExpr: 'ISNULL(p.ProductName, p.ProductCode)',
    valueExpr: 'CAST(p.ProductKey AS varchar(20))',
    // Correlates on `p.ProductKey` (grouped alias), not `${outerAlias}.ProductKey`.
    correlate: (_outerAlias, innerAlias) => ({
      innerJoin: '',
      condition: `${innerAlias}.ProductKey = p.ProductKey`,
    }),
  },
  vendedor: {
    // Same usage as producto: breakdownBy against Fact_Sales/Fact_Returns only.
    validFacts: ['sales', 'returns'],
    joinClause: 'JOIN dim.Dim_SalesRep r ON r.SalesRepKey = f.SalesRepKey',
    groupByColumn: 'r.SalesRepKey, ISNULL(r.SalesRepName, r.SalesRepCode)',
    labelExpr: 'ISNULL(r.SalesRepName, r.SalesRepCode)',
    valueExpr: 'CAST(r.SalesRepKey AS varchar(20))',
    // Correlates on `r.SalesRepKey` (grouped alias), not `${outerAlias}.SalesRepKey`.
    correlate: (_outerAlias, innerAlias) => ({
      innerJoin: '',
      condition: `${innerAlias}.SalesRepKey = r.SalesRepKey`,
    }),
  },
  proveedor: {
    // Only Fact_Purchases has a SupplierKey column (confirmed live against
    // INFORMATION_SCHEMA.COLUMNS: Fact_Sales/Fact_Returns/Fact_AR_Snapshot
    // have none) — used only by compras.
    validFacts: ['purchases'],
    joinClause: 'JOIN dim.Dim_Supplier s ON s.SupplierKey = f.SupplierKey',
    groupByColumn: 's.SupplierKey, ISNULL(s.SupplierName, s.SupplierCode)',
    labelExpr: 'ISNULL(s.SupplierName, s.SupplierCode)',
    valueExpr: 'CAST(s.SupplierKey AS varchar(20))',
    // Correlates on `s.SupplierKey` (grouped alias), not `${outerAlias}.SupplierKey`.
    correlate: (_outerAlias, innerAlias) => ({
      innerJoin: '',
      condition: `${innerAlias}.SupplierKey = s.SupplierKey`,
    }),
  },
};

export function getDimensionSpec(dimension: Dimension): DimensionSpec {
  return DIMENSION_SPECS[dimension];
}

export function isDimension(value: string | null): value is Dimension {
  return value === 'cliente_entidad' || value === 'cliente_tienda' || value === 'producto' || value === 'vendedor' || value === 'proveedor';
}

/**
 * Fact-aware version of isDimension: also checks that the resolved spec's
 * validFacts includes the given fact table, so a dimension that is a valid
 * `Dimension` member in general but not joinable against THIS fact (e.g.
 * 'proveedor' against 'sales', which has no SupplierKey) is rejected here
 * rather than reaching the SQL layer and throwing "Invalid column name".
 *
 * Use this (not the bare isDimension) at any call site that parses a
 * breakdownBy-style query param and feeds it straight into
 * getDimensionSpec(...).joinClause against a specific, known fact table.
 * isDimension itself is left unchanged/unused-here for call sites that
 * aren't tied to one fact table.
 */
export function isDimensionForFact(value: string | null, fact: FactTable): value is Dimension {
  return isDimension(value) && DIMENSION_SPECS[value].validFacts.includes(fact);
}

/**
 * Narrower guard for `clienteDimension` params specifically — that param
 * should only ever be 'cliente_entidad' or 'cliente_tienda' (the two grains
 * a customer listing can roll up to). `producto`/`vendedor` are valid
 * `Dimension` values but never valid `clienteDimension` values: e.g.
 * cxc's topDebtorsQuery joins against Fact_AR_Snapshot, which has no
 * ProductKey/SalesRepKey column at all, and clientes/devoluciones would
 * silently mislabel a product- or rep-grain list as a customer list instead
 * of erroring. Use this (not the general isDimension) wherever a route
 * parses its own clienteDimension query param; keep isDimension for
 * breakdownBy params, which legitimately accept all 4 dimensions.
 */
export function isClienteDimension(value: string | null): value is 'cliente_entidad' | 'cliente_tienda' {
  return value === 'cliente_entidad' || value === 'cliente_tienda';
}

function dateKeyToDate(key: number): Date {
  const s = String(key);
  return new Date(Date.UTC(parseInt(s.slice(0, 4)), parseInt(s.slice(4, 6)) - 1, parseInt(s.slice(6, 8))));
}

// Same-length period immediately preceding `dateRange`, for the KPI row's
// period-over-period Δ% — deliberately NOT year-over-year (no prior-year
// data exists yet, per product decision). month:/ytd: shift by exactly one
// calendar unit (a real previous month or previous year-to-date), while
// custom:/the trailing-365-day default shift by the range's own day count,
// so a partial YTD range compares against the same number of elapsed days
// last year rather than a full prior year.
export function buildPrevPeriodDateWhereClause(dateRange: string, tableName: string, column: string = 'DateKey'): string | null {
  const monthMatch = MONTH_RANGE_RE.exec(dateRange);
  if (monthMatch) {
    const [, yearStr, monthStr] = monthMatch;
    const year = parseInt(yearStr);
    const month = parseInt(monthStr); // 1-indexed
    const prevMonth = month === 1 ? 12 : month - 1;
    const prevYear = month === 1 ? year - 1 : year;
    const startKey = dateKey(new Date(Date.UTC(prevYear, prevMonth - 1, 1)));
    const endKey = dateKey(new Date(Date.UTC(prevYear, prevMonth, 0)));
    return `AND ${tableName}.${column} >= ${startKey} AND ${tableName}.${column} <= ${endKey}`;
  }

  const ytdMatch = YTD_RANGE_RE.exec(dateRange);
  if (ytdMatch) {
    const year = parseInt(ytdMatch[1]) - 1;
    const startKey = year * 10000 + 101;
    const currentYear = new Date().getUTCFullYear();
    const currentMonthDay = parseInt(new Date().toISOString().slice(5, 10).replace('-', ''));
    const endKey = year * 10000 + currentMonthDay;
    if (ytdMatch[1] !== String(currentYear)) return null; // a past, already-closed YTD year has no well-defined "same elapsed days" prior year
    return `AND ${tableName}.${column} >= ${startKey} AND ${tableName}.${column} <= ${endKey}`;
  }

  const customMatch = CUSTOM_RANGE_RE.exec(dateRange);
  if (customMatch) {
    const [, start, end] = customMatch;
    const startDate = new Date(`${start}T00:00:00Z`);
    const endDate = new Date(`${end}T00:00:00Z`);
    const days = Math.round((endDate.getTime() - startDate.getTime()) / 86_400_000) + 1;
    const prevEndKey = dateKey(new Date(startDate.getTime() - 86_400_000));
    const prevStartKey = dateKey(new Date(dateKeyToDate(prevEndKey).getTime() - (days - 1) * 86_400_000));
    return `AND ${tableName}.${column} >= ${prevStartKey} AND ${tableName}.${column} <= ${prevEndKey}`;
  }

  if (dateRange === '30d') return buildPrevThirtyDayWhereClause(tableName, column);

  // Trailing-365-day default (buildDateWhereClause's own fallback): the
  // previous period is the 365 days immediately before that window.
  return `AND ${tableName}.${column} >= CONVERT(INT, FORMAT(DATEADD(DAY, -730, GETDATE()), 'yyyyMMdd')) AND ${tableName}.${column} < CONVERT(INT, FORMAT(DATEADD(DAY, -365, GETDATE()), 'yyyyMMdd'))`;
}
