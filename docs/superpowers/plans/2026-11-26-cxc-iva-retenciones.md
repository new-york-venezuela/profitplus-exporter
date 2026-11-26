# CxC: subtotal / IVA / retenciones Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Split CxC balances into subtotal / IVA / retención (cash vs retención pending), add retención timeliness KPIs and a per-casa-matriz invoice table, drop the weekday chart, and snapshot the new amounts.

**Architecture:** Two new DWH pieces (`Dim_Customer.IsRetentionAgent`, `fact.Fact_Invoice_Retention`) plus new amount columns on `Fact_AR_Snapshot`. Pure rules live in `lib/cxc/retentions.ts` and are shared by the API (aggregation) and tests. `/api/dwh/cxc` gains a `retention` block and `section=clientes`; `tab-cxc.tsx` gets new cards, a retención panel and a bottom table.

**Tech Stack:** Bun, Next.js 16 App Router, `mssql`, SQL Server (DWH migrations in `migrations/dwh/`), Recharts, React Testing Library on happy-dom.

**Spec:** `docs/superpowers/specs/2026-11-26-cxc-iva-retenciones-design.md`

Work on a branch `feat/cxc-retenciones` (create it before Task 1).

## Global Constraints

- Retention agent = `saCliente.contribu_e = 1` (NOT `contrib`, which `Dim_Customer.IsSpecialTaxpayer` mirrors).
- Expected retención = `ROUND(IVA * 0.75, 2)` for agents; `NULL` ("N/A") for everyone else, never 0.
- Retención deadline = end of the invoice's calendar month; `monthsLate = DATEDIFF(month, invoiceDate, registrationDateOrToday)`.
- Subtotal = `saDocumentoVenta.total_neto − monto_imp`; IVA = `monto_imp`. Retención received = `SUM(fact.Fact_Collections.RetentionIVAAmount)` per FACT invoice, dated by `Fact_Collections.DateKey`, `IsVoided = 0`.
- `NULL` USD = "Sin datos", never `$0`. Snapshots taken before the migration keep `NULL` columns, shown as "Sin datos".
- DWH migrations are re-runnable (`IF NOT EXISTS` / `CREATE OR ALTER`); ERP-to-DWH joins carry `COLLATE SQL_Latin1_General_CP1_CI_AS`.
- `/api/dwh/*` never reads ERP tables; every new route path keeps `requireDwhAccess` and returns `{ error: string }` on failure.
- USD for AR amounts uses the SNAPSHOT date's rate (`usdConversionJoin('a', 'SnapshotDateKey')`), as the rest of this route does.
- Spanish UI copy. Retención columns show "N/A" for non-agents.

## Review Focus

1. Invoice with partial cash payment so `saldo < retentionPending`: cash pending floors at 0, never negative.
2. Retención received above expected (a 100% withholder, rounding): pending is 0, never negative, not flagged missing.
3. Invoice with IVA = 0 (all exempt) of an agent: expected 0, NOT counted in "Facturas sin retención".
4. December invoice, reference date in January: `monthsLate` = 1 (year boundary).
5. Casa matriz mixing agent and non-agent stores: retención columns sum agent stores only; "N/A" only when no store is an agent.
6. No snapshot yet, or latest snapshot predates the migration: cards show "Sin datos", table and panels show empty states, no 500.
7. A rate-less snapshot date: USD fields `null`, UI "Sin datos".

---

### Task 1: Pure retención rules

**Files:**
- Create: `lib/cxc/retentions.ts`
- Test: `lib/cxc/__tests__/retentions.test.ts`

**Interfaces:**
- Produces:
  - `RETENTION_RATE = 0.75`
  - `expectedRetention(vat: number | null, isAgent: boolean): number | null`
  - `interface InvoiceInput { saldo: number; subtotal: number | null; vat: number | null; isAgent: boolean; retentionReceived: number | null }`
  - `interface InvoiceSplit { expected: number | null; received: number | null; pending: number | null; cash: number; missing: boolean }`
  - `splitInvoice(i: InvoiceInput): InvoiceSplit`
  - `monthsLate(invoiceDate: string, referenceDate: string): number` (both `YYYY-MM-DD`, result ≥ 0)
  - `type LateBucket = 'en_plazo' | '1' | '2' | '3+'` and `lateBucket(months: number): LateBucket`
  - `weightedRetentionDso(rows: { received: number; days: number }[]): number | null`

