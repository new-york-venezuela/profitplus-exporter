# AGENTS.md — Context for LLM Coding Assistants

This file describes the architecture, conventions, and extension patterns
for the ProfitPlus Exporter. Read this before making any changes. For
setup, running locally, and deploying, see `INSTRUCTIONS.md`.

## System Architecture

Three databases, one Next.js 16 App Router app:

| Database          | Purpose                                    | Driver                | Location             |
|--------------------|----------------------------------------------|-------------------------|------------------------|
| SQLite             | User accounts / auth / module permissions   | Drizzle + `bun:sqlite` | `data/exporter.db`    |
| SQL Server — ERP   | Live Profit Plus data (reports, inventory)  | `mssql` singleton pool | Profit Plus server    |
| SQL Server — DWH   | `DWH_AlimentosNY`, pre-aggregated Kimball warehouse (sales/returns/collections analytics) | separate `mssql` singleton pool | same instance as ERP by default, configurable via `DW_*` |

Sessions are **stateless JWTs** in `httpOnly` cookies — no session table.

The ERP and the DWH are two different things reached two different ways:
the ERP is queried live, per-request, directly against Profit Plus tables
(`saFacturaVenta`, `saArticulo`, etc.) with collation/RTRIM handling inline
in each query. The DWH is a separate database (`DWH_AlimentosNY`) built
ahead of time by `migrations/dwh/` and refreshed by `Load_*` stored
procedures — it holds pre-aggregated `dim.*`/`fact.*` tables with no
collation gymnastics needed, since that was already handled at load time.
Any module may read the DWH through `getDwhPool()` (using `.input()` for
user-controlled values); a module that needs both ERP and DWH data (e.g.
`/mapa`) queries each through its own pool and merges the results in
TypeScript by customer code — never join across the two databases in SQL
outside the `Load_*` procedures. Never query raw ERP tables from
`app/api/dwh/*`. The one exception is `/api/dwh/prospecto`, which reads only customer coordinates through
`fetchErpCustomers` (see "Prospect profile").

## Directory Map

