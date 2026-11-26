# DWH Migrations — DWH_AlimentosNY

Numbered `.sql` files applied in order by `scripts/migrate-dwh.ts` (`bun run migrate:dwh`), tracked in `dwh.__dwh_migrations`.

## Running

    bun run migrate:dwh

Reads `DW_SERVER`/`DW_PORT`/`DW_NAME`/`DW_USER`/`DW_PASSWORD`/`DW_ENCRYPT`/`DW_TRUST_SERVER_CERT` from the environment, falling back to the corresponding `DB_*` value (same instance, different database) when a `DW_*` var is unset. `DW_NAME` defaults to `DWH_AlimentosNY` if neither is set.

The runner connects to `master` first to create the database if it doesn't exist yet, then reconnects to the DWH database for every subsequent migration.

## Layout

- `dwh` schema — control tables (`EtlWatermark`, `__dwh_migrations`) and every `Load_*`/`Snapshot_*` stored procedure
- `dim` schema — dimension tables
- `fact` schema — fact tables

## Adding a new migration

1. Create the next-numbered `.sql` file (e.g. `NNNN_...sql`, one higher than the current highest file in this directory)
2. Wrap `CREATE TABLE`/`CREATE PROCEDURE` in existence checks (`IF NOT EXISTS` / `CREATE OR ALTER`) so re-running is always safe
3. Separate multi-batch DDL (anything needing more than one `CREATE`/`ALTER` in sequence) with a line containing only `GO`
4. Run `bun run migrate:dwh` locally against a test database before committing

## Margin/cost data — recipe-based, partial coverage (resolved 2026-09-20)

`Fact_Sales.UnitCost`/`COGSAmount`/`GrossProfitAmount`/`CostSourceFlag` are wired up, sourced from `stg.RecipeLine` (`0037_stg_recipe_cost_snapshot.sql`) — a mirror of each active recipe's ingredient list, repopulated by `scripts/dwh-recipe-cost-load.ts` from the exporter app's own Recipes module (SQLite `recipes`/`recipe_lines`) — combined with `dwh.fn_IngredientCostAsOf` (`0032_fact_sales_recipe_cost.sql`), a point-in-time FIFO function that reconstructs each raw material's remaining layers as of a given date from `Ncake_a.dbo.saCostoHistoricoEntrada`/`saCostoHistoricoSalida`. `dwh.Load_Fact_Sales` calls this once per distinct (product, sale date) pair, so cost reflects the sale's own date, not "the latest" cost; `dwh.Backfill_Fact_Sales_RecipeCost` (same migration, called by the same loader) keeps already-loaded historical rows in sync the same way, since the watermark-gated MERGE never revisits unchanged ERP rows on its own. `stg.RecipeCostSnapshot` still exists and is still populated by the same loader, but only backs the Analytics "latest cost per product" column and a future cost-over-time chart — it is not the source for `Fact_Sales`'s cost columns.

This is the DWH's only non-T-SQL data source — see `0037`'s header comment for why (SQL Server can't query the app's SQLite file the way it cross-database-queries `Ncake_a`, and the FIFO walk itself runs in TypeScript). Run it via `bun run dwh:recipe-cost-load`, or let `dwh:incremental-load` run it automatically (it does, before the `EXEC` batch).