- [ ] **Step 1: Write failing tests** in `retentions.test.ts`, with the spec's worked example and the Review Focus cases:
  - `expectedRetention(1.6, true)` is `1.2`; `expectedRetention(1.6, false)` is `null`; `expectedRetention(null, true)` is `null`.
  - `splitInvoice({ saldo: 111.6, subtotal: 110, vat: 1.6, isAgent: true, retentionReceived: 0 })` gives `{ expected: 1.2, received: 0, pending: 1.2, cash: 110.4, missing: true }`.
  - Same invoice with `retentionReceived: 1.2` and `saldo: 110.4` gives `pending: 0, cash: 110.4, missing: false`.
  - Non-agent: `expected/received/pending` all `null`, `cash === saldo`, `missing: false`.
  - Over-received (`retentionReceived: 2`): `pending: 0`, `missing: false`.
  - `saldo: 0.5` with pending 1.2: `cash: 0`, never negative.
  - Agent with `vat: 0`: `expected: 0`, `missing: false`.
  - `monthsLate('2026-12-20', '2026-12-31') === 0`, `('2026-12-20', '2027-01-02') === 1`, `('2026-03-31', '2026-06-01') === 3`, reference before invoice gives `0`.
  - `lateBucket`: 0 → `en_plazo`, 1 → `'1'`, 2 → `'2'`, 3 and 9 → `'3+'`.
  - `weightedRetentionDso([{received: 100, days: 10}, {received: 300, days: 30}]) === 25`; `[]` and all-zero amounts give `null`.
- [ ] **Step 2: Run to fail:** `bun test lib/cxc/__tests__/retentions.test.ts` — Expected: FAIL (module missing).
- [ ] **Step 3: Implement** the module as specified. Round to 2 decimals with `Math.round(x * 100) / 100`; compute `monthsLate` from year/month parts of the strings, not `Date` arithmetic.
- [ ] **Step 4: Run to pass** — Expected: all PASS.
- [ ] **Step 5: Commit**
```bash
git add lib/cxc docs/superpowers
git commit -m "feat(cxc): pure retención rules (split, months late, DSO)"
```

---

### Task 2: `Dim_Customer.IsRetentionAgent` (migration 0045)

**Files:**
- Create: `migrations/dwh/0045_dim_customer_retention_agent.sql`
- Test: `scripts/dwh/__tests__/dim-customer-retention-agent.test.ts`

**Interfaces:**
- Produces: `dim.Dim_Customer.IsRetentionAgent bit NOT NULL DEFAULT 0`, kept current by `dwh.Load_Dim_Customer`.

- [ ] **Step 1: Write failing integration test** following `scripts/dwh/__tests__/fact-ar-snapshot.test.ts` (throwaway `DW_NAME`, `runDwhMigrations()`, `Load_Dim_Customer`). Assert: for every current `Dim_Customer` row, `IsRetentionAgent` equals `ISNULL(saCliente.contribu_e, 0)` read from the ERP pool; the count of agents is greater than 0 and not equal to the count of `IsSpecialTaxpayer = 1` rows when the ERP has any `contrib = 1 AND contribu_e = 0` customer (skip that inequality assertion when it has none).
- [ ] **Step 2: Run to fail:** `bun test --isolate --env-file=.env.local --timeout 30000 scripts/dwh/__tests__/dim-customer-retention-agent.test.ts` — Expected: FAIL (column missing).
- [ ] **Step 3: Write the migration:** add the column if absent; `CREATE OR ALTER dwh.Load_Dim_Customer` as in `0005_dim_customer.sql` (read the latest definition across migrations 0005/0028/0030/0039/0040 first and extend THAT one, do not regress later columns) with `IsRetentionAgent` in the change comparison and the insert, from `src.contribu_e`; finish with an in-place backfill `UPDATE` of all current rows from the ERP (no new SCD version, since the old rows had no such attribute).
- [ ] **Step 4: Run to pass**, plus `bun test --isolate --env-file=.env.local --timeout 30000 scripts/dwh/__tests__/dim-customer.test.ts` to confirm no regression — Expected: PASS.
- [ ] **Step 5: Commit** `feat(dwh): Dim_Customer.IsRetentionAgent from contribu_e`.

---

### Task 3: `fact.Fact_Invoice_Retention` (migration 0046)