```
lib/
  auth/session.ts        — signToken(), verifyToken() — pure, Edge-safe
  auth/get-session.ts    — getSession() — uses next/headers, Server only
  db/schema.ts           — Drizzle tables: users, user_modules, inventory_warehouses, inventory_settings, recipes, recipe_lines
  db/sqlite.ts            — Drizzle client singleton
  db/mssql.ts             — ERP mssql pool singleton: getPool()
  db/dwh-mssql.ts          — DWH mssql pool singleton: getDwhPool() (separate pool, DW_* env)
  inventory/access.ts      — hasInventoryAccess(), getSessionFromRequest() (shared by every module)
  inventory/item-fields.ts — EDITABLE_ITEM_FIELDS allowlist for the inventory quick-edit module
  dwh/access.ts             — hasDwhAccess() — same shape as hasInventoryAccess(), gates /analitica
  geo/types.ts, pareto.ts, merge.ts, map-data.ts — customer-map types, Pareto, ERP+DWH merge, SQL fetchers
  geo/filters.ts, date-range.ts — URL-synced map filters, period helpers
  geo/routes-repo.ts, route-validation.ts, location-patch.ts — SQLite routes CRUD and request validators
  geo/geometry.ts          — dependency-free planar geometry: point-in-polygon, polygon validity/overlap, GeoJSON [lng, lat] (de)serialization
  geo/area-validation.ts, areas-repo.ts — sales-area request validators and SQLite CRUD (overlap/validity checks)
  geo/area-match.ts        — applyAreaMatch() (customer → area, mismatch flag), areaRevenue()
  geo/color-scale.ts, layers.ts — choropleth scale, heat-layer points
  geo/discrepancies.ts     — findDiscrepancies(): seller mismatches and located customers outside every area
  recipes/access.ts         — hasRecipesAccess() — same shape again, gates /recetas
  costing/fifo.ts           — computeFifoCost() — pure FIFO layer-walk, no I/O, see "Recipes / Product
                              Costing" below
  costing/erp-layers.ts     — getCostLayers() — reads saCostoHistoricoEntrada (read-only)
  costing/currency.ts       — getUsdRateAsOf(), convertBsdToUsd() — reads saTasa (read-only)
  costing/product-cost.ts   — computeProductCost() — orchestrates the three above per recipe
  reports/registry.ts      — ColumnDef, ReportConfig, REPORTS map
  reports/ventas.ts        — Ventas report config
  reports/compras.ts       — Compras report config
  reports/retenciones.ts, cxc-pendientes.ts (+ -mapper.ts), tax-buckets.ts, query-reports.ts, queries/ — AR snapshot reports (query-type, see "AR reports")
  services/                — email-service.ts, password-reset-service.ts, forgot-password-service.ts
  errors/password-reset.ts — typed error classes for the password-reset flow
  components/reports/      — shared report UI (e.g. SucursalSelector.tsx)
  routes/api/reports/      — CSV export handlers factored out of app/api routes
  dates.ts                 — getPreviousMonthRange(), parseDate()
  csv.ts                   — buildCsv() with UTF-8 BOM
  xlsx.ts                  — XLSX export helper
  trim-strings.ts           — trimStrings() — strips char()-padding from ERP query results
  geo/coordinates.ts      — parseCoordinates()/validateCoordinates()/formatCoordinates() for saCliente.campo1 ("Coordenadas: (lat, lng)")
  geo/erp-location.ts     — updateCustomerLocation() → pApiActualizarUbicacionCliente (only way the app writes campo1/dir_ent2)
  geo/geocoding.ts        — Nominatim/Google geocoding used by scripts/geocode-customers.ts
  pricing/access.ts       — getPricingAccessLevel(), requirePricingAccess(request, 'view' | 'edit') for API routes
  pricing/http.ts         — requirePricingAdmin() (admin-only routes) and shared route helpers
  pricing/*-service.ts, *-repo.ts, *-validators.ts — segments, lists and promotions: orchestration (ERP + SQLite), SQLite CRUD, request validators
  pricing/rate-planner.ts, promo-planner.ts, rates-math.ts — pure planners turning edits into saArtPrecio insert/update ops
  pricing/*-erp.ts, segment-erp.ts, sa-cliente-fields.ts, tipo-cliente.ts — ERP access; writes go through pApi* procs only
  pricing/promo-status.ts, timeline.ts, dates.ts — promotion status, timeline data, date-only helpers (YYYY-MM-DD)
  pricing/health.ts, health-loader.ts, health-repo.ts — pure expiry checks, live report loader, sweep heartbeat + alert settings/log
  pricing/digest.ts       — composeDigest()/sendDigest(): daily expiry email (template pricing-expiry-digest)
  customer-mapping/types, codes, csv — mapping row (co_cli, nombre, co_ven, grupo, ruta, frecuencia), `MAPPING_SINCE`, code normalization, reader for the committed `data/customer-mapping/2026-03.csv`
  customer-mapping/frequency.ts, route-zones.ts — visit-frequency enum, route zone codes (CCSnnn)
  customer-mapping/plan.ts, diff-csv.ts — pure plan (segments, co_ven, co_seg, doc sellers, problems) and diff CSV + `assertConfirmedDb`, zones to create, route/frequency changes
  customer-mapping/erp.ts, apply.ts, runs-repo.ts — ERP gateway (pApi* writes), apply/rollback orchestration, SQLite run snapshots; route procs pApiInsertarZona / pApiActualizarRutaCliente / pApiRestaurarRutaCliente
  customer-mapping/dwh.ts  — restate loads (runs the full `INCREMENTAL_LOAD` batch from lib/dwh/incremental-load-sql.ts, same as `dwh:incremental-load` minus recipe-cost snapshots), seller and route/frequency verification against the DWH
  cxc/                     — CxC retenciones: retentions.ts (pure rules: expected 75% of IVA, split, monthsLate, DSO), retention-overview.ts + clientes-rows.ts (pure assembly for /api/dwh/cxc), reconcile.ts; see "CxC retenciones"
  production/              — production planning: calendar, forecast, insights (pure), queries (DWH), build, repo (SQLite), validators, access, view; see "Producción"
  statements/              — AR statement PDF: types.ts, build-statement.ts (pure: sign mapping, USD rate, aging), repo.ts (ERP reads, read-only), render-pdf.ts (pdfkit), generate.ts, batch.ts (CLI loop), access.ts (hasStatementsAccess/requireStatementsAccess); see "Estados de cuenta"
  purchase-prices/         — "Precios de insumos": rules.ts (pure pricing), rates.ts, build.ts (PriceTable), mapping.ts (+ draft.ts), erp-reader.ts, load.ts, workbook.ts, legacy-pool.ts (CLI only); dwh-sync.ts / dwh-reader.ts / dwh-view.ts / stats.ts (the DWH-backed tab); see "Precios de insumos"
  credit-terms/            — csv.ts (reader of data/credit-terms/2026-10.csv), plan.ts (pure), erp.ts (pApi* gateway), apply.ts (apply/rollback), report.ts; see "Credit terms"
  dwh/cutover.ts           — MIGRATION_CUTOVER_DATE (2026-03-28), customerKindInYear(): patrimonio / nuevo derived from Dim_Customer.RegisteredDate, never stored
  clientes/scope.ts, cobertura-sql.ts — Clientes tab: group/route scope (decided by the CURRENT Dim_Customer row) and the cobertura query (last invoice, period activity, route, group, visit frequency)
  clientes/estado.ts       — customer Estado taxonomy: classifyEstado() (nuevo_periodo | retenido | recuperado | enfriado | perdido | sin_ventas), buildBridge(), ESTADO_LABEL; pure
  clientes/estados.ts      — buildEstados(): Estado per customer from the Cobertura rows + the P-1 -> P bridge (no SQL of its own)
  clientes/retention.ts, kpis.ts, grupos.ts, grupo-trend.ts, trayectoria.ts — pure maths of the Clientes sections (Estado x Origen matrix + sales bridge; the five KPI cards; grupo/ruta breakdown from Cobertura rows; by-grupo trend series; chain -> store roll-up)
  clientes/trayectoria-sql.ts, product-url.ts — per-store sales/units/orders query (section=trayectoria); productosScopeQuery(): the Clientes scope as a /api/dwh/productos query
  app/(app)/analitica/lib/clientes-params.ts — useClientesParams(): URL state of the Clientes tab (dim, grupo, ruta, tienda, origen, ver, nivel, lineas, sublineas, q, detalle; defaults omitted); referenceYearOf(); use-dwh-section.ts — stale-while-loading fetch hook with retry
  app/(app)/analitica/components/clientes/ — scope-bar, kpi-strip, trajectory-table, group-table, group-trend-chart, activity-trend-chart, evolution-panel, retention-section, falling-skus + shared segmented-control, data-table (sort buttons/aria-sort, search, CSV export, expandable rows), delta-badge ("sin base", never 0%), estado-badge
  productos/tienda-filter.ts — Productos `tienda` param (parseTienda: `e:<LegalEntityKey>` | `t:<code>`), shared keys-subquery SQL + binding
  productos/matriz.ts, matriz-expected.ts, matriz-queries.ts, matriz-filter.ts — Productos › Matriz (store x product units): row/column trees + roll-up + flags (pure), peer-based expected units (pure), DWH queries + size guard, `vendedor` parsing; productos/queries.ts — category list
  productos/bubble-data.ts — pure bubble-plot points from catalogo rows; productos/normalize-stack.ts — normalizeStack(rows, keys): 100% share view of the trend (zero-total bucket stays zeros)
  app/(app)/analitica/components/productos/customer-accordion.tsx + lib/use-clientes-breakdown.ts — inline per-row customer accordion and its lazy, URL-cached fetch hook (`section=clientes`, lib/productos/customer-breakdown.ts)
  app/(app)/analitica/lib/productos-format.ts — shared pct()/signedPct() for the Productos tab; components/productos/bubble-plot.tsx — units x price bubble plot
  productos/pareto.ts      — classifyPareto(): ABC class per item (A while the cumulative share BEFORE it < 80%, B < 95%, else C; value <= 0 -> C; null -> no class)
  productos/item-filter.ts — Productos filters (lineas, sublineas, grupo, q): parse, SQL fragment for sales/returns, numbered .input() binds, LIKE wildcards escaped
  productos/tienda-filter.ts — `tienda=e:<LegalEntityKey>|t:<code>` parse/SQL/bind
  components/multi-select.tsx — searchable checkbox multi-select (Productos línea/sublínea filters)
  dwh/depth-tier.ts, seller-coverage.ts — line-depth tiers and the per-seller coverage figure shown on Vendedor 360 (moved from the removed Profundidad route)
  analitica-historica/     — Analítica histórica (legacy ERP data, 2020 – feb 2026): window.ts (HIST_START_KEY/HIST_END_KEY, resolveHistRange, previousRange, histPresetRange: ranges and presets anchored to the END of the legacy data, never GETDATE()), sql.ts (histUsdJoin/histReturnsUsdJoin over fact.Fact_ExchangeRate_Legacy, histSalesWhere/histReturnsWhere, histDualSum, escapeLike), params.ts (parseHistParams), kpis.ts, trend.ts, grouped-query.ts, productos-filter.ts, productos-sql.ts; see "Analítica histórica"
  pricing/sweep.ts, sweep-erp.ts, sweep-job.ts — nightly revert of expired special segments; runSweepJob() = sweep + heartbeat + digest
  pricing/xlsx/            — one-workbook pricing import/export: workbook.ts (tab/column contract), scope.ts (Panaderia/Pasteleria/Pizza filter from Dim_Product.LineName), export.ts + customer-rows.ts (build the .xlsx), parse-workbook.ts (pure reader, header checks), import.ts (planWorkbook: dry-run plan over the existing planners), discounts.ts (pure per-customer discount sets, `-N%` maths), discounts-run.ts (special lists/segments, date rules, stale-snapshot warning), apply.ts (applyWorkbook: lists -> promotions -> customers -> discounts, stops at first failing step)
  seguimiento/             — pure helpers for the Seguimiento tab: iso-date.ts, month-pace.ts (monthPace/projectToMonth/resolveReferenceMonth),
                              iso-weeks.ts, grid-status.ts (gridStatus: projected vs goal -> En meta/Cerca/Bajo meta/Sin meta), visit-compliance.ts (visitCompliance/summarizeCompliance; shared with Clientes), quotas.ts (rollUpQuotas), category-mix.ts, aggregate.ts (buildSeguimiento), queries.ts (DWH SQL), targets-repo.ts (seller_targets)

app/api/mapa/              — customer-map API (clientes, ubicacion, rutas, zonas), gated on 'geo'
  app/api/mapa/zonas/      — sales-area writes (POST, [id] PATCH/DELETE); areas are read via /api/mapa/clientes

app/api/statements/        — AR statement API: customers (picker list), [co_cli] (PDF download), gated on 'statements'
app/api/production/       — options, plans, plans/[id], gated on 'production'
app/(app)/produccion/     — setup, customer review, totals/order, seller notices

scripts/export-statements.ts — bun run statements:export --out <folder>, one PDF per customer with net BSD balance > 0

app/api/pricing/           — pricing API (segments, customers, assignments, price-lists, lists/[coPrecio]/rates|export,
                              articles, promotions, health, alert-settings), gated per route (see Pricing below)

migrations/dwh/0045-0047   — CxC retenciones: Dim_Customer.IsRetentionAgent (saCliente.contribu_e), fact.Fact_Invoice_Retention + dwh.Load_Fact_Invoice_Retention, Fact_AR_Snapshot gains Subtotal/VatAmount/ExpectedRetention/RetentionReceived/InvoiceDate
migrations/dwh/0040        — drops the 0039 mapping table/view; Dim_Customer gains RegisteredDate, IsMigrationBatch, VisitFrequency,
                              VisitIntervalDays (computed 7/15/30), ErpSegmentCode; adds dim.Dim_Zone and dim.Dim_Segment (mirrors of saZona/saSegmento)
migrations/mssql/0016      — customer mapping procs: pApiInsertarSegmento (insert segment), pApiActualizarSegmentoCliente (update customer segment),
                              pApiCorregirVendedorDocumento (initial version, superseded by 0017)
migrations/mssql/0017      — supersedes pApiCorregirVendedorDocumento (FACT mirrors its ledger row guarded by customer, DEV header only, no credit-note ledger writes)
                              and adds pApiRestaurarVendedorCliente (restore customer seller on rollback, accepts inactive sellers)
migrations/mssql/0018      — route procs: pApiInsertarZona (CCSnnn zone, idempotent), pApiActualizarRutaCliente (co_zon + frecu_vist, enum-checked),
                              pApiRestaurarRutaCliente (rollback only: accepts NULL/free-text frecu_vist)
migrations/mssql/0019      — credit terms: 35-day term (000015), pApiActualizarCondicionPagoCliente, pApiCorregirVencimientosFacturasCliente,
                              pApiRestaurar* (audit tables __exporter_credit_term_*_fixes keyed by run_id)
migrations/mssql/0020      — pApiCrearAjusteInventario auto-fill cost now comes only from the latest COMP/PROV purchase layer (ties -> lowest rengNum, so a
                              purchase's tiny rengNum-2 extra line is never picked); AJUS/DCLI layers are never a cost source (they propagated the 0002 doubling bug)
migrations/mssql/0021      — pApiCorregirCostoCapaAjuste / pApiRestaurarCostoCapasAjuste + __exporter_ajuste_cost_fixes (run_id audit): fix `costo` of OPEN AJUS layers only
scripts/repair-ajuste-costs.ts — bun run ajuste-costs:repair (dry-run default; --apply --confirm-db <DB_NAME>; --rollback <runId>; --min-ratio, default 1.5); pure rule in lib/inventory/ajuste-cost-repair.ts
migrations/dwh/            — numbered .sql files for DWH_AlimentosNY (dim/fact schema +
                              Load_*/Snapshot_* procs); see migrations/dwh/README.md
migrations/mssql/           — numbered .sql files installing app-specific ERP stored procedures
                              (e.g. pApiCrearAjusteInventario for inventory adjustments,
                              pApiActualizarUbicacionCliente for customer location; 0010-0014 are the pricing
                              procs: pApiActualizarTipoCliente, pApiInsertar/ActualizarPrecioArticulo, pApiTipoPrecio,
                              plus the RAISERROR-return and end-of-day `hasta` fixes)
migrations/sqlite/          — drizzle-kit migrations; 0008-0012 add the pricing_* tables (segment/list meta, audit log,
                              promotions + items + customers, sweep runs, alert log/settings)
scripts/migrate-dwh.ts     — runs migrations/dwh/ in order, tracked in dwh.__dwh_migrations
scripts/migrate-mssql.ts    — runs migrations/mssql/ in order, against the ERP database
scripts/migrate.ts          — runs migrations/sqlite/ (SQLite)
scripts/geocode-customers.ts — bun run geocode:customers (dry-run by default)
scripts/sweep-promotions.ts  — bun run pricing:sweep-promotions, nightly Task Scheduler job (INSTRUCTIONS.md Step 10)
scripts/pricing-export-xlsx.ts — bun run pricing:export-xlsx [-- --out <path>], writes data/pricing-lists/precios-actuales.xlsx (never overwrites)
scripts/pricing-import-xlsx.ts — bun run pricing:import-xlsx -- --file <path> [--step lists|promotions|customers|discounts|all] [--apply --confirm-db <DB_NAME>]
content/help/pricing-*.md    — in-app help pages for the pricing tabs (segmentos, listas, promociones, vencimientos);
                              slugs are allowlisted in app/api/help/[page]/route.ts

app/(app)/
  analitica/                — sales/returns/collections dashboard, gated on the 'dwh' module
    tabs/tab-resumen.tsx + components/resumen/ — Resumen tab (ventas-strip, clientes-cards, cxc-cards, sales-returns-chart, stat-card)
    tabs/tab-prospecto.tsx + components/prospecto/ — Perfil de prospecto tab (result-panel, client-only pin-picker loaded with next/dynamic ssr:false)
    tabs/tab-seguimiento.tsx + components/seguimiento/ — Seguimiento tab (seller-grid, weekly-matrix, history-chart, status-badge, excluded-section, root-views customer list, visuals MonthPaceStrip)
    lib/tab-keys.ts — tab registry (TAB_KEYS/TAB_LABELS/resolveActiveTab); an unknown or retired ?tab= resolves to Resumen
    lib/productos-params.ts — useProductosParams(): Productos nivel/metric/filters synced to the URL (defaults omitted, other params kept)
    tabs/tab-productos.tsx + components/productos/ — Productos tab: control-bar (sticky nivel/metric/filters), master-table + pareto-badge; components/productos/matriz/ (matriz-view panel, matriz-table, matriz-cell) + lib/matriz-params.ts, matriz-csv.ts, use-section.ts — Productos Matriz view
    lib/returns-basis.ts — global returns-basis selector state (`returnsBasis=devolucion|factura`, default devolucion), used by Resumen/Ventas/Devoluciones
    components/returns-basis-selector.tsx — the Devoluciones basis selector shown on Resumen, Ventas and Devoluciones
  inventario/                — stock/adjustments module, gated on the 'inventory' module
  mapa/                      — customer map, gated on the 'geo' module
  pricing/                   — tabs: Segmentos, Listas, Promociones, Vencimientos; gated on 'pricing_view'/'pricing_edit'
  estados-de-cuenta/         — customer picker + PDF download, gated on the 'statements' module
  recetas/                   — recipe management + live FIFO product costing, gated on the 'recipes' module
  admin/users/                — user + per-user module-grant management (admin only)
  admin/config-inventario/    — inventory module settings (admin only)
  reports/ventas, reports/compras, reports/retenciones, reports/cxc-pendientes — ERP report exports (no module gate, all authenticated users)

app/api/
  dwh/resumen/                — Resumen API: kpis (ventas, devoluciones, neto, clientes total/activos/nuevos, CxC opening/billed/collected/receivable), monthlyTrend, gated on 'dwh'
  recetas/recipes/            — recipe CRUD + GET .../[id]/cost (live cost computation)
  dwh/seguimiento/            — Seguimiento API (kind=vendedor|ruta|grupo, sections lines/excluded), gated on 'dwh'
  dwh/prospecto/              — Perfil de prospecto API (default result, section=options|suggest), gated on 'dwh'; pure logic in lib/prospect/
```

