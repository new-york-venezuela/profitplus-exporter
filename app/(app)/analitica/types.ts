import type { MatrizData } from '@/lib/productos/matriz';
import type { BucketMode } from './lib/granularity';
import type { GroupShareMatrix } from '@/lib/productos/group-share';
import type { ParetoClass } from '@/lib/productos/pareto';
import type { LateBucket } from '@/lib/cxc/retentions';
export type Currency = 'bs' | 'usd';
// '12m' | '30d' | `month:${YYYY-MM}` | `ytd:${YYYY}` | `custom:${YYYY-MM-DD}:${YYYY-MM-DD}` — a custom
// range is encoded as a single string (not separate start/end props) so it
// flows through every tab's existing `dateRange: DateRange` prop and query
// param unchanged; only buildDateWhereClause parses the custom: prefix.
export type DateRange = string;
export type GroupBy = string; // e.g., 'mes', 'cliente', 'salesrep', 'producto', 'linea', 'sublinea', 'sku'

export type PivotDimension = 'cliente_entidad' | 'cliente_tienda' | 'producto' | 'vendedor' | 'proveedor';

export interface BreakdownRow {
  label: string;
  value: string;
  [metricKey: string]: string | number | null;
}

// Every money figure sourced from Fact_Sales/Fact_Returns/Fact_Collections/
// Fact_AR_Snapshot/Fact_Purchases (see docs/superpowers/specs/
// 2026-09-23-historical-usd-conversion-design.md) is shipped as both
// currencies, computed server-side with each row converted at ITS OWN
// date's fact.Fact_ExchangeRate.RateSell before summing — never a single
// current rate applied to an already-summed total, and never the fact
// table's own DocumentExchangeRate column (root-caused live 2026-09-28:
// that column, sourced from the ERP document's own `tasa`, is an unreliable
// divisor — it's a literal `1` "no conversion" placeholder for BS-denominated
// documents, not a real rate). `usd` is null only when that date has no
// resolvable Fact_ExchangeRate row for any of the underlying rows.
// Finanzas money fields are NOT DualAmount: the route returns plain numbers
// already in the requested currency (converted per row at each row's own
// date, see FinanzasResponse). Multimoneda's are exchange rates.
export interface DualAmount {
  bs: number;
  usd: number | null;
}

// Resumen tab. Devoluciones figures follow the global returns basis: by
// default the devolución date, or the ORIGINAL factura's date when 'factura'
// is selected. USD is always at the factura's rate.
export interface ResumenKPIs {
  salesGross: DualAmount;
  returns: DualAmount;
  salesNet: DualAmount;
  returnRate: number | null; // returns / salesGross
  collected: DualAmount; // Fact_Collections.AmountCollected by receipt date (IVA incluido)
  // Distinct Dim_LegalEntity with >=1 sale in range (consignment included; not
  // shown on Resumen, which counts customer codes), and the same-length
  // immediately-preceding period's count, for the Δ card — same
  // activeClients/prevPeriod convention as Ventas' VentasKpis.
  activeCustomers: number;
  activeCustomersPrevPeriod: number | null;
  // Share of the previous period's active customers that placed no order
  // in the current period. Null when the previous period had zero active
  // customers (nothing to churn from).
  churnRate: number | null;
  unitsSold: number; // SUM(Fact_Sales.QuantitySold) for the range, same scope as salesGross
  // Total outstanding AR (sum of aging buckets, credit notes excluded) at
  // ResumenResponse.snapshotDateKey — the latest snapshot on/before the range's
  // last day. Null when no snapshot exists on/before that day.
  receivable: DualAmount | null;
  // Ventas cards: one basis per card, consignment INCLUDED like the amounts above.
  unitsReturned: number; // SUM(Fact_Returns.QuantityReturned), windowed by original factura date, same scope as `returns`
  customersWithSales: number; // distinct customer codes with >=1 invoice in range
  customersWithReturns: number; // distinct customer codes with >=1 return in range
  customersNet: number; // customer codes whose net sales (gross - returns) in range are > 0
  // Clientes cards: consignment roots EXCLUDED, as in Seguimiento.
  customersTotal: number; // Dim_Customer IsCurrent = 1, not inactive, consignment roots excluded
  activeCustomerCodes: number; // customersTotal's customers with >=1 invoice in range (subset of customersTotal)
  customersNew: number; // RegisteredDate in range and not IsMigrationBatch (consignment roots excluded)
  // Open AR at the latest snapshot on/before the day before the range starts. Null when none exists.
  receivableOpening: DualAmount | null;
  billed: DualAmount; // = salesGross (sin IVA)
}