**Files:**
- Create: `migrations/dwh/0046_fact_invoice_retention.sql`
- Modify: `lib/dwh/incremental-load-sql.ts` (append `EXEC dwh.Load_Fact_Invoice_Retention;` after `Load_Fact_Collections`)
- Test: `scripts/dwh/__tests__/fact-invoice-retention.test.ts`

**Interfaces:**
- Consumes: `Dim_Customer.IsRetentionAgent` (Task 2), `fact.Fact_Collections.RetentionIVAAmount/DateKey/InvoiceNumber/IsVoided`.
- Produces: table `fact.Fact_Invoice_Retention` — `InvoiceNumber char(20)` (unique), `CustomerKey int`, `InvoiceDateKey int`, `Subtotal`, `VatAmount`, `ExpectedRetention`, `RetentionReceived` (all `decimal(18,2)`), `FirstRetentionDateKey int NULL`, `LastRetentionDateKey int NULL`, `DeadlineDateKey int`, `LoadedAtUtc`; proc `dwh.Load_Fact_Invoice_Retention` (no parameters).

- [ ] **Step 1: Write failing integration test** (same harness as Task 2; also run `Load_Dim_Currency`, `Load_Dim_Customer`, `Load_Dim_Date` equivalents the harness needs, then `Load_Fact_Collections`, then the new proc). Assert against the ERP: row count equals non-voided FACT invoices of `contribu_e = 1` customers that exist in the dimension; for sampled rows `Subtotal + VatAmount = total_neto`; `ExpectedRetention = ROUND(VatAmount * 0.75, 2)`; `RetentionReceived` equals `SUM(Fact_Collections.RetentionIVAAmount)` for that invoice; `DeadlineDateKey` is the last day of the invoice's month; running the proc twice leaves the row count unchanged.
- [ ] **Step 2: Run to fail:** `bun test --isolate --env-file=.env.local --timeout 30000 scripts/dwh/__tests__/fact-invoice-retention.test.ts` — Expected: FAIL.
- [ ] **Step 3: Write the migration:** create table (unique constraint on `InvoiceNumber`, FK to `Dim_Customer`, indexes on `InvoiceDateKey` and `CustomerKey`); `CREATE OR ALTER dwh.Load_Fact_Invoice_Retention` doing a full idempotent `MERGE` of `saDocumentoVenta` rows with `RTRIM(co_tipo_doc) = 'FACT'`, `ISNULL(anulado,0) = 0`, joined to current `Dim_Customer` with `IsRetentionAgent = 1`. Retención totals come from a CTE over `fact.Fact_Collections` (`IsVoided = 0`, grouped by `RTRIM(InvoiceNumber)`, restricted to the FACT `DocumentTypeKey`, since `nro_doc` is not unique across document types). Rows are upserted only; an invoice that is later voided is deleted with `WHEN NOT MATCHED BY SOURCE THEN DELETE` (the source query already excludes voided FACTs), and the idempotency assertion covers both.
- [ ] **Step 4: Run to pass** — Expected: PASS. Then `bun test --isolate --env-file=.env.local --timeout 30000 scripts/dwh/__tests__/full-pipeline-smoke.test.ts` — Expected: PASS.
- [ ] **Step 5: Commit** `feat(dwh): Fact_Invoice_Retention`.

---

### Task 4: Snapshot columns (migration 0047)

**Files:**
- Create: `migrations/dwh/0047_fact_ar_snapshot_vat_retention.sql`
- Modify: `scripts/dwh/__tests__/fact-ar-snapshot.test.ts` (append tests)

**Interfaces:**
- Produces: nullable `decimal(18,2)` columns on `fact.Fact_AR_Snapshot`: `Subtotal`, `VatAmount`, `ExpectedRetention`, `RetentionReceived`. FACT rows get `Subtotal`/`VatAmount` for every customer; `ExpectedRetention`/`RetentionReceived` only for retention agents (`NULL` otherwise). Non-FACT rows: all four `NULL`.