**No `middleware.ts`** — there is no Edge Runtime request guard in this
app. Every route (page or API) must check auth/role/module access
independently; there is no shared enforcement layer to fall back on.
Server Components use `getSession()`; API Route Handlers use
`getSessionFromRequest(request)` instead (see Auth Flow Summary below).

## Analytics submodule (`analytics/`)

Python/Jupyter BI notebooks live in a separate repo, `new-york-venezuela/analytics`, mounted here as a git submodule
(`git submodule update --init analytics`). They are **read-only** against the DWH (read-only login plus a SELECT-only guard in
`analytics/src/pp_analytics/guard.py`). Every ETL, migration or schema change belongs in THIS repo (`migrations/dwh/`); the notebooks
only query what the DWH already holds. Setup and conventions: `analytics/INSTRUCTIONS.md`, `analytics/AGENTS.md`. After committing
inside the submodule, bump the pointer here (`git add analytics`).

## Module-Based Permissions

Beyond `role` (`'user' | 'admin'`), individual features are gated by a
**module grant** stored in the `user_modules` SQLite table
(`lib/db/schema.ts`): one row per `(userId, module)` pair. Modules today: `'inventory'`, `'dwh'`
(gates `/analitica`), `'recipes'` (gates `/recetas`), `'statements'` (gates `/estados-de-cuenta`; `lib/statements/access.ts`), `'production'` (gates `/produccion`; `lib/production/access.ts`), `'geo'` (gates `/mapa`; `lib/geo/access.ts` exports
`hasGeoAccess`, `requireGeoAccess`), plus `'pricing_view'`/`'pricing_edit'`
(see `lib/pricing/access.ts`). Pricing semantics: `pricing_view` is enough for GETs, `pricing_edit` is
required for every write (edit implies view, admins have both); the email alert settings are admin-only.
Each pricing route calls `requirePricingAccess(request, 'view' | 'edit')` or, for
`/api/pricing/alert-settings`, `requirePricingAdmin(request)` itself.

Each module has its own `has<X>Access()` helper (`lib/inventory/access.ts`,
`lib/dwh/access.ts`) with an identical shape:

```typescript
export async function hasDwhAccess(
  db: BunSQLiteDatabase<typeof schema>,
  userId: string,
  role: 'user' | 'admin',
): Promise<boolean> {
  if (role === 'admin') return true;   // admins bypass every module gate
  // ...query user_modules for (userId, 'dwh')
}
```

`getSessionFromRequest()` (despite living in `lib/inventory/access.ts`) is
shared by every module — it's not inventory-specific, just historically
placed there first.

**Adding a new module**: add the module name to the `module` enum in
`lib/db/schema.ts` (SQLite `text` column, no `CHECK` constraint — this is a
TypeScript-only enum, so no migration is needed to add a new value), add it
to `VALID_MODULES` in `app/api/admin/users/[id]/modules/route.ts`, write a
`has<X>Access()` helper mirroring the two above, gate the page's server
component and every corresponding API route with it, and add a checkbox
column to `app/(app)/admin/users/users-client.tsx` (generalize
`handleToggleModule(user, moduleName)`, already parameterized for this).

**Every gate is enforced twice, independently — page and API**: a page
redirects on denial (`redirect('/reports/ventas')`); the API route it calls
also checks and returns `403` on its own. Never rely on the page-level
check alone — someone can call the API directly.

## Database Quirk: Spanish Collation (ERP only)

The SQL Server ERP uses `Modern_Spanish_CI_AS` collation, while the DWH
database uses the SQL Server default (`SQL_Latin1_General_CP1_CI_AS`). This
means:
- String comparisons on the ERP are **case-insensitive** by default;
  characters like Á, É, Ñ, Ü sort correctly
- The `BETWEEN` operator on ERP date columns works as expected
- **Any query that joins ERP tables against DWH tables** (i.e. every
  `Load_*` procedure in `migrations/dwh/`, and nowhere in `app/`) must add
  `COLLATE SQL_Latin1_General_CP1_CI_AS` to the ERP-sourced side of the
  comparison, or SQL Server throws a collation-conflict error. App code
  never does this join directly — it's isolated inside the DWH load
  procedures — but keep it in mind if you ever add an ERP-to-DWH query
  anywhere in `app/`.
- Column aliases in ERP views may use Spanish characters — the `label`
  field in `ColumnDef` should match the intended display name, not the SQL
  alias

The CSV builder (`lib/csv.ts`) prepends a UTF-8 BOM (`﻿`) so Excel
on Spanish Windows auto-detects the encoding without the Import Wizard.

## AR reports (`/reports/retenciones`, `/reports/cxc-pendientes`)

Two read-only ERP snapshot reports (query-type, `lib/reports/queries/`, no module gate). Population: open documents only (`saldo <> 0`, not
`anulado`); Retenciones = FACT / N/CR / N/DB of customers with `saCliente.contrib = 1`, Facturas pendientes = open FACT. Seller falls back
from the document's `co_ven` to the customer's. Customer type is `saCliente.co_seg` (`saSegmento.seg_des`). They are as-of-today snapshots; the
date range is an optional filter on the issue date and is ignored when blank. No sign flip: values are shown as stored (N/CR rows keep raw
positive values plus the tipo doc column). The 75 % column is `IVA total x 0.75`, a plain calculation; customers that withhold 100 % are not
distinguished (known limitation). A document with no line rows shows blank base/exento/IVA, never 0. **PROVISIONAL**: `EXEMPT_TIPO_IMP`
(`lib/reports/tax-buckets.ts`) and the line-base expression (`lineBaseExpr` in `lib/reports/queries/cxc-pendientes-query.ts`) are unverified
until reconciled against the live ERP with `bun run test:ar-reports-erp` (read-only, excluded from `test`/`test:unit`); if it fails, fix the
expression, not the tolerance. Known limitations: in Retenciones, N/CR rows show the stored positive IVA and 75 %, so summing those columns mixes credit-note IVA; filter by `Tipo de documento` first. A partly paid document with a retention already registered still shows its full 75 % as pending, because the report is driven by `saldo <> 0`. Spec: `docs/superpowers/specs/2026-11-15-ar-reports-design.md`.

## Adding a New Report (ERP, live-query)

1. Create `lib/reports/<name>.ts`:
   ```typescript
   import type { ReportConfig } from './registry';
   export const NAME_CONFIG: ReportConfig = {
     id:         '<name>',
     label:      'Display Name',
     queryType:  'view',        // or 'procedure'
     sourceName: 'v_view_name', // SQL view or SP name
     dateColumn: 'fecha',       // column used in WHERE clause (views only)
     columns: [
       { key: 'col_alias', label: 'Spanish Label', defaultVisible: true, defaultOrder: 0 },
       // alwaysVisible: true — column cannot be toggled off
     ],
   };
   ```

2. Add to `lib/reports/registry.ts`:
   ```typescript
   import { NAME_CONFIG } from './name';
   export const REPORTS = { ..., name: NAME_CONFIG };
   ```

3. Add nav link in `components/sidebar.tsx` (`NAV_REPORTS` array).

4. Create page: `app/(app)/reports/<name>/page.tsx` (copy from ventas).

No changes needed to API routes — they use `REPORTS[reportId]` dynamically.
This pattern is for **live ERP queries only** — it has nothing to do with
the DWH/analytics dashboard below.

## Adding a New Chart to the Analytics Dashboard (DWH)

The dashboard (`app/(app)/analitica/`) does not use the `ReportConfig`
pattern above — it queries `DWH_AlimentosNY` (`dim.*`/`fact.*` tables)
directly through a single API route.

1. Add a query to `app/api/dwh/dashboard/route.ts` using `getDwhPool()`
   from `lib/db/dwh-mssql.ts`. Query pre-aggregated `dim.*`/`fact.*` tables
   only — no ERP tables, no collation handling needed (already done at DWH
   load time).
2. Extend the JSON response shape and the matching TypeScript interface in
   `app/(app)/analitica/analitica-client.tsx`.
3. Add a chart with Recharts (`ResponsiveContainer` wrapping `BarChart` /
   `ComposedChart` / etc.) — follow the existing `KpiCard`/`ChartCard`
   layout helpers already in that file rather than inventing new markup.
4. If the new metric needs a fact table that doesn't exist yet, that's a
   `migrations/dwh/` change, not an `app/` change — see
   `migrations/dwh/README.md` first, especially "Incremental watermark
   strategy" if the source is a Profit Plus detail table (these often lack
   a `validador` rowversion column; check before assuming one exists).

Both the page and the API route are gated by `hasDwhAccess()` — see
"Module-Based Permissions" above.

## Recipes / Product Costing (FIFO)

`/recetas` lets a user define a recipe (bill of materials) for a finished
product and see its live manufacturing cost in USD. Full research and
design rationale: `docs/superpowers/specs/2026-09-19-product-cost-recipe-fifo-design.md`.

**Why this isn't built on Profit Plus's native `saArtCompuesto*` tables**:
that BOM feature exists in the ERP schema but is verified unused (0 rows,
live, in every one of `saArtCompuesto`/`saArtCompuestoReng`/
`saArtCompuestoGen`/`saArtCompuestoGenReng`). Its only real *use* mechanism,
`saArtCompuestoGen`, is a production-run document — executing it actually
consumes raw-material stock and posts a costeo entry, which is a much
bigger commitment than "show me a cost." Recipes therefore live entirely
in this app's own SQLite tables (`recipes`, `recipe_lines` in
`lib/db/schema.ts`); the Profit Plus side of this feature is **read-only**,
same discipline as everywhere else in this app — nothing here writes to
`saArtCompuesto*` or moves ERP stock.

**Data model**: a `recipe` has one `co_art` (the finished-good article it
produces) and many `recipe_lines`. Each line is either:
- `lineType: 'erp_article'` — references a live Profit Plus `co_art`
  (typically a raw material); its cost is computed from real FIFO layers.
- `lineType: 'manual'` — for ingredients Profit Plus never tracks (e.g.
  water from the utility service, not purchased/inventoried) — the user
  sets a fixed `manualUnitCostUsd` directly, defaulting to `0` until they do.