export interface MonthlyTrendRow {
  // Bucket key for the response's trendMode: YYYY-MM-DD (day), YYYY-Www
  // (week), YYYY-MM (month) or 'range' (one aggregate bucket). Format it with
  // bucketLabels()/bucketTitle() from ./lib/granularity.
  bucket: string;
  salesGross: DualAmount;
  returnsNet: DualAmount; // by original factura date
  salesNet: DualAmount; // salesGross − returnsNet
}

export interface NamedAmount {
  name: string;
  salesGross: DualAmount;
}

export interface SalesRepRow {
  name: string;
  salesGross: DualAmount; // includes consignment-root invoices
  returnsNet: DualAmount;
  salesNet: DualAmount;
  units: number; // SUM(QuantitySold), same invoice scope as salesGross
}

export interface AgingBucketRow {
  bucket: string;
  amount: DualAmount;
}

export interface DebtorRow {
  name: string;
  outstanding: DualAmount;
  // Average (DateKey - DueDateKey) in days across this debtor's
  // Fact_Collections rows with a resolvable DueDateKey (0027's join) — null
  // when the debtor has no such rows (shown as "—" in the UI). Positive =
  // paid late on average, negative = paid early on average.
  avgDaysToPay: number | null;
}

export interface ResumenResponse {
  monthlyTrend: MonthlyTrendRow[];
  trendMode: BucketMode;
  topCustomers: NamedAmount[];
  topProducts: NamedAmount[];
  salesReps: SalesRepRow[];
  agingBuckets: AgingBucketRow[];
  topDebtors: DebtorRow[];
  snapshotDateKey: number | null;
  // Snapshot behind kpis.receivableOpening: the latest on/before the day before the range starts. Null when none exists.
  openingSnapshotKey: number | null;
  returnsBasis: ReturnsBasis; // which date the returns were attributed by
  kpis: ResumenKPIs;
}

// Naming used across these interfaces (see lib/net-sales.ts and
// content/help/analitica-definiciones.md):
//   salesGross = "Ventas brutas" = SUM(Fact_Sales.NetAmount): sin IVA, sin
//                anuladas, neto de descuentos, antes de devoluciones.
//   returns / returnsNet = "Devoluciones" = SUM(Fact_Returns.NetAmount).
//   salesNet   = "Ventas netas" = salesGross − returns. Only present where it
//                is actually computed; never a gross-of-returns figure.
export type ReturnsBasis = 'factura' | 'devolucion';

// Ventas tab. Child levels of the Entidad tree (tiendas of an Entidad, productos of a tienda).
export interface VentasChildrenResponse {
  level: 'tienda' | 'producto';
  rows: VentasRow[];
}

export interface VentasRow {
  label: string; // formatted trend bucket (groupBy=mes) or customer or line name
  title?: string; // groupBy=mes only: full tooltip label, e.g. "Semana 2 · 5–11 ene 2026"
  value: string | number; // the groupBy identifier (a bucket key for groupBy=mes)
  salesGross: DualAmount;
  returns: DualAmount; // on the response's returnsBasis
  salesNet: DualAmount; // salesGross − returns
  returnRate: number | null; // returns / salesGross
  avgDiscount: number | null;
  units: number; // SUM(QuantitySold)
}