- [ ] **Step 1: Append failing tests** in `fact-ar-snapshot.test.ts`: after `Load_Fact_Collections` and a snapshot, (a) every FACT row has `Subtotal + VatAmount` equal to ERP `total_neto`; (b) rows of agents have `ExpectedRetention = ROUND(VatAmount*0.75,2)` and `RetentionReceived` equal to the `Fact_Collections` sum; (c) non-agent FACT rows and all non-FACT rows have `NULL` retención columns; (d) a snapshot dated before the migration is unaffected (columns stay `NULL`).
- [ ] **Step 2: Run to fail** with the Task 2 command on that file — Expected: FAIL.
- [ ] **Step 3: Write the migration:** `ALTER TABLE ... ADD` guarded by `IF NOT EXISTS (sys.columns)`; `CREATE OR ALTER dwh.Snapshot_Fact_AR` copied from `0012_fact_ar_snapshot.sql` (or its latest redefinition — check later migrations) plus the four columns, with `Subtotal/VatAmount` from `d.total_neto - d.monto_imp` / `d.monto_imp` and retención from a correlated `Fact_Collections` sum (not from `Fact_Invoice_Retention`, so the snapshot does not depend on load order), using the same 0.75 constant and `ROUND`.
- [ ] **Step 4: Run to pass**, then `bun test --isolate --env-file=.env.local --timeout 30000 scripts/dwh/__tests__/fact-collections-due-date.test.ts` — Expected: PASS.
- [ ] **Step 5: Commit** `feat(dwh): snapshot subtotal/IVA/retención columns`.

---

### Task 5: API — retention overview, weekday removal

**Files:**
- Create: `lib/cxc/retention-overview.ts` (pure assembly), `app/api/dwh/cxc/retention-queries.ts` (SQL strings)
- Modify: `app/api/dwh/cxc/route.ts`, `app/(app)/analitica/types.ts`
- Test: `lib/cxc/__tests__/retention-overview.test.ts`, `app/api/dwh/cxc/__tests__/route.test.ts`

**Interfaces:**
- Consumes: Task 1 functions; Task 3/4 tables.
- Produces in `types.ts`:
  - `CxcRetentionOverview { openInvoices: number; invoicesWithoutRetention: number; subtotal: DualAmount | null; vat: DualAmount | null; cashPending: DualAmount | null; retentionPending: DualAmount | null; lateBuckets: { bucket: LateBucket; count: number; amount: DualAmount }[]; dso: { days: number | null; pctInMonth: number | null; invoices: number }; dsoTrend: { month: string; days: number | null; pctInMonth: number | null; invoices: number }[] }`
  - `CxcResponse.retention: CxcRetentionOverview | null` (`null` when there is no snapshot); `weekdayVencimiento`, `WeekdayVencimientoRow` removed.
  - `buildRetentionOverview(rows: OpenInvoiceRow[], cohort: CohortRow[], rate: number | null): CxcRetentionOverview` in `lib/cxc/retention-overview.ts`; `OpenInvoiceRow` = snapshot FACT row (`saldo, subtotal, vat, expected, received, isAgent, invoiceDateIso`) plus `snapshotDateIso`; `CohortRow` = `{ month: string; invoices: number; receivedAmount: number; weightedDays: number | null; inMonthCount: number }`.