**Coverage is partial by nature, not a bug**: only products with an active recipe get real cost data (`CostSourceFlag` is `'RECIPE_FIFO'`/`'RECIPE_ESTIMATED'`); everything else stays `'NO_COST_DATA'`, same as before. Cost is now genuinely point-in-time, not a current-cost proxy: `dwh.fn_IngredientCostAsOf` reconstructs each raw material's remaining FIFO layers as of the sale's own date (from `saCostoHistoricoSalida`'s per-event timestamps), so two sales of the same product on different dates correctly get different costs when the ingredient's price changed in between. `stg.RecipeLine` mirrors each recipe's ingredient list into the DWH so this can run as one set-based T-SQL query per (product, date) pair instead of a per-sale round trip. The one remaining simplification: no recipe versioning exists, so this is "what today's recipe would have cost on that date," not "what the recipe as it was defined back then would have cost."

## Orphan fact rows (0041)

The `Load_Fact_Sales/Returns/Purchases` MERGEs have no delete path, so a document deleted or
renumbered in the ERP after it was loaded would stay in the DWH and double-count (seen with
`F09760` next to `F009760`). `dwh.Reconcile_Orphan_Facts` removes fact lines whose
(document, line) no longer exists in the ERP header+detail. `bun run dwh:reconcile` is a dry run;
add `-- --apply` to delete (rows are logged in `dwh.ReconcileLog`). `dwh:incremental-load` applies it
after the loads. It throws and deletes nothing when a table's orphans exceed `@MaxOrphanPercent`
(default 5%) or the ERP source is empty. Voided documents are not orphans (they still exist,
`IsVoided = 1`). Not part of `INCREMENTAL_LOAD`, which the customer-mapping restate reuses.

## Incremental watermark strategy

`saFacturaVentaReng`, `saDevolucionClienteReng`, and `saCobroDocReng` — the three "Reng" line/detail
tables feeding `Fact_Sales`, `Fact_Returns`, and `Fact_Collections` respectively — have **no
`validador` rowversion column**, unlike their header tables. They only carry an app-layer
`fe_us_mo` datetime column, which is not guaranteed monotonic or gap-free the way a rowversion is.

Because of this, `dwh.EtlWatermark` has **two** watermark columns, not one:

- `LastValidador` (`binary(8)` rowversion) — used by header/master tables that have a real
  `validador` column (e.g. `saFacturaVenta`, `saDevolucionCliente`, `saCobro`).
- `LastValidatorDateTime` (`datetime2(3)`) — used by the three `*Reng` detail tables above, keyed
  off `fe_us_mo`.

Each of the three fact-loading procedures therefore tracks its header and detail source tables as
**two separate rows** in `EtlWatermark` — e.g. `Load_Fact_Sales` maintains one watermark row for
`'saFacturaVenta'` (using `LastValidador`) and a second for `'saFacturaVentaReng'` (using
`LastValidatorDateTime`). Do not assume a single watermark row/column per fact table.

If you add another fact table sourced from a similarly-shaped detail table, check whether that
table has a real `validador` column before assuming it does — if it doesn't, follow this same
two-column, two-row pattern rather than trying to force a rowversion watermark onto a table that
doesn't have one.

`Load_Fact_Returns` has one extra trigger since 0036: a return line is also re-loaded when its
original factura header changed (`saFacturaVenta.validador > ` the `saDevolucionCliente`
watermark). That comparison across two tables is valid because `validador` is a SQL Server
rowversion, drawn from one database-wide counter. It keeps `OriginalInvoiceDateKey` current if a
factura's `fec_emis` is corrected after its return was loaded.

When a migration adds a column that a `Load_*` MERGE populates, rows already loaded keep the old
value until their source row changes again. Backfill them in the same migration with an
`UPDATE … FROM` against the ERP that recomputes absolute values (so it is idempotent), as 0029 and
0036 do.

## Returns, exchange rates and NetAmount (0036)

- `fact.Fact_Returns` carries the original factura per line: `OriginalInvoiceNumber`,
  `OriginalInvoiceLineNumber`, `OriginalInvoiceDateKey` (FK `Dim_Date`, never NULL) and
  `HasInvoiceLink`. Resolution: `saDevolucionClienteReng.rowguid_doc → saFacturaVentaReng.rowguid`,
  fallback `tipo_doc = 'FACT'` + `num_doc → saFacturaVenta.doc_num`; when neither resolves,
  `OriginalInvoiceDateKey = DateKey` and `HasInvoiceLink = 0`. `DateKey` is still the devolución
  date.
- `fact.Fact_ExchangeRate` has a row for every calendar day per currency, from its first real
  `saTasa` rate up to today. Days with no `saTasa` row hold the last real rate and
  `IsCarriedForward = 1`. A later real row replaces a carried one. Real rows are untouched.
- `NetAmount` on `Fact_Sales` and `Fact_Returns` is `reng_neto − monto_desc_glob`. `reng_neto`
  does not include the line's share of the header global discount, while `DiscountAmount` always
  did, so now `NetAmount = GrossAmount − DiscountAmount`. `Fact_Sales_Legacy`/`Fact_Returns_Legacy`
  (0034) were not changed and still store plain `reng_neto`.

## SCD2 vs. structural/relational columns on Dim_Customer

`Load_Dim_Customer` is SCD2 (Type 2): any tracked attribute change closes out
the current row and inserts a new one with a new `CustomerKey`. That's
correct for descriptive attributes (`CustomerName`, `CreditLimit`, etc.), but
it is **wrong** for a column another dimension's identity depends on, like
`MatrizCode` (which `Dim_LegalEntity`/`LegalEntityKey` resolves against).
0030 fixed a real production bug from this: setting `saCliente.matriz` on an
existing customer minted a new `CustomerKey`, and since
`Load_Dim_LegalEntity`'s own resolution only ever touches `IsCurrent = 1`
rows, the closed-out row's `LegalEntityKey` stayed `NULL` forever — every
fact row still pointing at that old key then silently dropped out of every
`cliente_entidad`-grouped report.

`MatrizCode` is therefore intentionally excluded from `Load_Dim_Customer`'s
SCD2 diff and instead kept in sync with an unconditional in-place `UPDATE`
inside that same procedure (see `0030_fix_matriz_scd2_and_repair_split_customers.sql`).
If you add another column to `Dim_Customer` (or any other SCD2 dimension)
that a different dimension/rollup resolves its own identity against, follow
this same pattern — update in place, don't version — rather than defaulting
to the existing SCD2 diff shape.

## Performance note

All timing/performance data referenced in this plan and its task reports (load procedure runtimes,
test suite duration, etc.) was collected against this environment's live test database, whose row
volumes are far smaller than the original design spec's estimates. For example, the design spec
estimated ~3.4M rows for `saFacturaVentaReng`; live testing found only ~4,710 rows (with
`saFacturaVenta` at 1,906, `saDocumentoVenta` at 2,958, and `saDevolucionClienteReng`/
`saDevolucionCliente` and `saCobroDocReng`/`saCobro` at comparably small scale).

None of the observed timings in this plan are a reliable proxy for production-scale load times.
Anyone tuning indexes or sizing the incremental load window based on this plan's observed test
timing should re-verify against real production volume first.

Note: SQL Agent jobs for scheduling the incremental load and AR snapshot were removed (see git
history, "Remove job agents") — loads are triggered externally (`bun run dwh:incremental-load`,
`bun run dwh:snapshot-load`), not via `msdb` jobs.

## Routes, visit frequency and registration (0040)

`0040_route_frequency_registration.sql` drops `dim.Dim_CustomerMapping` / `dim.vw_Customer_Classified` (added by 0039, replaced by ERP data) and adds to `dim.Dim_Customer`: `RegisteredDate` (from `saCliente.fecha_reg`), `IsMigrationBatch` (registered on the 2026-03-28 cutover date), `VisitFrequency` (`SEMANAL`/`QUINCENAL`/`MENSUAL` from `saCliente.frecu_vist`, NULL when blank or unrecognised), `VisitIntervalDays` (persisted computed 7/15/30) and `ErpSegmentCode` (`co_seg`). `dwh.Load_Dim_Customer` is redefined (previous definition: 0031); `RegisteredDate`, `IsMigrationBatch` and `VisitFrequency` take part in SCD2 change detection. `dim.Dim_Zone` (route zones `CCSnnn` have `IsRoute = 1` and a `RouteNumber`) and `dim.Dim_Segment` are full-refresh mirrors of `saZona` / `saSegmento`, loaded by `dwh.Load_Dim_Zone` / `dwh.Load_Dim_Segment` before the customer load. Routes and frequency are written to the ERP by `bun run mapping:apply`.

## Legacy (pre-cutover) data: Analítica histórica (0034, 0037, 0042, 0043)

`fact.Fact_Sales_Legacy` / `fact.Fact_Returns_Legacy` / `dim.{Customer,Product,SalesRep}_Legacy` (0034, 0037) hold the OLD Profit Plus server's sales and returns, loaded once by `scripts/dwh-legacy-2025-import.ts`; `0043_fact_exchangerate_legacy.sql` adds `fact.Fact_ExchangeRate_Legacy` (USD rates from the old ERP's own `saTasa`, one row per calendar day from the first real rate, `IsCarriedForward = 1` on gap days). `0044_legal_entity_legacy.sql` adds the casa matriz roll-up for them (`Dim_Customer_Legacy.MatrizCode`, `Dim_LegalEntity_Legacy`, `dwh.Load_Dim_LegalEntity_Legacy`); `scripts/dwh-legacy-2025-import.ts --matriz-only` fills it on a load made before 0044. They feed `/analitica-historica` (2020-01-01 → Feb 2026) and are never joined to the current facts/dims.