export interface VentasResponse {
  rows: VentasRow[];
  trendMode?: BucketMode; // groupBy=mes only: the grain `rows` are bucketed by
  groupBy: GroupBy;
  breadcrumb: Array<{ label: string; groupBy: GroupBy }>;
  returnsBasis: ReturnsBasis; // which date the returns were attributed by
}

// Ventas tab — KPI row, scoped to dateRange like every other section,
// computed directly off Fact_Sales/Fact_Returns (no margin/profit field: DWH
// has no reliable cost data, see AGENTS.md). Returns follow the request's
// returnsBasis (default 'devolucion'; 'factura' is selectable).
export interface VentasKpis {
  salesGross: DualAmount;
  returns: DualAmount;
  salesNet: DualAmount; // salesGross − returns
  salesNetPrevPeriod: DualAmount | null; // same-length immediately-preceding period, for the Δ%
  returnRate: number | null;
  activeClients: number; // distinct Dim_LegalEntity with >=1 sale in range
  avgTicket: DualAmount | null; // salesGross / distinct invoices (null if no invoices)
  unitsSold: number;
  salesPerActiveClient: DualAmount | null; // salesGross / activeClients (null if activeClients = 0)
}

export interface VentasKpisResponse {
  kpis: VentasKpis;
}

// Ventas tab — dynamic sales comparison charts (two independent charts: by
// línea and by cliente/cadena). Each chart lets the user pick 2-4 series
// from a fixed catalog (top N by sales in range) and shows salesGross per
// month per series, pivoted so Recharts can render one <Line> per series.
export interface ComparisonOption {
  value: string; // LineCode or LegalEntityKey, used as the series-select key
  label: string;
}

export interface ComparisonOptionsResponse {
  lineas: ComparisonOption[];
  clientes: ComparisonOption[];
}

export interface ComparisonSeriesMonthRow {
  bucket: string; // bucket key for the response's trendMode (see MonthlyTrendRow.bucket)
  values: Record<string, DualAmount>; // series value (LineCode or LegalEntityKey) -> salesGross in that bucket
}

export interface VentasComparisonResponse {
  rows: ComparisonSeriesMonthRow[];
  trendMode: BucketMode;
}

// Compras tab
export interface ComprasRow {
  label: string; // formatted trend bucket (groupBy=mes) or supplier/line name
  title?: string; // groupBy=mes only: full tooltip label, e.g. "Semana 2 · 5–11 ene 2026"
  value: string; // the groupBy identifier (a bucket key for groupBy=mes)
  purchasesNet: DualAmount;
  avgDiscount: number | null;
}

export interface ComprasResponse {
  rows: ComprasRow[];
  trendMode?: BucketMode; // groupBy=mes only: the grain `rows` are bucketed by
  groupBy: GroupBy;
  breadcrumb: Array<{ label: string; groupBy: GroupBy }>;
}

// Devoluciones tab
export interface DevolucionesMatrixCell {
  salesRep: string;
  producto: string;
  cliente: string;
  // Dimension value (e.g. LegalEntityKey/CustomerKey as a string) for the row
  // being grouped, only populated for groupBy === 'cliente' — used as the
  // `parentValue` for a GroupedDrilldownTable breakdown fetch on that row.
  clienteValue: string | null;
  ratioDevolucion: number | null;
  amountNet: DualAmount;
}

export interface DevolucionesResponse {
  returnsBasis: 'factura' | 'devolucion';
  rows: DevolucionesMatrixCell[];
  groupBy: GroupBy; // 'salesrep' | 'producto' | 'cliente'
  breadcrumb: Array<{ label: string; groupBy: GroupBy }>;
}