- [ ] **Step 1: Write failing tests** `retention-overview.test.ts`: from three hand-built rows (agent missing, agent received, non-agent) assert `openInvoices: 3`, `invoicesWithoutRetention: 1`, `cashPending`/`retentionPending` sums, `lateBuckets` counts by `monthsLate` against `snapshotDateIso`, USD = Bs / rate and `null` when `rate` is `null`; rows whose snapshot columns are `null` make the amount fields `null` rather than 0 (Review Focus 6, 7). In `route.test.ts` keep the two 401 tests and add a third asserting that `route.ts` source (read with `Bun.file`) no longer contains `weekdayVencimiento`.
- [ ] **Step 2: Run to fail:** `bun test lib/cxc/__tests__/retention-overview.test.ts app/api/dwh/cxc/__tests__/route.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement.** Delete `WEEKDAY_VENCIMIENTO_QUERY`, `WEEKDAY_ES_LABELS`, the weekday mapping and its import/type. In `retention-queries.ts` write (a) the latest-snapshot open-FACT rows query (`IsCreditNote = 0`, `DocumentTypeKey` FACT, joined to `Dim_Customer` for the agent flag), (b) the snapshot-date rate query using `usdConversionJoin`, (c) the cohort query over `Fact_Invoice_Retention` filtered by `buildDateWhereClause(dateRange, 'r', 'InvoiceDateKey')` grouped by `LEFT(CAST(InvoiceDateKey AS varchar(8)),6)`, returning `invoices`, `receivedAmount`, amount-weighted days from `InvoiceDateKey` to `LastRetentionDateKey`, and the count whose `LastRetentionDateKey <= DeadlineDateKey`. The route runs them in the existing `Promise.all` style and sets `retention` via `buildRetentionOverview`.
- [ ] **Step 4: Run to pass**, then `bunx tsc --noEmit` — Expected: PASS, no type errors (the tab still references the removed field; fix in Task 7, so run tsc after Task 7 if it fails only there).
- [ ] **Step 5: Commit** `feat(cxc): retention overview API, drop weekday query`.

---

### Task 6: API — `section=clientes`

**Files:**
- Create: `lib/cxc/clientes-rows.ts`
- Modify: `app/api/dwh/cxc/route.ts`, `app/api/dwh/cxc/retention-queries.ts`, `app/(app)/analitica/types.ts`
- Test: `lib/cxc/__tests__/clientes-rows.test.ts`, `app/api/dwh/cxc/__tests__/route.test.ts`

**Interfaces:**
- Produces in `types.ts`:
  - `CxcInvoiceRow { number: string; customerName: string; invoiceDate: string; saldo: DualAmount; subtotal: DualAmount | null; vat: DualAmount | null; retentionPending: DualAmount | null; monthsLate: number | null; missing: boolean }`
  - `CxcClientRow { key: string; name: string; rif: string | null; stores: number; agentStores: number; openInvoices: number; withoutRetention: number; subtotal: DualAmount | null; vat: DualAmount | null; retentionPending: DualAmount | null; cashPending: DualAmount | null; worstMonthsLate: number | null; invoices: CxcInvoiceRow[] }`
  - `CxcClientesResponse { rows: CxcClientRow[] }`
  - `buildClientRows(rows: ClientInvoiceSqlRow[], rate: number | null): CxcClientRow[]` in `lib/cxc/clientes-rows.ts`. `retentionPending`, `worstMonthsLate` are `null` (N/A) when `agentStores === 0`. Sorted by `retentionPending` desc (nulls last), then `saldo` desc.

- [ ] **Step 1: Write failing tests** `clientes-rows.test.ts`: (a) two stores, one agent one not → one row, `stores: 2`, `agentStores: 1`, retención sums only agent invoices, non-agent invoice still listed with `retentionPending: null` (Review Focus 5); (b) no agent store → `retentionPending: null`, `worstMonthsLate: null`; (c) invoice with `vat: 0` agent → `missing: false` (Focus 3); (d) ordering; (e) `rate: null` → every `usd` null. Route test: 401 for `section=clientes`.
- [ ] **Step 2: Run to fail:** `bun test lib/cxc/__tests__/clientes-rows.test.ts app/api/dwh/cxc/__tests__/route.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement.** Query: latest-snapshot FACT rows (all customers, `IsCreditNote = 0`) via `getDimensionSpec(clienteDimension)` join and group keys (use `spec.valueExpr` for `key`, `spec.labelExpr` for `name`), plus `Dim_Customer.LegalEntityRIF` and the customer name per invoice. The handler mirrors `handleDebtConcentration` and returns `{ rows: [] }` when there is no snapshot. Add the `section === 'clientes'` branch next to `debtConcentration`.
- [ ] **Step 4: Run to pass** — Expected: PASS.
- [ ] **Step 5: Commit** `feat(cxc): per-casa-matriz invoice/retención rows`.

---

### Task 7: UI — cleanup, KPI cards, retención panel

**Files:**
- Modify: `app/(app)/analitica/tabs/tab-cxc.tsx`
- Create: `app/(app)/analitica/components/cxc/retention-panel.tsx`
- Test: `app/(app)/analitica/components/__tests__/cxc-retention-panel.test.tsx`

**Interfaces:**
- Consumes: `CxcRetentionOverview`, `KpiCard` from `components/kpi-card.tsx`, `money`/`moneyLabel` from `lib/format`.
- Produces: `RetentionPanel({ data, currency }: { data: CxcRetentionOverview | null; currency: Currency })` — renders the months-late buckets (en plazo / 1 / 2 / 3+ meses) and the retención DSO trend (line chart, one point per month, `null` days = gap); `null` data or empty trend shows `EmptyState` text "Sin datos disponibles todavía.".