**FIFO cost algorithm** (`lib/costing/`, pure + read-only, no caching —
every request recomputes from current ERP state, which is what makes it
"live"):
1. `erp-layers.ts` pulls `saCostoHistoricoEntrada` rows for the article
   (joined via `saArticulo.rowguid`, **not** `co_art` — that table has no
   `co_art` column), oldest-first, pre-filtered to `cantidad - cantidad_usada > 0` **and `costo > 0`**: a zero-cost layer (stock added by an
   adjustment with no cost reference) is skipped so it reads as "Sin datos", never as free stock.
2. `fifo.ts`'s `computeFifoCost(layers, quantity)` walks those layers
   oldest→newest, consuming from each until the recipe line's quantity is
   covered — correctly spanning multiple layers when one alone isn't
   enough. If total remaining stock is less than needed, the shortfall is
   priced at the most recent layer's cost and the result is marked
   `estimated: true`. If there are **zero** layers ever (no purchase
   history), the result is `hasData: false` — never silently `0`.
3. `currency.ts`'s `getUsdRateAsOf()` converts the BSD total to USD via
   `saTasa` (`co_mone='USD'`, closest rate on or before the as-of date).
   **The ERP's base currency is `BSD`** (`par_emp.g_moneda`) — a stale
   knowledge-base doc once claimed it was `'BS'`, a legacy currency code
   left over from Venezuela's redenominations; don't trust that without
   re-checking `par_emp.g_moneda` live if it ever matters again.
4. `product-cost.ts`'s `computeProductCost()` sums all lines (ERP + manual)
   into one `ProductCostResult`.

**UX invariants — preserve these in any future change to this module**:
- **Always USD, never raw BSD.** Every cost figure shown to the user must
  already be converted; nothing in `recetas/` should render a bare `costo`
  value from `saCostoHistoricoEntrada`.
- **`costUsd: null` must render as "no data" (e.g. "Sin datos"), never as
  `$0.00`.** A missing-data line silently showing zero would understate
  the recipe's true cost without any indication something's wrong — this
  is the single most important invariant in this module, since the whole
  point of the feature is a trustworthy cost number.
- **`estimated: true` must be visibly flagged per line**, and the overall
  `incomplete: true` result must show a clear warning at the top of the
  cost panel — a recipe with any incomplete/estimated ingredient is not
  fully reliable and the UI must say so, not just compute a quiet best-effort number.
- **Manual (non-ERP) ingredient lines must always be editable**, with
  their USD cost visible and changeable inline — they exist specifically
  because Profit Plus can't supply that number, so the UI is the only
  place it can come from.

**Adding an ingredient-selection UI element**: reuse `/api/inventory/items`
(the same live-ERP article search the Inventory module's ajustes/articulos
pages already use) rather than building a second article picker.

**DWH consumer**: `scripts/dwh-recipe-cost-load.ts` reads active recipes
from here and feeds `computeProductCost()`'s `rawMaterialCostUsd` into
`DWH_AlimentosNY`'s `fact.Fact_Sales.UnitCost`/`COGSAmount`/
`GrossProfitAmount` (via `stg.RecipeCostSnapshot`, see
`migrations/dwh/0037`/`0038` and `docs/DATA_WAREHOUSE_GUIDE.md`'s Cost Data
Gap section). Any future change to `computeProductCost`'s return shape or
the "Sin datos means null, not $0" invariant must be reflected there too —
the DWH pipeline reuses this exact function and depends on `null` staying
`null` all the way through to `CostSourceFlag = 'NO_COST_DATA'`.

## Seguimiento (Analítica tab)