// CXC tab
// Part 3c: monthly DSO, independent of the CxC tab's own snapshot-only date
// handling — one point per month that has at least one Fact_AR_Snapshot run.
export interface DsoTrendRow {
  // Bucket key for CxcResponse.trendMode (day YYYY-MM-DD, week YYYY-Www, month
  // YYYY-MM or 'range'); one point per bucket, from the last snapshot in it.
  bucket: string;
  snapshotDateKey: number; // the snapshot this point was computed from
  dso: number | null;
}

// Part 3d: existing aging buckets (Current/1-30/31-60/61-90/>90), trended
// monthly instead of a single MAX(SnapshotDateKey) snapshot.
export interface AgingTrendRow {
  bucket: string;
  snapshotDateKey: number;
  buckets: AgingBucketRow[];
}

export interface DebtConcentrationRow {
  name: string; // LegalEntityName or CustomerName, per clienteDimension
  buckets: AgingBucketRow[]; // same 5-bucket shape as AgingTrendRow.buckets
}

export interface DebtConcentrationResponse {
  rows: DebtConcentrationRow[];
}

// CxC top debtors split into vencido (any bucket but 'Current') and al
// corriente; overdue + current = outstanding.
export interface CxcDebtorRow extends DebtorRow {
  overdue: DualAmount;
  current: DualAmount;
}

// Retención (IVA withholding) view of the latest AR snapshot plus retención timeliness history.
// Spec: docs/superpowers/specs/2026-11-26-cxc-iva-retenciones-design.md. A null amount means the latest
// snapshot predates the retención columns ("Sin datos"), never zero.
export interface CxcRetentionOverview {
  openInvoices: number;
  invoicesWithoutRetention: number | null;
  subtotal: DualAmount | null;
  vat: DualAmount | null;
  cashPending: DualAmount | null;
  retentionPending: DualAmount | null;
  lateBuckets: { bucket: LateBucket; count: number; amount: DualAmount | null }[];
  dso: { days: number | null; pctInMonth: number | null; invoices: number };
  // bucket keys follow CxcResponse.trendMode (the page's Día / Semana / Mes selector), by the day the retención was registered.
  dsoTrend: { bucket: string; days: number | null; pctInMonth: number | null; invoices: number }[];
}

// One open FACT of the latest snapshot, as listed under a customer row of the CxC table.
export interface CxcInvoiceRow {
  number: string;
  customerName: string; // the store, when the row is a casa matriz
  invoiceDate: string | null; // YYYY-MM-DD
  saldo: DualAmount;
  subtotal: DualAmount | null;
  vat: DualAmount | null;
  retentionPending: DualAmount | null; // null = N/A (not a retention agent) or no data
  monthsLate: number | null;
  missing: boolean; // agent invoice with IVA and no retención registered yet
}

// One casa matriz (or one store, per clienteDimension). Retención fields are null (N/A) when none of its
// stores is a retention agent.
export interface CxcClientRow {
  key: string;
  name: string;
  rif: string | null;
  stores: number;
  agentStores: number;
  openInvoices: number;
  withoutRetention: number;
  subtotal: DualAmount | null;
  vat: DualAmount | null;
  retentionPending: DualAmount | null;
  cashPending: DualAmount | null;
  worstMonthsLate: number | null;
  invoices: CxcInvoiceRow[];
}

export interface CxcClientesResponse {
  rows: CxcClientRow[];
}

export interface CxcResponse {
  agingBuckets: AgingBucketRow[];
  topDebtors: CxcDebtorRow[];
  trendMode: BucketMode; // grain of dsoTrend / agingTrend
  overdueShare: number | null;
  snapshotDateKey: number | null;
  // null when there is no snapshot yet.
  retention: CxcRetentionOverview | null;
  dsoTrend: DsoTrendRow[];
  agingTrend: AgingTrendRow[];
}

// Clientes tab
export interface ClientesRow {
  name: string;
  salesGross: DualAmount;
  returnsNet: DualAmount; // by original factura date
  salesNet: DualAmount; // salesGross − returnsNet
  returnRate: number | null;
  pareto: 'A' | 'B' | 'C'; // Pareto segment
}