- [ ] **Step 1: Write failing component test** (import `screen` from `test/dom-setup` first; follow `components/__tests__/clientes-kpi-strip.test.tsx`): renders the four bucket labels with counts and a "Sin datos" amount when `usd` is `null` in USD mode; renders the empty state for `data = null`.
- [ ] **Step 2: Run to fail:** `bun test --isolate "app/(app)/analitica/components/__tests__/cxc-retention-panel.test.tsx"` — Expected: FAIL.
- [ ] **Step 3: Implement.** In `tab-cxc.tsx`: delete the "Cobros por día de semana…" `ChartCard` and every import/variable only it used (`BarChart`/`Bar` stay if the aging chart uses them; check, remove unused). Replace the top KPI row with: Saldo total · Efectivo esperado · Retenciones por recibir · Facturas impagas · Facturas sin retención · Retención DSO (subtitle "% recibido en el mes"). Put `RetentionPanel` after the aging section. Amounts from `data.retention` that are `null` render "Sin datos".
- [ ] **Step 4: Run to pass**, then `bunx tsc --noEmit` and `bun run test:components` — Expected: PASS, no type errors.
- [ ] **Step 5: Commit** `feat(cxc): retención KPIs and panel, remove weekday chart`.

---

### Task 8: UI — customer table

**Files:**
- Create: `app/(app)/analitica/components/cxc/clientes-table.tsx`
- Modify: `app/(app)/analitica/tabs/tab-cxc.tsx`
- Test: `app/(app)/analitica/components/__tests__/cxc-clientes-table.test.tsx`

**Interfaces:**
- Consumes: `CxcClientesResponse`, shared `DataTable` (`components/clientes/data-table.tsx`, with `renderExpanded`/`isExpandable`/`exportFile`/`searchText`).
- Produces: `CxcClientesTable({ rows, currency }: { rows: CxcClientRow[]; currency: Currency })`.

- [ ] **Step 1: Write failing test:** two rows, one agent and one non-agent; asserts the non-agent's retención cells read "N/A"; the agent's "Facturas sin retención" count shows; expanding a row lists invoice numbers with `monthsLate` and a "Sin retención" flag; USD `null` → "Sin datos".
- [ ] **Step 2: Run to fail** (same command shape as Task 7) — Expected: FAIL.
- [ ] **Step 3: Implement** columns: Casa matriz (name + RIF), Facturas abiertas, Sin retención, Subtotal, IVA, Retención pendiente, Efectivo pendiente, Peor atraso (meses). Default sort Retención pendiente desc; search by name/RIF; CSV export. In `tab-cxc.tsx` fetch `section=clientes` with `clienteDimension` (same pattern as the debt-concentration effect: its own loading/error state) and render the section titled "Clientes: facturas y retenciones" at the bottom, reusing the existing dimension toggle.
- [ ] **Step 4: Run to pass**, then `bunx tsc --noEmit` and `bun run test:components` — Expected: PASS.
- [ ] **Step 5: Commit** `feat(cxc): customer invoice/retención table`.

---

### Task 9: Snapshot job, docs, reconciliation

**Files:**
- Modify: `scripts/dwh-snapshot-load.ts` (run `EXEC dwh.Load_Fact_Invoice_Retention;` before `EXEC dwh.Snapshot_Fact_AR;`), `AGENTS.md` (new "CxC retenciones" section and directory-map lines), `docs/DATA_WAREHOUSE_GUIDE.md`, `migrations/dwh/README.md`, `content/help/analitica-definiciones.md` (definitions of retención pendiente, atraso en meses, retención DSO)
- Create: `scripts/cxc-retention-reconcile.ts` (read-only; `bun run cxc:reconcile`, add the script to `package.json`)

- [ ] **Step 1:** Make the script edits. The reconcile script prints, for the latest snapshot, DWH vs ERP totals of open FACT subtotal, IVA and retención pending per `contribu_e` flag and exits 1 when any differs by more than 0.01.
- [ ] **Step 2: Verify:** `bun run cxc:reconcile` against the local DB — Expected: exit 0 (note local data is stale; flag that a production run is still owed). Then `bun run test` — Expected: PASS apart from suites that require a disposable DWH.
- [ ] **Step 3: Commit** `docs(cxc): retenciones docs, snapshot job order, reconcile script`.