To (re)load them: apply `0042_truncate_legacy_tables.sql` (**destructive**: empties the five facts/dims and resets their identities; tracked, so it runs once per database; apply it right before the import because the section shows no data in between), then run the import (`bun --env-file=.env.local scripts/dwh-legacy-2025-import.ts`, needs `LEGACY_DB_*`). The import clears `Fact_ExchangeRate_Legacy` itself; after a failed run use `--reset --confirm-db <DW_NAME>` (0042 is tracked and will not run again). `scripts/dwh-legacy-probe.ts` is a read-only look at the old server (invoice/return years, `saTasa` shape) to run beforehand.

## CxC retenciones (0045, 0046, 0047, 0048)

`0045` adds `dim.Dim_Customer.IsRetentionAgent` (from `saCliente.contribu_e`, not `contrib`) and redefines `dwh.Load_Dim_Customer`. `0046` creates `fact.Fact_Invoice_Retention` (one row per non-voided FACT of a retention agent: subtotal, IVA, expected 75% retención, received retención from `Fact_Collections.RetentionIVAAmount`, first/last retención date, month-end deadline) and `dwh.Load_Fact_Invoice_Retention`, a full idempotent MERGE run by `INCREMENTAL_LOAD` and by `dwh:snapshot-load`. `0047` adds `Subtotal`, `VatAmount`, `ExpectedRetention`, `RetentionReceived` and `InvoiceDate` to `fact.Fact_AR_Snapshot` and redefines `dwh.Snapshot_Fact_AR`; snapshots taken before it keep NULL in those columns. Spec: `docs/superpowers/specs/2026-11-26-cxc-iva-retenciones-design.md`. `0048` backfills `InvoiceDate` on snapshots taken before 0047, because every AR snapshot USD figure is now valued at the document's own invoice-date rate (`arInvoiceRateJoin`), not the snapshot date's.