export interface ClientesResponse {
  rows: ClientesRow[];
  paretoThresholds: { a: number; b: number }; // cumulative % for A and B segments
}

// Clientes tab — per-bucket (day/week/month) trend of active customers and churn rate, one
// point per month that had >=1 sale in dateRange (plus the one month
// immediately before it, needed to compute the first point's churn).
export interface ClientesTrendRow {
  bucketKey: string; // 'YYYY-MM' | 'YYYY-Www' | 'YYYY-MM-DD' | 'range'
  label: string;     // formatted, e.g. "Oct 26", "S41", "Total del período"
  activeCustomers: number;
  // Share of the PREVIOUS month's active customers absent this month. Null
  // for a month whose preceding month had zero active customers (nothing
  // to churn from) or isn't available (the very first month of history).
  churnRate: number | null;
}

export interface ClientesTrendResponse {
  rows: ClientesTrendRow[];
  granularity: 'day' | 'week' | 'month';
}

// Clientes tab — row-level detail for customers/stores that were active in
// the period immediately before dateRange but placed no order during
// dateRange itself. Same "prior active, gone now" definition as
// ClientesTrendRow.churnRate, just listing WHO instead of just the rate.
export interface ClientesChurnedRow {
  name: string;
  lastPurchaseDateKey: number; // YYYYMMDD, latest DateKey with a sale in the prior period
  lostRevenue: DualAmount; // their NetAmount sum in the prior period — what "came back" would recover
}

export interface ClientesChurnedResponse {
  rows: ClientesChurnedRow[];
  // Null when the previous period isn't well-defined for this dateRange
  // (mirrors buildPrevPeriodDateWhereClause's own null case) — the UI
  // should show "no disponible" rather than an empty table in that case.
  available: boolean;
}

// Productos tab - product x customer-group share matrix (section=grupos) and the category filter options.
export interface ProductosGroupShareResponse extends GroupShareMatrix { level: 'linea' | 'sublinea' | 'sku' }
export interface ProductosCategoriasResponse { categorias: string[] }

// Productos Matriz (section=matriz): sparse Tienda x SKU units plus server-computed expected units.
export type MatrizResponse = MatrizData;

// Productos master table (section=catalogo): one row per línea, sublínea or SKU.
export interface CatalogoRow {
  key: string;
  label: string;
  code: string | null;
  linea: string;
  sublinea: string;
  salesGross: DualAmount;
  returns: DualAmount;
  salesNet: DualAmount;
  units: number;
  monthCount: number;
  avgUnitsPerMonth: number;
  avgPrice: DualAmount;
  returnRate: number | null;
  clientCount: number;
  posCount: number;
  sharePct: number | null;
  pareto: ParetoClass | null;
  prevNet: DualAmount | null;
  trendPct: number | null;
}
export interface CatalogoResponse { rows: CatalogoRow[]; nivel: 'linea' | 'sublinea' | 'sku' }
export interface ProductosFiltrosResponse {
  lineas: string[];
  sublineas: { linea: string; sublinea: string }[];
  grupos: { code: string; name: string }[];
}

// Productos tab — units sold by month, stacked by línea (top lines by
// volume; the rest bucketed as "Otras" to keep the stack legible).
export interface UnitsByLineaMonthRow {
  bucket: string; // bucket key for the response's trendMode (see MonthlyTrendRow.bucket)
  units: Record<string, number>; // línea name -> units sold in that bucket
  salesGross: Record<string, DualAmount>; // línea name -> sales net in that bucket (for % of total)
  totalSalesGross: DualAmount; // sum of salesGross across all líneas in that bucket
}

export interface UnitsByLineaResponse {
  rows: UnitsByLineaMonthRow[];
  trendMode: BucketMode;
  lineas: string[]; // ordered series labels present (the item at `nivel`), "Otras" last if present
  nivel?: 'linea' | 'sublinea' | 'sku';
  // Per series label: the parts needed to map a click back to a filter ("Otras" has none)
  seriesMeta?: Record<string, { linea?: string; sublinea?: string; code?: string }>;
}