A monthly scorecard per seller, route or customer group (`GET /api/dwh/seguimiento`, `lib/seguimiento/`).
The reference month is the month the selected date range ends in (`resolveReferenceMonth`; "30 días"/"12 meses"
use the current month), measured through yesterday (today's invoices are not loaded yet). Customers are attributed by the CURRENT `Dim_Customer` row
(`IsCurrent = 1`) looked up by `CustomerCode`, so old invoices follow the customer; inactive customers are not
assigned. A customer is active in a week when an assigned customer has an invoice in that ISO week. Activation counts the full Monday-Sunday week, even days outside the month, while amounts are clipped to the month (so the month's "Clientes activos" can include a customer whose only invoice that week fell in the adjacent month). The month
projection excludes weekends and Venezuelan national holidays (`isWorkingDay` in `lib/seguimiento/month-pace.ts`, calendar in `lib/seguimiento/ve-holidays.json`, 2026-2027, LOT art. 184 only: no Sudeban bank-only days; add decreed extra days there, and extend it before 2028). Goals (sales USD, units, weekly visits, new customers) come from `seller_targets` and exist per seller and in the Total row only; route/group roots carry no goals (a seller's goal covers their whole portfolio), they show sales, units and projections. `queries.ts` also returns per-customer returns and per-customer x ISO-week amounts (clipped to the month) and a 12-month history (`section=history`, optional `rootValue`). The tab is a grid (`components/seguimiento/seller-grid.tsx`, one row per root + Total: brutas with status, devoluciones + rate, netas, units `sold / goal`, current-week active customers, nuevos, avg price, projection); status comes from `lib/seguimiento/grid-status.ts` (projected brutas vs goal, icon + label, never colour alone; no goal = "Sin meta", never red; route/group rows carry none). The sales projection, goal status and goal attainment follow a Netas | Brutas toggle (default Netas; `lib/seguimiento/basis.ts`, `salesProjection`): net = brutas - devoluciones (devolución date), projected linearly with the same working-day pace (`projectedNet*` fields; null USD stays null = "Sin datos"). The same toggle drives units (net units = units - returnUnits, projection, unit goal status/attainment), the Estimado block and Categorías table of the weekly matrix (per-line returns come from `MixSegment.returns`), the KPI cards and the seller profile's "Ventas del mes"/units cards (`salesActual`, `unitsView`); the weekly matrix's real block always shows brutas, devoluciones and netas. Status thresholds: >=100% En meta, >=85% Cerca, else Bajo meta. The month-pace strip (working days elapsed) lives here, not on Resumen. Selecting a row of any kind opens its detail: `weekly-matrix.tsx` (Sem 1..5 + Total, brutas/devoluciones/netas in USD/Bs and units per week, future weeks blank, then Estimado = projected units and USD vs goal, and categories), Clientes nuevos, and the customer list with weekly activation and invoice lines; sellers add "Ver perfil" and "Editar metas". A 12-month brutas bar + units line chart (`history-chart.tsx`, follows the selected root or the Total) sits under the detail. Two goal KPI cards sit above the grid (`goal-kpi-card.tsx`): Ventas brutas (`QuotaBar`) and Unidades vendidas (`UnitsBar`), each for the Total row with projection vs goal and, when chain consignment exists, "Con consignación" and its projection as notes. There is no Tabla/Tarjetas toggle. Consignment-root customer
codes are excluded via `app/api/dwh/lib/consignment.ts` and listed separately. `VisitIntervalDays` NULL means the
customer is never overdue ("Sin frecuencia"). The month-to-month chart (`section=history`, `fetchHistory`) stacks
each month's brutas by product line: `HistoryPoint.byLine` (sales grouped by month x `Dim_Product.LineName`; the
month's `sales`/`units` are the sum of its lines, returns stay month-level). Pure shaping in
`lib/seguimiento/history-stack.ts`: visible lines = `historyCategories` over the 12 months (top 6 by 12-month USD total, each invoice converted at its own date's rate, independent of the currency toggle; lines with no USD rank last by Bs; the Categorías block keeps `chooseVisibleLines`, ranked by Bs; null/blank
line -> "Otros"); per month biggest at the base, ties by name, "Otros" always on top. Recharts stacks in a fixed
series order, so `history-chart.tsx` uses positional slots with a per-month `Cell` fill; each category has a colour
plus a texture pattern, and an sr-only table carries the values (null USD = "—", never 0).

## Prospect profile (Analítica tab)

"Perfil de prospecto" estimates a new store's weekly units and the store's weekly benefit from peers of the same store type (`Dim_Segment`) on the same route (fallback: 2 nearest routes, then the whole type; minimum 5 peers), over the last 12 complete ISO weeks (the global date range and currency do not apply). Benefit takes the margin as a share of the store's shelf price (`shelf = cost / (1 - m)`); missing USD cost is `null` = "Sin datos", never `$0`, and `benefit: null` with peers is "Sin datos de costo". Read-only, nothing is stored. **ERP exception**: `/api/dwh/prospecto` reads ERP `saCliente.campo1` coordinates only, via `fetchErpCustomers` (same helper as `/mapa`), merged in TypeScript by customer code, never joined in SQL; `section=options` does not touch the ERP, and if the ERP read fails the route degrades (no coordinates: `section=suggest` returns `{ route: null }`, peers ordered by units, error logged and captured, response stays 200). With no pin the nearest-routes tier starts from the chosen route's centroid over all located customers of any type. Spec: `docs/superpowers/specs/2026-11-08-prospect-profile-design.md`.

## Analítica tabs (consolidated)

Tabs, in order: Resumen (ventas strip brutas/devoluciones/neto with units, clientes and average price; Clientes cards total/activos/nuevos; Cuentas por cobrar cards saldo inicial + facturación - cobros = pendiente, with `receivable` the real balance of the latest AR snapshot on or before the range end and `receivableOpening` the latest on or before the day before the range starts, labelled with its own date (`openingSnapshotKey`); stacked netas + devoluciones chart with the return-rate line; no month-pace strip, no top-N blocks; one consignment basis per card, stated on the card: the three Ventas cards INCLUDE consignment in amounts, units, clientes (distinct customer codes) and price, matching the chart, the Ventas tab and + Facturación, while the Clientes cards EXCLUDE consignment roots like Seguimiento, with Activos = `activeCustomerCodes`, a subset of Total), Seguimiento, Ventas, Devoluciones, CXC y Cobranzas, Clientes, Productos, Finanzas, Multimoneda, Compras. The registry is `app/(app)/analitica/lib/tab-keys.ts`; `?tab=vendedores|profundidad|matriz-vendedor|cadencia` (removed) open Resumen.
- **Clientes** (redesign, spec `docs/superpowers/specs/2026-11-20-clientes-tab-redesign-design.md`, plan `docs/superpowers/plans/2026-11-20-clientes-tab-redesign.md`): executive-first, every control in the URL (`lib/clientes-params.ts`; period, currency and granularity stay in the global header). Order: sticky **scope bar** (Casa matriz | Tienda `dim`, Grupo, Ruta, Origen with "Año de referencia", "Limpiar filtros"); **Q1 ¿Cómo evolucionan las ventas?** (five KPI cards from `lib/clientes/kpis.ts`, each with window tag and basis; "Ver por" Total = clientes activos/abandono per bucket on the shared granularity rules, Grupo = sales stacked by grupo via `section=trendGrupo`; there is deliberately NO product-sales view in this tab, that is Productos); **Q2** chain -> store trajectory (`section=trayectoria`, sales brutas; selecting a row sets `tienda=e:<key>|t:<code>`); every Q2 row (casa matriz, one-store chain or store) opens an **Evolución** panel (`components/clientes/evolution-panel.tsx`): the customer's product trend from `/api/dwh/productos?section=porLineaMes&tienda=<filterKey>`, toggles Línea | SKU, Líneas | Barras, Ventas | Unidades (active currency; unknown USD = gap in the chart, "—" in the table) and a table alternative, fetched only while the row is open, a multi-store chain also lists its stores below; **Q3** Grupo | Ruta table ranked by change (ignores its own dimension's filter); **Q4 ¿Se mantiene la base?** (customer and sales bridges, Estado x Origen table, actionable list, "SKUs en caída" linking into Productos); collapsed **Detalle operativo** (Cobertura + Pareto). **Two axes**: *Origen* = `customerKindInYear` for the year the range ends in (patrimonio = registered before Jan 1 of Y or on 2026-03-28; nuevo = registered in Y); *Estado en el período* (`lib/clientes/estado.ts`) against the previous equal period: nuevo_periodo (first invoice ever in P), retenido (P and P-1), recuperado (P, not P-1, earlier history), enfriado (P-1, not P), perdido (enfriado and silent > 3 visit windows, measured from the last invoice to min(today, period end); no visit frequency never reaches perdido), sin_ventas. **Origen** (`origen` in the URL) scopes every customer-based request server-side (`/api/dwh/clientes` sections default, trend, trendGrupo, trayectoria, churned via `customerScope(scope, alias, parseOrigenScope(sp))`: the CURRENT row's `IsMigrationBatch`/`RegisteredDate` against the year the range ends in, same rule as `customerKindInYear`) and client-side the Estados, the grupo/ruta table, Cobertura and the Activos / Perdidos y enfriados cards; it does NOT change the Patrimonio retenido and Nuevos que se quedan cards (one origen by definition), the per-row Evolución panels, or "SKUs en caída" (Productos route has no origen filter). Estados, the grupo/ruta table and the KPI cards are derived client-side from ONE shared `/api/dwh/clientes/cobertura?includeInactive=0` response (also handed to `CoberturaClientes` via `shared`), so they always reconcile with the Cobertura table; that population excludes inactive customers and does NOT exclude consignment roots; Estado `perdido` and its reason date use `lastSaleAtPeriodEndKey` (own last invoice on or before the range end), never the all-time `lastSaleDateKey`. The Ventas card and the trajectory (`section=trayectoria`) sum every customer with sales, including inactive ones, so they can exceed the Q3 / Estados figures; the card and Q3 say so. The old kind panels, new-customer funnel and "Perdidos" table are gone (`section=churned` is still served but unused). Known limits: the trajectory shows ventas brutas, so a store with only returns does not appear; USD/mes in Cobertura is labelled "siempre USD" (it does not follow the currency toggle). *Constancia* = how many of the customer's last 3 visit windows (N = 7/15/30 days, ending today) have an invoice: 3 = constante, 1-2 = irregular, 0 = perdido; registered < 3N days ago = en observación; no frequency = sin frecuencia. `/api/dwh/productos` also accepts `ruta` (customer's current route) for this view.
- **Productos**: a sticky control bar (`components/productos/control-bar.tsx`) holds `nivel` (linea|sublinea|sku; SKU = every SKU with sales, no forced drill), `metric` (ventas|unidades: default sort and highlighted column only) and the filters tienda, categoria, lineas, sublineas, grupo (customer's CURRENT `ErpSegmentCode`) and q (SKU code or name), all in the URL (`lib/productos-params.ts`, defaults omitted). The tienda filter is `tienda=e:<LegalEntityKey>|t:<code>` (entity = casa matriz aggregate across all its stores, membership by current rows; the picker groups "Casas matriz"/"Tiendas"). One master table (`components/productos/master-table.tsx`) fed by `GET /api/dwh/productos?section=catalogo` (one grouped sales + one grouped returns query, no TOP cap, filters on both sides): identity (+ `Línea › Sublínea` pills at SKU level), Pareto, net + % of total, gross with returns in red, return rate, units, units/month, avg realised price (gross ÷ units), reach. **Pareto** ranks items by net sales in the active currency over the whole filtered set: A while the cumulative share BEFORE the item is < 80%, B while < 95%, else C; net <= 0 -> C; null (no USD) -> no class ("—"). **Reach** = `X clientes · Y tiendas`: clientes = distinct legal entities (through the customer's current row), tiendas = distinct customer codes. **Return rate** = returns ÷ gross (Bs, devolución date, USD at the original factura's rate), neutral up to and including 4%, amber above `RETURN_RATE_WARN` (0.04), red above `RETURN_RATE_ALERT` (0.08). Null USD renders "Sin datos". `?filtros=1` lists líneas, sublíneas and grupos. `CategoryName` (Fresco/Congelado) is a filter, not a level; the old product x customer-group share matrix (`section=grupos`) is removed (a request for it is a 400; the Matriz view replaces it); the stacked units trend (`section=porLineaMes`) also follows `nivel` and the bar's filters: series = the item at the nivel (línea, `Línea › Sublínea`, SKU named by product, code in `seriesMeta`), top 10 by units + "Otras"; clicking a segment drills down via `trendClickPatch` (línea -> its sublíneas, sublínea -> its SKUs, SKU -> `q=<code>`, "Otras" no-op). The old drill table, breadcrumb, Profundidad table (`DepthTable`) and the default-drill / `section=profundidad` API branches are removed (a request without a known section is a 400). **Phase 2**: `catalogo` rows also carry `prevNet` (net sales of the previous equal period, `null` = no data) and `trendPct` (net vs prevNet; null when there is no prior base, never 0), shown as the master table's Δ column; `components/productos/bubble-plot.tsx` (points from `lib/productos/bubble-data.ts`; click scrolls to/highlights the table row) plots rows from the same catalogo data; the trend card has a local (not URL) `Absoluto | 100 %` toggle using `normalizeStack` (Y axis in %, tooltip keeps real units and amounts); the group-share matrix was removed in favour of the Matriz view. Shared `pct`/`signedPct` live in `app/(app)/analitica/lib/productos-format.ts`. Spec: `docs/superpowers/specs/2026-11-16-productos-phase2-design.md`.
**Phase 3 (customer accordion)**: each master-table row has a chevron button (`aria-expanded`/`aria-controls`; clicking the row toggles too, several rows can be open) that expands a full-width row with `components/productos/customer-accordion.tsx`, fed by `GET /api/dwh/productos?section=clientes&nivel&key=...` (same item filters, range and currency as catalogo; response `ProductoClientesResponse`, rows `ClienteRow`). The panel is mounted only while open, so only open rows fetch: `useClientesBreakdown(url)` caches successful responses per URL in a module Map (re-expanding is instant, errors are not cached) and aborts in-flight requests on unmount/URL change. Expansion state is tied to `catalogoUrl`, so a change of nivel, filters, range, currency or tienda clears it; the bubble plot's click expands, highlights and scrolls to the row. The callout reads "Los 3 principales clientes concentran X % ..." (hidden when `top3SharePct` is null); pills Todos / Alta devolución (`highReturn`, above `RETURN_RATE_WARN`) / Vencido / en riesgo (`overdue === true`). **Overdue rule** (`lib/productos/customer-breakdown.ts`): over the last `OVERDUE_LOOKBACK_MONTHS` (12) months, fewer than `OVERDUE_MIN_ORDERS` (3) order days -> `overdue: null` ("Sin historial"); otherwise overdue when days since the last order exceed `OVERDUE_FACTOR` (2) x the average gap. `returnWarn` = the customer's return rate above `RETURN_WARN_MULTIPLE` (2) x the item's own rate. Customers with only returns in the period are listed and can have NEGATIVE net and NEGATIVE `sharePct`, shown signed as is (no clamp); null USD = "Sin datos", never $0. Spec: `docs/superpowers/specs/2026-11-16-productos-phase3-design.md`.

Spec: `docs/superpowers/specs/2026-11-16-productos-master-table-design.md`.
- **Productos › Matriz** (`vista=matriz`; spec `docs/superpowers/specs/2026-12-04-productos-matriz-tienda-producto-design.md`): stores x products in **units** (gross, `Fact_Sales.QuantitySold`), `GET /api/dwh/productos?section=matriz` returns sparse Tienda x SKU cells plus server-computed `expected`; the browser (`lib/productos/matriz.ts`) builds the Segmento -> Cliente (casa matriz) -> Tienda row tree and the Línea -> Sublínea -> SKU column tree and rolls units up (a casa matriz with stores in two segmentos appears under both). Only Tienda x SKU cells are judged: `expected(S, K) = totalUnits(S) x median over peers of units(P, K) / totalUnits(P)`, peers = other active, non-consignment stores with a segmento, same segmento AND route (>= `MIN_PEERS` 5), else same segmento, else `null` ("Sin datos"); flagged when units < `GAP_THRESHOLD` 0.5 x expected and expected >= `MIN_EXPECTED_UNITS` 1 (`✕ sin compras` at 0 units). Peers, store totals and the median ignore the seller/ruta/segmento/línea/tienda filters, so filtering never changes `expected`. Columns = SKUs sold by ANY store (product filters only); `vendedor` = the customer's CURRENT seller (`Dim_SalesRep` via `DefaultSalesRepCode`), shown under customer and store names. Over `MAX_MATRIX_CELLS` the API answers 422 `{ code: 'too_large', stores, skus }` (constant is a placeholder: tune on production data). URL: `vista`, `mfilas`, `mcols`, `vendedor`, `ruta`, `bajo` (only valid for Tienda x SKU).
- **Histórico 2025** no longer exists as a tab: `?tab=historico` redirects to `/analitica-historica` (see "Analítica histórica").
- `visit_cadence_targets` (SQLite) is deprecated and unused (kept on purpose, see `lib/db/schema.ts`).
- Vendedor 360's `coverage` comes from `lib/dwh/seller-coverage.ts` (pooled over all legal entities, no CADENA/INDEPENDIENTES split).
- **Seller profile** (`tabs/seller-profile.tsx`, opened from Seguimiento): a verdict scorecard (status chips, rules in `lib/seguimiento/seller-verdict.ts`) for the month the range ends in, built from the same `GET /api/dwh/seguimiento?kind=vendedor` root as the Seguimiento tab (customer's CURRENT seller, so figures match it; consignment shown as "Con consignación"). `GET /api/dwh/vendedor-360` still feeds only the detail sections (Cobranza, Devoluciones, Recuperados, Profundidad), requested for the scorecard's MONTH (`dateRange=month:YYYY-MM`), never the raw range (Cobranza is the latest balance snapshot); its Activación/Cuota/Nuevos sections are no longer rendered. The profile also has "Clientes sin facturar en su período" (`components/seguimiento/unbilled-section.tsx`, rule in `lib/seguimiento/unbilled.ts`): customers with a visit frequency and no invoice within it (same rule as Visitas vencidas), cards on screen and a compact table in "Imprimir / PDF"; the full Clientes list also prints as a table (`customers-print-table.tsx`). A "Clientes nuevos" section lists the customers behind the Nuevos clientes card (`SeguimientoCustomer.isNew` / `registeredDate`, `new-customers-section.tsx`). `seller_targets` has four goals: sales USD, weekly visits, new customers and units (`units_quota`, migration 0016); unit attainment compares seller units (consignment excluded) against it. Spec: `docs/superpowers/specs/2026-10-15-seller-profile-scorecard-design.md`.

## Analítica histórica (`/analitica-historica`)

A parallel analytics section over the LEGACY (pre-March-2026-cutover) Profit Plus data, 2020-01-01 through the end of the legacy data (Feb 2026). Gated on `'dwh'` (page redirects; every `/api/dwh/analitica-historica/*` route calls `requireDwhAccess`). Tabs: Resumen, Ventas, Devoluciones, Clientes, Productos, Vendedores (no CxC, Compras, Finanzas, Multimoneda, Seguimiento goals or prospect profile: the legacy data has none). Spec: `docs/superpowers/specs/2026-11-16-historico-section-design.md`; plan: `docs/superpowers/plans/2026-11-16-analitica-historica.md`.

- **Data**: only `fact.Fact_Sales_Legacy`, `fact.Fact_Returns_Legacy`, `dim.{Customer,Product,SalesRep}_Legacy` and `fact.Fact_ExchangeRate_Legacy`, read through `getDwhPool()`. Never joined to the current dims; legacy identities are independent. The running app never connects to the legacy server (`LEGACY_DB_*` is only for `scripts/dwh-legacy-2025-import.ts` and `scripts/dwh-legacy-probe.ts`).
- **Loading**: `migrations/dwh/0042_truncate_legacy_tables.sql` (destructive, runs once; apply it right before a re-import) empties the five legacy facts/dims (the import's `--reset` also empties the rates and legal-entity tables); `0043_fact_exchangerate_legacy.sql` creates the legacy rates table; `0044_legal_entity_legacy.sql` adds the casa matriz roll-up (`Dim_Customer_Legacy.MatrizCode`/`LegalEntityLegacyKey`, `dim.Dim_LegalEntity_Legacy`, `dwh.Load_Dim_LegalEntity_Legacy`); `bun --env-file=.env.local scripts/dwh-legacy-2025-import.ts` (`IMPORT_START_DATE = 2020-01-01`) loads dims, rates (old ERP's `saTasa`, USD, carried forward over gaps) and facts with batched bulk inserts. It refuses to run while any legacy table has rows; `--reset --confirm-db <DW_NAME>` empties the seven legacy tables first; `--matriz-only` copies `saCliente.matriz` into an existing legacy load and rebuilds the entities without reloading facts (use it to recover from a failed run, since 0042 only runs once).
- **Money**: Bs / USD pairs, USD = `RateSell` of `Fact_ExchangeRate_Legacy` for the row's own date (returns: the ORIGINAL factura's date), never `DocumentExchangeRate` nor `Fact_ExchangeRate`. A period with no rate is `null` USD = "Sin datos", never `$0`; an empty set is 0 (`histDualSum`). Voided documents (`IsVoided = 1`) are excluded everywhere.
- **Dates and returns behave like Analítica** (URL params `dateRange`, `granularity`, `currency`, `returnsBasis`; default basis `devolucion`) except that the shortcuts ("Último mes", "Último trimestre", "12 meses", "Último año", "Año anterior", "Todo": each labelled with the period it selects; whole calendar years, no year-to-date and no "30 días") are anchored to `HIST_END_KEY` and always written to the URL as concrete `custom:`/`month:` values; the picker also has year chips with ◀ ▶ arrows that step to the SAME PERIOD of the adjacent year (`histStepYear`: month stays month, quarter stays quarter, other ranges shift one year, whole year -> whole year; null outside the data), trimestre chips (`histQuartersOfYear`, `histQuarterRange`) and month chips (`histMonthsOfYear`, `histYearOfRange`) of the selected year, those without data disabled; ranges are clamped to the window (`resolveHistRange`), an out-of-window range is `empty`, never an error. `HIST_END_KEY` must match `IMPORT_END_DATE`.
- **Casa matriz**: clients follow the main analytics' rule: a store rolls up to its casa matriz (`saCliente.matriz` -> `dim.Dim_LegalEntity_Legacy`; a store whose matriz is itself a store, an orphan or a self-reference is its own root, never left without an entity). Ventas / Devoluciones / Clientes list casa matriz by default and take `clienteDimension=entidad|tienda` (global `Casa matriz | Tienda` switch, `parseClienteDimension`, `histClienteKeySql`); "clientes" counts are entities (`histEntityId`), "tiendas" customer codes.
- **Attribution**: sellers by the document's own seller (null -> "Sin vendedor", key 0 in SQL); customers have no route/group/frequency/registration date (but do roll up to a casa matriz); Clientes lists every customer with a legacy sale plus any with returns in range ("Sin compras en el período" = no sale in the range); customers or products with only returns show a NEGATIVE net, shown signed, class C. Productos reuses the main `MasterTable` unchanged (reach = `X clientes · Y tiendas`) and `parseItemFilter` (customer-group filter dropped).

## Auth Flow Summary

```
POST /api/auth/login
  → Bun.password.verify(hash, password)
  → signToken({ sub, role, name })
  → Set-Cookie: session=<jwt>; HttpOnly

Every page/route (no shared middleware — checked independently)
  → fail → redirect /login or 401 JSON

Server Components (page.tsx)
  → getSession() (lib/auth/get-session.ts) → verifyToken(cookie)
  → relies on next/headers cookies(), only valid inside a real request scope

API Route Handlers
  → getSessionFromRequest(request) (lib/inventory/access.ts) → verifyToken(cookie)
  → reads the cookie off the NextRequest directly — use this instead of
    getSession() in route handlers, since getSession() throws when called
    outside a live Next.js request (e.g. in a test)

Admin-only API routes
  → getSessionFromRequest(request) → check role === 'admin' → 403 if not

Admin page (Server Component)
  → getSession() → role !== 'admin' → redirect('/reports/ventas')

Module-gated page (e.g. /analitica, /inventario/*)
  → getSession() → has<Module>Access(db, sub, role) → redirect('/reports/ventas') if false

Module-gated API route
  → getSessionFromRequest(request) → has<Module>Access(db, sub, role) → 403 if false
```

## Customer Map (`/mapa`)

Gated on the `'geo'` module (page redirects, every `/api/mapa/*` route
returns 401/403 itself). Customer coordinates live in `saCliente.campo1` as
`Coordenadas: (lat, lng)` — parse/format only via `lib/geo/coordinates.ts`,
and write to the ERP only via `updateCustomerLocation`. Routes are SQLite
(`routes`, `route_customers`). `GET /api/mapa/clientes` is the one route that
merges live ERP customers with DWH revenue in TypeScript (by trimmed customer
code); Pareto uses the same thresholds as the analytics Clientes tab.

Sales areas live in SQLite (`sales_areas`, `sales_area_sellers`); polygons are
GeoJSON `Polygon`s with `[lng, lat]` coordinates. Areas cannot overlap (shared
borders are fine). Customer-to-area matching is computed on read in
`GET /api/mapa/clientes` via `lib/geo/area-match.ts` — never stored, never
written to the ERP. Mismatch = the customer's
`co_ven` is not among the sellers of the area it falls in (areas with no
sellers never flag). A customer on a border resolves to the lowest area id.
Geometry is dependency-free (`lib/geo/geometry.ts`); Geoman and `leaflet.heat`
are imported only inside the client-only map tree.

`saCliente.co_ven` has exactly one writer: a user's manual "Cambiar vendedor"
action (popup / table row), `PATCH /api/mapa/clientes/[co_cli]/vendedor` →
`updateCustomerSeller` (`lib/geo/erp-seller.ts`) → `pApiActualizarVendedorCliente`
(`migrations/mssql/0009`, rejects unknown customers and unknown/inactive
sellers, stamps `co_us_mo`/`fe_us_mo`). Area matching never changes a seller
automatically. The seller picker lists `payload.sellers` (sellers with at least
one active customer; inactive ones, flagged `inactive`, are excluded).

## Routes and visit frequency

A route is a `saZona` row coded `CCSnnn` (nnn = the route number in `data/customer-mapping/2026-03.csv`; `char(6)`, so no hyphen — legacy `CCS-NN` zones are never reused). A customer's route is `saCliente.co_zon`, its visit frequency `saCliente.frecu_vist` (`SEMANAL`/`QUINCENAL`/`MENSUAL`). There is no seller x route table and no seller/route coherence rule: `mapping:apply` gives each customer the seller, group and route written in its own row of the committed CSV (a blank seller or route leaves that field alone). In the DWH read the CURRENT `dim.Dim_Customer` row by `CustomerCode` for route/frequency/seller (a change versions the row). "Patrimonio" vs "new customer" is derived from `Dim_Customer.RegisteredDate` / `IsMigrationBatch` (`lib/dwh/cutover.ts`), never stored.

## Credit terms

An invoice's due date comes from the customer's `saCliente.cond_pag` (`saCondicionPago.dias_cred`); `plaz_pag` alone does nothing, and
`cond_pag = '000001'` (Contado, 0 days) makes every invoice overdue the next day in CxC. `bun run credit-terms:apply` (dry-run by default)
fixes `cond_pag`/`plaz_pag` from `data/credit-terms/2026-10.csv` and the `fec_venc` of **unpaid** FACT invoices only. It writes only through
`pApi*` procs (0019), logs every change under a `run_id`, and is idempotent and reversible (`--rollback <runId>`). Allowed terms: 7, 15, 21, 35
(`CO_COND_BY_DAYS` in `lib/credit-terms/types.ts`). Never hand-edit `fec_venc`; change the CSV and re-run. Spec:
`docs/superpowers/specs/2026-10-22-customer-credit-terms-design.md`.

## CxC retenciones (Analítica → CXC y Cobranzas)

Splits each open FACT into subtotal, IVA and retención. Spec: `docs/superpowers/specs/2026-11-26-cxc-iva-retenciones-design.md`; plan: `docs/superpowers/plans/2026-11-26-cxc-iva-retenciones.md`.

- A **retention agent** is `saCliente.contribu_e = 1` (`Dim_Customer.IsRetentionAgent`), NOT `contrib` (`IsSpecialTaxpayer`, any contribuyente): only agents withhold. Expected retención = `ROUND(IVA x 0.75, 2)` (`RETENTION_RATE`, mirrored in the 0046/0047 SQL); non-agents are `null` = "N/A", never 0. Subtotal = `total_neto - monto_imp`, IVA = `monto_imp`.
- Retención **received** = `SUM(Fact_Collections.RetentionIVAAmount)` per FACT invoice, dated by the cobro `DateKey`. Registering it drops the invoice `saldo`, so an open balance still includes the retención pending: `cash pending = saldo - retention pending` (floored at 0, `splitInvoice`).
- Deadline = end of the invoice's month (the monthly VAT declaration). `monthsLate = month(reference) - month(invoice)`; each month is one more declaration of devaluation. Buckets: en plazo / 1 / 2 / 3+. Retención DSO = amount-weighted days from invoice to its LAST retención, bucketed by the day that retención was REGISTERED and following the page's Día / Semana / Mes selector (`Fact_Invoice_Retention`, a full idempotent MERGE on every load).
- "Facturas sin retención" = open FACT of an agent with IVA > 0 and no retención registered (an all-exempt invoice is not counted).
- `/api/dwh/cxc`: `retention` block (latest snapshot + cohorts) and `section=clientes` (one row per casa matriz or store with its open invoices). Snapshots taken before 0047 have NULL retención columns: the UI shows "Sin datos" and `invoicesWithoutRetention` is `null`, never 0. **Every Fact_AR_Snapshot USD figure (CxC aging, saldo total, top debtors, concentration, Resumen's CxC cards, Vendedor 360 cobranza, and the retención amounts) is valued at each document's OWN invoice-date rate** via `arInvoiceRateJoin` (`Fact_ExchangeRate` on `Fact_AR_Snapshot.InvoiceDate`), exactly as the ERP shows each document (D007970: Bs 118.811,86 / 473,92 = $250,70). This replaces the earlier snapshot-date exception; never value AR at the snapshot date's rate. `0048` backfills `InvoiceDate` on snapshots taken before 0047 (documents gone from the ERP stay "Sin datos"). "Efectivo esperado" = saldo total (every non-credit-note document) minus "Retenciones por recibir", so the two cards always add up to the saldo total. No usable rate = "Sin datos". CxC retention amounts show two decimals.
- The weekday-by-vencimiento chart no longer exists. `bun run cxc:reconcile` (read-only) compares the latest snapshot with the live ERP; run it after `dwh:snapshot-load` (which now also runs `Load_Fact_Invoice_Retention`).

## Producción (`/produccion`)

One quantity per product per bake. Spec: `docs/superpowers/specs/2026-12-13-production-planning-design.md`.
The DWH is read only when a plan is created (`POST /api/production/plans`); everything shown is saved as a snapshot in SQLite
(`production_*` tables), so numbers never move during review. One plan per bake date. Nothing is written to Profit Plus or the DWH.

- **The rule** (`lib/production/forecast.ts`): suggestion = average of what went out to ALL buyers on the same delivery weekdays over the
  last 8 weeks (holidays skipped). One past week's delivery weekdays together are a "period". A consignment chain
  (`getFlaggedRootCodes`) is one buyer, treated like any store. Inactive customers are left out. Gross units; returns not subtracted.
  Do not add per-customer classes or thresholds: a planner must be able to check the number by adding up the buyers.
- **Cantidades** tab: the 8 period totals, an editable `Hornear`, typical error; opening a product lists its buyers, whose averages add up
  to the suggestion. **Oportunidades** tab: the Productos Matriz peer rule (`lib/productos/matriz-expected.ts`) over 56 days; it never
  changes a quantity. Marks from either tab become per-seller messages under Avisos.
- **Typical error**: each of the last 8 periods against the average of the 8 before it; fewer than 4 testable periods is "Sin datos", never 0%.
- Approved plans are locked (409); reopening keeps the order number. A draft that never had an order number can be deleted by anyone with
  the module; an order can be deleted only by an admin. Issued numbers are kept in `production_order_numbers` and never reused. `Imprimir orden` prints product and quantity only (`print:hidden`).
- Orders made before migration 0020 keep their totals but have no buyers or history.
- Sales are not true demand: a sold-out day looks like low demand.

## Estados de cuenta (`/estados-de-cuenta`)

Per-customer AR statement PDF (open `saDocumentoVenta` documents with `saldo <> 0`, not `anulado`), gated on the `'statements'` module
(page redirects; `GET /api/statements/customers` and `GET /api/statements/[co_cli]` return 401/403 themselves; `'statements'` is in
`VALID_MODULES`). Read-only against the ERP. Pure logic in `lib/statements/build-statement.ts`.

- **USD = open BSD amount ÷ saTasa USD `tasa_v` on the document's issue date (latest rate on or before `fec_emis`), never the row's `tasa`/`co_mone`.**
- Signs: `FACT`, `N/DB` are debt (+); `N/CR`, `NCR`, `ADEL` and any unknown type reduce (-, unknown logged and flagged). `saldo` is always stored positive; the builder applies the sign.
- Aging by days past `fec_venc` (as of today): por vencer (<= 0 or no due date), 1-30, 31-60, 61-90, 90+. Credits/anticipos are a separate line, not aged.
- No rate for an issue date = "Sin tasa": `amountUsd` is `null`, never 0, and the statement is `incomplete` (flagged in the PDF and logged by the CLI). Same invariant as the recipe cost module.
- CLI `bun run statements:export --out <folder>` writes one PDF per customer whose net BSD total is > 0 (net <= 0 skipped), atomically (`.tmp` then rename), loads rates once, one failure never stops the batch; exit 1 if any failed, 2 on bad args. Scripts read `.env.local` from the cwd: run from the repo root.
- PDF library: `pdfkit` is loaded with a lazy bare `require('pdfkit')` inside `render-pdf.ts` (resolved from the module, never the cwd; the ESM entry breaks under `next start` on Bun) and is listed in `serverExternalPackages` in `next.config.ts`. A subprocess test in `render-pdf.test.ts` (`bun --no-install`) pins cwd-independent loading; keep it passing.
- Optional logo: `public/statement-logo.png`, used when present.
- Integration test (`bun run test:statements-erp`, reads the live ERP, excluded from `test`/`test:unit`).

## Precios de insumos (Analítica tab + CLI)

USD price per raw material / packaging item from real purchases: last purchase vs the 2-month average (plus purchase frequency and price stability per supplier), for the list in `data/purchase-prices/lista.txt` mapped to ERP article codes by the reviewed `data/purchase-prices/mapping.csv` (a code that does not exist in the ERP is an error, never skipped). Spec: `docs/superpowers/specs/2026-12-03-purchase-prices-design.md`; plan: `docs/superpowers/plans/2026-12-03-purchase-prices.md`.

- **Two paths, one set of rules.** The **Analítica tab reads only the DWH** (current ERP only, no ERP request per page load): `GET /api/dwh/precios-insumos` (gated on `'dwh'`; `?format=xlsx` downloads Precios / Sin compras / Descartados) reads `dim.Dim_PurchaseItem(+Article)` and `fact.Fact_PurchasePrice` (migration `0049`) and computes last price, 60-day average, purchase frequency (last 12 months: purchases by distinct day, median days between purchases, average quantity per purchase, quantity per day = quantity bought before the last purchase / days between first and last) and stability (min / max / coefficient of variation, per supplier) in `lib/purchase-prices/dwh-view.ts` + `stats.ts`. Each row expands to a per-supplier price chart (`components/precios-insumos/item-detail-panel.tsx`). The tab never shows legacy data.
- **Filling the DWH.** `dwh.Load_Fact_PurchasePrice` (in `INCREMENTAL_LOAD`, full refresh each run) prices every purchase line of the mapped items in T-SQL, reading `Ncake_a.dbo.saFacturaCompra*` and `saTasa` (not `fact.Fact_ExchangeRate`: the DWH rates start 2026-03-16 while the ERP has purchases from January). **`bun run dwh:incremental-load` first copies `mapping.csv` into the DWH (invalid mapping = warning, the last copy is used) and then loads the fact with the rest, so prices refresh like every other DWH table.** `bun run purchase-prices:sync-mapping` does the same copy plus an immediate reload, to see a mapping edit without running the whole load. **Apply migrations 0049 and 0050 (`bun run dwh:migrate`; 0050 adds the inventory table and the proc version that loads it) before deploying code that includes it**: the proc call in `INCREMENTAL_LOAD` is wrapped in TRY/CATCH (a failure prints a warning and the rest of the load continues), so a missing proc shows up only as that warning and an empty tab. The tab shows "Datos cargados el <fecha>". **Inventario**: `fact.Fact_PurchaseItemStock` (same proc, refreshed with it) holds the current stock (`saStockAlmacen`, `tipo = 'ACT'`) of the mapped codes in warehouses 14 (Materia Prima) and 10 (Empaque) only, in each article's own principal unit; the tab shows it per item (sum, per-warehouse detail, coverage days = stock / quantity bought per day) and never converts units: a stock unit different from the price unit is shown as is with no coverage, mixed units = "Sin datos".
- **The SQL rules mirror `lib/purchase-prices/rules.ts`** and `bun run test:purchase-prices-sql` (read-only, temp tables, excluded from `test`/`test:unit`) keeps them honest: it runs the CORE block of the migration (between the `-- BEGIN CORE` / `-- END CORE` markers) against synthetic invoices and against the live ERP data and compares item by item with `buildPriceTable`. Change a rule in both places and keep that test green.
- **The full report (current + legacy) is the CLI.** `bun run purchase-prices:export` is the only code that connects to the legacy ERP (`LEGACY_DB_*`) and writes the workbook (Precios / Sin compras / Descartados / Candidatos), reading the ERPs directly (`saFacturaCompra`/`saFacturaCompraReng`, read-only). `bun run purchase-prices:draft-mapping` proposes a mapping from the list by name matching (review every non-exact match).
- **`cost_unit` is always BSD, even on USD invoices; `cost_unit_om` is the original currency.** USD invoice price = `cost_unit_om`; BSD invoices carry `tasa = 1`, so price = `cost_unit` / USD `saTasa.tasa_v` on the latest date on or before `fec_emis` (own ERP's table, then the other's in the CLI). `BS` invoices and legacy invoices before 2021-10-01 are "Sin datos".
- A missing price is `null` = "Sin datos", never `$0`. Lines are kept only when `co_uni` equals the mapping's `unidad`; lines worth under 0.25 USD and prices more than 5x off the item's median (3+ lines) are discarded and listed. In the CLI report any current purchase wins over legacy for that item; average = quantity-weighted over the 60 days ending at the item's last purchase.
- `bun run test:purchase-prices-erp` (read-only, excluded from `test`/`test:unit`) checks known invoices against the live ERP.

## Pricing (`/pricing`)

Segments (`saTipoCliente`), price lists (`saTipoPrecio`/`saArtPrecio`), promotions and expiry tracking.
ERP is the source of truth; SQLite holds app metadata (`pricing_*` tables).

- **ERP pricing writes only through `pApi*` wrapper procs** (`migrations/mssql/0010-0014`) — never raw
  INSERT/UPDATE on `saArtPrecio`, `saTipoPrecio` or `saTipoCliente`.
- **Segment = `saTipoCliente`; `saCliente.co_seg` is never written** (customers move via `tip_cli` only) — except by `bun run mapping:apply` (`pApiActualizarSegmentoCliente`), which assigns the business customer group. `saCliente.co_zon` and `saCliente.frecu_vist` are written only by `bun run mapping:apply` (`pApiActualizarRutaCliente`).
- **Listas grid scope**: unpriced rows are not shown in the grid; they are added through the "Agregar artículos" dialog, which offers only articles with a stock record (`saStockAlmacen`) in the retail warehouse (`PRICING_ARTICLE_WAREHOUSE`, default = the warehouse most `saArtPrecio` rows use; no stock records there = scope off). `GridRow.inScope` / `GridData.scope` carry it; added rows are staged and pinned on top until applied.
- **Planners never create overlapping periods** for an article/list/warehouse (`rate-planner.ts`,
  `promo-planner.ts`; pure, unit-tested). `hasta` is **end of day** (23:59:59.997, set by the procs;
  `desde` stays midnight) — Profit treats `hasta >= GETDATE()` as current. Dates in the app are `YYYY-MM-DD`.
- **Promotions are tracked per item** (`pricing_promotion_items`, unique per promotion + article);
  overlay promotions reprice a list's articles for a period, segment promotions move customers into a
  special segment with its own list.
- **Nightly sweep + digest** (`scripts/sweep-promotions.ts` → `runSweepJob`): reverts customers out of
  expired special segments, ALWAYS writes a heartbeat (`pricing_sweep_runs`, even if the ERP is unreachable),
  then emails the expiry digest (needs `SMTP_*`; sent notices dedupe via `pricing_alert_log`). It exits
  non-zero on any failed move, sweep error, health-read error or failed send. The Vencimientos tab
  (`/api/pricing/health`) surfaces the same checks live.

## Bulk pricing tools

`data/pricing-lists/README.md` is the user guide. `bun run pricing:import-lists` (lists + regular prices from `lists.csv`/`prices.csv`, wide format, via `createList`/`applyRates`), `pricing:import-promotions` (overlay promotions from `promotions.csv` via `createPromotion`) and `tipo-cliente:apply` (bulk `saCliente.tip_cli` from the `tipo-cliente:export` CSV, via `SegmentErp.moveCustomer`, rollback from `data/tipo-cliente/runs/*.jsonl`) are dry-run by default; `--apply` needs `--confirm-db <DB_NAME>`. They contain no ERP logic of their own: pure CSV/plan modules in `lib/pricing/{list-import,promo-import,tipo-cliente-apply}/`, writes only through the existing services.

`pricing:export-xlsx` / `pricing:import-xlsx` do the same from one workbook (tabs Listas, Precios, Promociones, Descuentos por cliente, Clientes; guide in `data/pricing-lists/README.md` «Cargar desde Excel», operator runbook `data/pricing-lists/RUNBOOK-tipo-cliente.md`, spec `docs/superpowers/specs/2026-11-02-customer-type-pricing-design.md`). Dry-run by default; `--apply` needs `--confirm-db <DB_NAME>`. Fixed apply order lists -> promotions -> customers (type) -> discounts (`--step all` stops at the first failing step; any plan problem blocks every write). Only Listas rows with `nueva = SI` are created; Promociones rows with a filled `estado` are existing promotions (read-only context, edit them in the app). Articles are limited to `Dim_Product.LineName` Panaderia/Pasteleria/Pizza. Discounts: `desde` must equal the run date, `hasta` blank = permanent (shared `group` segment per special list) or strictly after today (per-customer `special` segment with expiry, falls back to the type segment, reverted by the nightly sweep); customers in a promotion segment or another discount segment are reported and not moved. Special lists are snapshots of the type list: the dry-run warns when one is stale, there is no re-sync tool. Rollback: `tipo-cliente:apply -- --rollback <runId>` undoes only the customers step; lists, prices, promotions and discounts cannot be undone (Profit cannot delete them). No ERP logic of its own in `lib/pricing/xlsx/`: it reuses `createList`/`applyRates`, `createPromotion`, `SegmentErp` and the `tipo-cliente-apply` planner.

## Product Analytics (PostHog)

`lib/analytics/posthog.ts` exports `captureEvent(distinctId, event, properties?)`
and `captureException(error, distinctId, properties?)` — both server-side
(posthog-node), both no-ops if `NEXT_PUBLIC_POSTHOG_KEY` is unset. Call
`captureEvent` right before an API route's success `return`, using
`session.sub` as `distinctId` so it matches the client-side identify call.
Call `captureException` in `catch` blocks alongside the existing
`console.error`. Client-side, `components/posthog-provider.tsx` wraps
`app/(app)/layout.tsx`, initializes `posthog-js` with autocapture
(pageviews/clicks — no manual event needed for those), and calls
`posthog.identify(session.sub, ...)`. For a UI-only signal with no server
round-trip (e.g. a client-side tab switch), call `posthog.capture(...)`
directly from the client component instead of adding a server event.

Two client-side host vars, both required for the reverse-proxy setup:
`NEXT_PUBLIC_POSTHOG_HOST` is the ingestion endpoint (`api_host` client-side,
`host` server-side) — point it at the proxy domain. `NEXT_PUBLIC_POSTHOG_UI_HOST`
is only for the PostHog app itself (toolbar, links) since a proxy/custom
`api_host` can't serve the UI — client-only, `posthog-node` has no
equivalent. `PostHogProvider`'s `useEffect` re-runs `identify()` on every
mount, which covers a fresh page load while already logged in (mounting
`(app)/layout.tsx` for the first time reads the session server-side either
way). The one thing that needs an explicit call is logout: `posthog.reset()`
in `components/sidebar.tsx`'s `handleLogout()`, before redirecting to
`/login` — without it, a second user logging in on the same browser could
briefly inherit the previous user's identified state.

## Code Conventions

- **No date library** — use `lib/dates.ts` for all date math
- **Drizzle queries are synchronous** — no `await` needed; `Bun.password` and `jose` are async
- **ERP `mssql` queries use `.input()` for ALL user-controlled values** — never concatenate
- **DWH `mssql` queries** (`app/api/dwh/*`) currently take no user-controlled input beyond the
  session — if you add a filter (date range, warehouse, etc.), use `.input()` there too
- **Ventas brutas / netas** — `salesGross` = `SUM(Fact_Sales.NetAmount)` (sin IVA, before returns);
  `salesNet` always means brutas − devoluciones. Returns are windowed by the devolución's own date
  (`DateKey`, `buildReturnsDateWhereClause(..., 'devolucion')`) by default; the `'factura'` basis
  (`OriginalInvoiceDateKey`) exists only through the global `returnsBasis=devolucion|factura` selector on
  Resumen / Ventas / Devoluciones (`app/(app)/analitica/lib/returns-basis.ts`). Every other tab (Seguimiento,
  Clientes, Productos, Finanzas, Vendedor 360) always counts returns by the devolución date.
  Returns USD always converts at the ORIGINAL factura's rate (`returnsUsdConversionJoin`), whatever the basis.
  See `content/help/analitica-definiciones.md` and `docs/ventas-netas-analysis.md`
- **CSV encoding** — always use `buildCsv()` from `lib/csv.ts`; never construct CSV manually
- **Dropdown selectors** — any `<select>` whose option list is data-driven and can grow past a handful of
  items (e.g. a picker over `Dim_Customer`, `Dim_SalesRep`, or similar) must use
  `lib/components/searchable-select.tsx`'s `SearchableSelect` instead of a native `<select>`; a fixed, small
  enum (a segment filter, a group-by mode, yes/no) stays a native `<select>`
- **Error responses** — always `{ error: string }` shape with appropriate HTTP status
- **Admin check** — check `role === 'admin'` in every admin route independently (no middleware to
  rely on instead); Server Components call `getSession()`, API Route Handlers call
  `getSessionFromRequest(request)` instead — `getSession()` throws outside a live request scope
- **Module check** — same independent-check discipline as admin routes; see "Module-Based
  Permissions" above
- **DWH migrations** — every `CREATE TABLE`/`CREATE OR ALTER PROCEDURE` in `migrations/dwh/` must
  be safely re-runnable (`IF NOT EXISTS` / `CREATE OR ALTER`); see `migrations/dwh/README.md`
  before adding one

## Environment Variables

See `.env.example` for the full list; `INSTRUCTIONS.md` covers setup end to end. Key variables:

| Variable                       | Used by                                  |
|----------------------------------|---------------------------------------------|
| `SQLITE_PATH`                   | `lib/db/sqlite.ts`                          |
| `JWT_SECRET`                     | `lib/auth/session.ts`                       |
| `DB_SERVER` + `DB_*`             | `lib/db/mssql.ts` (ERP)                     |
| `DW_SERVER` + `DW_*` (optional)  | `lib/db/dwh-mssql.ts`, `scripts/migrate-dwh.ts` — falls back to `DB_*` when unset, `DW_NAME` defaults to `DWH_AlimentosNY` |
| `NODE_ENV`                       | Cookie `secure` flag, dev guards             |

## Testing Notes

- `bun test --isolate --env-file=.env.local --timeout 30000 scripts/dwh/` runs the DWH integration
  tests — they need `DW_NAME` pointed at a disposable database (they create, migrate, assert, and
  drop it). The `--timeout 30000` flag is required; the bare `bun test` default (5s) is too tight
  once a test's `beforeAll` applies several migrations. `bunfig.toml`'s `[test] timeout` does not
  work for this in Bun 1.3.14 — always pass `--timeout` on the CLI, not in config.
- **Component tests** use React Testing Library on happy-dom: `bun run test:components` (also part of
  `bun run test`). Name files `*.test.tsx` under a `__tests__/` folder and import `screen` from
  `test/dom-setup` **first** — it registers the DOM for that file only (the scripts use `--isolate`) and exports a
  `screen` bound to the registered `document`; the `screen` exported by `@testing-library/react` binds before the
  DOM exists under Bun and throws. Call `cleanup` in `afterEach`. Mock `posthog-js` with `mock.module` and set
  `globalThis.fetch` per test; load the component with a dynamic `await import(...)` after `mock.module`. See
  `app/(app)/analitica/components/__tests__/` for examples.
- `bun run test:pricing-erp` runs `scripts/dwh/__tests__/pricing-assignment.test.ts` — this test
  performs real writes against the live ERP (customer `tip_cli` reassignment, plus creating a
  `saTipoPrecio`/`saTipoCliente` row pair) and is excluded from `test`/`test:unit` via
  `--path-ignore-patterns`, matching how `compras-export.integration.test.ts` is excluded and run
  separately via `test:mssql`. Only run it against a non-production Profit Plus instance.
- `bun run test:geo-erp` writes to the ERP (then restores) — non-production only.
- `bun run test:mapping-erp` writes to the ERP (customer mapping procs) — non-production only.
- See `INSTRUCTIONS.md` → "Running Tests" for the full command reference (unit, e2e, MSSQL
  integration).