// Finanzas tab
export interface ExpenseCategoryRow {
  category: string;
  amount: number;
}

// Proxy gross-margin waterfall (Part 2 of docs/superpowers/specs/
// 2026-09-15-analitica-ui-and-margin-design.md): Compras stands in for COGS
// since Fact_Sales has never recorded real product cost (see
// docs/DATA_WAREHOUSE_GUIDE.md's Cost Data Gap section) — this is
// deliberately a proxy, not exact COGS-based gross margin, and distinct
// from Margen Operativo (which nets against ALL operating expenses, not
// just Compras).
export interface MargenProxy {
  ingresos: number;
  compras: number;
  utilidadBruta: number; // ingresos - compras
  margenBrutoRate: number | null; // utilidadBruta / ingresos
  otrosGastosOperativos: number; // gastosOperativos - compras
  margenOperativo: number; // utilidadBruta - otrosGastosOperativos (equals cashFlowEbitda.ebitda)
  margenOperativoRate: number | null; // margenOperativo / ingresos
}

export interface CashFlowEbitda {
  ingresosOperativos: number;
  gastosOperativos: number;
  ebitda: number;
  intereses: number;
  impuestos: number;
  // ebitda − intereses − impuestos (cash movements). NOT accounting net
  // income (no COGS beyond Compras, no D&A, no income-tax accrual) — shown
  // as "Resultado después de intereses e impuestos".
  utilidadNeta: number;
}

export interface FinanzasResponse {
  cashFlowEbitda: CashFlowEbitda;
  margenProxy: MargenProxy;
  expenseBreakdown: ExpenseCategoryRow[];
  // Every amount in this response is in `currency`. USD is converted per row
  // at its own date's rate; rows with no rate (before the DWH's first USD
  // rate) are left out of the USD sums and their BS total is reported here.
  currency: Currency;
  usdUnconvertedBs: number;
}

// Multimoneda tab
export interface ExchangeRateRow {
  yearMonth: string;
  rateBcvToUsd: number; // BCV official rate
}

export interface MultimonedaResponse {
  exchangeRates: ExchangeRateRow[];
  currentRate: number | null;
}

// Seller line-depth coverage (lib/dwh/seller-coverage.ts, shown on the Vendedor 360
// profile) — a seller's own pooled penetration (over entities/products they personally
// touched) against the company-wide baseline.
export interface SellerCoverageRow {
  salesRepKey: string;
  salesRepName: string;
  entitiesServed: number;
  ownPenetration: number | null;      // this seller's pooled penetration across their own entities
  baselinePenetration: number | null; // company-wide pooled penetration, for comparison
  gapVsBaseline: number | null;       // ownPenetration - baselinePenetration; negative = underperforming
}

// Seller 360° profile — manager-facing per-seller scorecard reached from the
// Seguimiento tab. See docs/superpowers/specs/
// 2026-09-27-seller-360-dashboard-design.md.

export interface ActivacionWeekRow {
  weekStart: string;       // ISO date, Monday of the week (Dim_Date.WeekStartDate)
  distinctReached: number; // distinct CustomerKey or LegalEntityKey per entityGrain
}

// Perfil de prospecto (GET /api/dwh/prospecto). Mirrors ProspectResult in lib/prospect/aggregate.ts
// plus the route suggested for a map pin and the peers' store-type name.
export type ProspectoTier = 'type_route' | 'type_near_routes' | 'type_all';

export interface ProspectoMixLine {
  productCode: string;
  productName: string;
  share: number;
  costUsd: number | null;
}

export interface ProspectoPeer {
  code: string;
  name: string;
  typeName?: string;
  routeNumber: number | null;
  weeklyUnits: number;
  weeklyBenefitUsd: number | null;
}

export interface ProspectoResponse {
  tier: ProspectoTier;
  peerCount: number;
  lowPeers: boolean;
  units: { median: number; p25: number; p75: number } | null;
  mix: ProspectoMixLine[];
  benefit: { medianUsd: number; p25Usd: number; p75Usd: number; incomplete: boolean } | null;
  peers: ProspectoPeer[];
  excludedNoRoute: number;
  suggestedRoute: number | null;
}

export interface ProspectoOptions {
  types: { code: string; name: string; count: number }[];
  routes: { number: number; name: string; customers: number }[];
}

// Re-declared here (not imported from the route's customer-classification.ts)
// so app/(app) code never imports from app/api/* — this app's existing
// layering convention (route-local pure-function files stay import-only from
// their own route, never from UI code). Field shapes must stay identical to
// customer-classification.ts's NewCustomerRow/RecoveredCustomerRow; Task 6's
// route is responsible for mapping one to the other 1:1.
export interface NewCustomerRow {
  legalEntityKey: number;
  legalEntityName: string;
  firstSaleDate: string;
  firstSaleAmount: DualAmount;
}

export interface RecoveredCustomerRow {
  legalEntityKey: number;
  legalEntityName: string;
  lastSaleBeforeGap: string;
  gapDays: number;
  recoverySaleDate: string;
  recoverySaleAmount: DualAmount;
}

export interface ReturnBreakdownRow {
  label: string; // product name or tienda name
  quantity: number;
  amount: DualAmount;
}

export interface Seller360Response {
  salesRepKey: string;
  salesRepName: string;
  activacion: {
    weeks: ActivacionWeekRow[];
    entityGrain: 'entity' | 'tienda';
    weeklyVisitQuota: number | null;
  };
  cuota: {
    salesGross: DualAmount;
    quotaUsd: number | null;
    isPartial: boolean; // true when any month in the selected range has no salesQuotaUsd row
  };
  cobranza: {
    buckets: AgingBucketRow[];
    baselineBuckets: AgingBucketRow[];
  };
  nuevosClientes: {
    rows: NewCustomerRow[];
    quota: number | null;
    isPartial: boolean;
    // true when the selected range's start is at or before fact.Fact_Sales's
    // own earliest DateKey — the DWH's unbounded "first sale ever" lookback
    // can't see history before that boundary (it lives in the unpopulated
    // fact.Fact_Sales_Legacy table instead), so a long-standing customer can
    // be misclassified as "new". See Fix 7,
    // docs/superpowers/specs/2026-09-27-seller-360-dashboard-design.md.
    possiblyIncludesPreExistingCustomers: boolean;
    factSalesMinDate: string | null; // ISO date, for the UI caveat message
  };
  clientesRecuperados: {
    rows: RecoveredCustomerRow[];
  };
  devoluciones: {
    byProduct: ReturnBreakdownRow[];
    byTienda: ReturnBreakdownRow[];
  };
  profundidad: {
    coverage: SellerCoverageRow | null; // null when the seller served zero entities in range
  };
  usdRate: number | null;
}

// Clientes tab — cobertura de clientes (see lib/cobertura.ts). Independent of the date range.
export type { CoberturaStatus } from './lib/cobertura';
import type { CoberturaStatus } from './lib/cobertura';
import type { CustomerKind } from '@/lib/dwh/cutover';
import type { VisitCompliance } from '@/lib/seguimiento/visit-compliance';
import type { Stickiness } from './lib/kind-kpis';

export interface CoberturaRowView {
  customerCode: string;
  customerName: string;
  entityName: string | null;
  sellerCode: string | null;
  sellerName: string | null;
  lastSaleDateKey: number | null; // own invoices, all history; null = no invoice found
  lastSaleAtPeriodEndKey: number | null; // own last invoice on or before the selected range's end (Estado perdido / reason date)
  entityLastSaleDateKey: number | null; // any store of the same legal entity
  daysSinceLastSale: number | null;
  avgMonthlyUsd: number | null; // trailing 12 months, over invoiced months only
  avgMonthlyUnits: number | null;
  monthsWithSales: number;
  status: CoberturaStatus;
  routeNumber: number | null;     // current Dim_Zone.RouteNumber; null = no route
  groupCode: string | null;       // current ErpSegmentCode (customer group)
  groupName: string | null;       // Dim_Segment.SegmentName
  kind: CustomerKind | null;      // patrimonio / nuevo in the range's year; null = no registration date
  visit: VisitCompliance;         // as of today
  activeInPeriod: boolean | null; // >= 1 non-voided invoice in the selected range; null = registered after the range end (cartera.ts periodActivity)
  registeredDate: string | null;  // ISO date of saCliente.fecha_reg
  firstSaleDateKey: number | null;
  daysToFirstSale: number | null; // registration -> first invoice, >= 0; null = never bought or no registration date
  salesPeriod: DualAmount;        // ventas brutas sin IVA in the selected range
  salesPrev: DualAmount | null;   // same for the previous equal period; null = there is no previous window
  boughtPrev: boolean | null;     // bought in the previous period; null = no previous window
  stickiness: Stickiness;         // 'constancia': last 3 visit windows met (kind-kpis.ts)
}

export interface CoberturaResponse {
  rows: CoberturaRowView[];
  asOfDateKey: number;
  windowStartDateKey: number;
  lapsedAfterDays: number;
  kindYear: number;               // the year patrimonio/nuevo were evaluated for (year of the range end)
  periodStartDateKey: number;     // first day of the selected range (YYYYMMDD)
  periodEndDateKey: number;       // last day of the selected range (YYYYMMDD)
  prevPeriodAvailable: boolean;   // false = no previous equal window (e.g. a closed past YTD year): comparisons are hidden
}

// Clientes tab group/route filter options (GET /api/dwh/clientes?section=filters).
export interface ClientesFiltersResponse {
  groups: { value: string; label: string }[];   // value = ErpSegmentCode, label = SegmentName
  routes: { value: string; label: string }[];   // value = RouteNumber as text, label = 'Ruta N'
}

// Devoluciones tab headline KPIs (section=kpis). Same basis as the tab's own
// tables: returns by devolución date, rates against ventas brutas of the same range.
export interface DevolucionesKpis {
  returnsNet: DualAmount;
  returnRate: number | null; // returns ÷ ventas brutas, BS side
  unitsReturned: number;
  unitsReturnRate: number | null; // unitsReturned ÷ unitsSold
  creditNotes: number;
  avgCreditNote: DualAmount | null;
  topProduct: { name: string; amount: DualAmount } | null;
  topCustomer: { name: string; amount: DualAmount } | null; // by Entidad
  topSellerByRate: { name: string; rate: number; amount: DualAmount } | null;
}

export interface DevolucionesKpisResponse {
  returnsBasis: 'factura' | 'devolucion';
  kpis: DevolucionesKpis;
}

// Productos customer breakdown (section=clientes): one row per client (legal entity, or a lone customer).
export interface ClienteRow {
  id: string;
  name: string;
  group: { code: string; name: string } | null;
  posItem: number;
  posTotal: number;
  net: DualAmount;
  sharePct: number | null;
  units: number;
  avgPrice: DualAmount;
  returnRate: number | null;
  returnWarn: boolean;
  highReturn: boolean;
  orders: number;
  lastOrderDate: string | null;
  daysSinceLastOrder: number | null;
  avgGapDays: number | null;
  overdue: boolean | null;
}
// Named ProductoClientesResponse: ClientesResponse is already the Clientes tab response.
export interface ProductoClientesResponse {
  nivel: 'linea' | 'sublinea' | 'sku';
  key: string;
  itemNet: DualAmount;
  itemReturnRate: number | null;
  top3SharePct: number | null;
  rows: ClienteRow[];
}
