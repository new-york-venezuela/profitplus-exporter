# Precios de insumos Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Per-item USD price table (last purchase vs 2-month average) for the user's raw-material/packaging list, from the current and legacy ERPs, shown in an Analítica tab (current ERP) and exported as a full Excel (current + legacy) by a CLI.

**Architecture:** A pure rules/builder module in `lib/purchase-prices/` fed by raw purchase lines and a rate table. A thin SQL reader supplies those inputs from either ERP. A committed, hand-reviewed mapping CSV links each lista item to ERP article codes. The tab (via an API route) and the CLI share the same builder and workbook writer.

**Tech Stack:** Bun, Next.js 16 App Router, `mssql`, `xlsx` (already a dependency), React Testing Library on happy-dom, `bun test`.

**Spec:** `docs/superpowers/specs/2026-12-03-purchase-prices-design.md`

## Global Constraints

- Read-only against both ERPs. No DWH, no new SQLite tables, no mapping UI.
- The running app never imports `lib/purchase-prices/legacy-pool.ts` (CLI only). `LEGACY_DB_*` env vars.
- `cost_unit` is BSD always; `cost_unit_om` is the original currency (USD). USD invoice price = `cost_unit_om`; BSD invoice price = `cost_unit` / USD `saTasa.tasa_v` on the latest date on or before `fec_emis`.
- Currency codes: current `BSD`/`USD`/`BS`; legacy `BSD`/`US$`/`BS`. `BS` and legacy invoices before `2021-10-01` → "Sin datos".
- A missing price is `null` and renders "Sin datos", never `0`.
- Unit filter: only lines whose `co_uni` equals the mapping `unidad` (`KG`|`LTS`|`UNID`).
- Source choice per item: any accepted current line → current only; else legacy; else "Sin compras".
- Average = quantity-weighted over the 60 days ending at the item's last purchase date (inclusive).
- Stray lines: line total (price × quantity) under 0.25 USD, or USD price > 5× above/below the item's median → discarded and listed.
- Agua: `precio_fijo_usd` = 0.5 (USD per kg, assumed). Harina integral is not in the mapping.
- `char` columns are `RTRIM`med in SQL; user-controlled values use `.input()`.
- API route lives at `app/api/precios-insumos/route.ts`, gated with `requireDwhAccess`; the tab's page gate already is `'dwh'`.
- Work on branch `feat/purchase-prices`; commit per task only when the user has agreed to commits; never push.
- UI strings in Spanish; code in English.

## Review Focus

- USD invoice with `cost_unit_om` null/0 → price `null` ("Sin datos"), never `$0` (Task 1).
- Item whose lines are all discarded → listed in "Sin compras", no price row of zeros (Task 2).
- Single purchase in window → average equals last, count 1 (Task 1).
- Two purchases on the same date → last = highest `reng_num`, deterministic (Task 1).
- Invoice dated before the first `saTasa` row on either ERP → `sin_tasa`, "Sin datos" (Task 1).
- Mapping CSV saved by Excel: BOM, `;`/`,` list separators, decimal comma (`0,5`), stripped leading zeros in codes → parse tolerantly, and unknown codes are an error, not silently skipped (Task 3).
- Tab is opened by a user without the `dwh` module → API 403 (Task 7).

## File Structure

| File | Responsibility |
|---|---|
| `lib/purchase-prices/types.ts` | All shared types |
| `lib/purchase-prices/rules.ts` | Pure: price in USD, unit/stray filtering, source choice, last price, window average, per-piece |
| `lib/purchase-prices/rates.ts` | Pure: `buildRateLookup` |
| `lib/purchase-prices/build.ts` | Pure: assembles `PriceTable` from mapping + lines + rates |
| `lib/purchase-prices/mapping.ts` | CSV reader + `validateMapping` |
| `lib/purchase-prices/draft.ts` | Pure: proposes a draft mapping by name matching |
| `lib/purchase-prices/erp-reader.ts` | SQL: `fetchPurchaseLines`, `fetchUsdRates`, `fetchKnownArticles` |
| `lib/purchase-prices/legacy-pool.ts` | CLI-only legacy pool |
| `lib/purchase-prices/workbook.ts` | `buildPriceWorkbook(table): Buffer` (4 sheets) |
| `scripts/purchase-prices-export.ts`, `scripts/purchase-prices-draft-mapping.ts` | CLIs |
| `app/api/precios-insumos/route.ts` | JSON / xlsx for the tab |
| `app/(app)/analitica/tabs/tab-precios-insumos.tsx` | Tab |
| `data/purchase-prices/lista.txt`, `mapping.csv` | The user's list; reviewed mapping |

---

### Task 1: Pure rules

**Files:**
- Create: `lib/purchase-prices/types.ts`, `lib/purchase-prices/rules.ts`
- Test: `lib/purchase-prices/__tests__/rules.test.ts`
- Modify: `lib/dates.ts` (add `addDaysKey(key: string, days: number): string` for `YYYY-MM-DD` if absent)

**Interfaces:**
- Produces (`types.ts`):
  - `type Source = 'actual' | 'legacy'`
  - `interface PurchaseLine { source: Source; docNum: string; renglon: number; coArt: string; artDes: string; coUni: string; coMone: string; fecEmis: string /* YYYY-MM-DD */; costUnitBsd: number; costUnitOm: number | null; quantity: number; supplier: string | null }`
  - `interface MappingRow { nombre: string; categoria: 'Insumo' | 'Empaque'; unidad: 'KG' | 'LTS' | 'UNID'; coArtActual: string[]; coArtLegacy: string[]; nota: string; precioFijoUsd: number | null; gramosPorPieza: number | null; unidadesPorPaquete: number | null }`
  - `type DiscardReason = 'unidad' | 'atipica' | 'moneda' | 'fecha' | 'sin_tasa'`
  - `interface PricedLine extends PurchaseLine { priceUsd: number }`
  - `type RateFor = (source: Source, dateKey: string) => number | null`
- Produces (`rules.ts`):
  - `priceLineUsd(line: PurchaseLine, rateFor: RateFor): { priceUsd: number } | { reason: 'moneda' | 'fecha' | 'sin_tasa' }`
  - `filterLines(lines: PurchaseLine[], unidad: MappingRow['unidad'], rateFor: RateFor): { accepted: PricedLine[]; discarded: { line: PurchaseLine; reason: DiscardReason }[] }`
  - `chooseSource(accepted: PricedLine[]): Source | null`
  - `lastPurchase(lines: PricedLine[]): PricedLine | null`
  - `windowAverage(lines: PricedLine[], last: PricedLine): { avgUsd: number; count: number }`
  - `perPieceUsd(priceUsd: number | null, m: Pick<MappingRow, 'unidad' | 'gramosPorPieza' | 'unidadesPorPaquete'>): number | null`

- [ ] **Step 1: Write failing tests** in `rules.test.ts`, each with exact assertions:
  - `priceLineUsd` USD line (`coMone 'USD'`, `costUnitOm 0.77778`) → `{ priceUsd: 0.77778 }`; legacy `'US$'` same.
  - BSD line `costUnitBsd 1674`, `rateFor` → 930 → `1674/930`.
  - `costUnitOm` null or 0 on a USD line → `{ reason: 'sin_tasa' }`.
  - `coMone 'BS'` → `moneda`; legacy BSD line dated `2021-09-30` → `fecha`; `rateFor` returning null → `sin_tasa`.
  - `filterLines`: line with `coUni 'SAC'` on a `KG` item → discarded `unidad`; qty 1 on a `KG` item → `atipica`; qty 1 on a `UNID` item is kept; a KG line at 5.1× the median of three normal lines → `atipica`; with fewer than 3 priced lines no median rule is applied.
  - `chooseSource`: any `actual` → `'actual'`; only legacy → `'legacy'`; empty → `null`.
  - `lastPurchase`: latest `fecEmis` wins; same date → higher `renglon`.
  - `windowAverage`: lines at 0, 30 and 61 days before last → only the first two counted; weights by quantity (qty 100 @1.0 and qty 300 @2.0 → 1.75, count 2); single line → avg equals its price, count 1.
  - `perPieceUsd`: `KG` + `gramosPorPieza 4`, price 8 → 0.032; `unidadesPorPaquete 500`, price 25 → 0.05; neither → `null`; price `null` → `null`.

- [ ] **Step 2: Run** `bun test --env-file=.env.local lib/purchase-prices/__tests__/rules.test.ts` → FAIL (module missing).

- [ ] **Step 3: Implement** `types.ts` and `rules.ts` per the signatures. USD codes are `'USD'` and `'US$'`. Median is over lines that already have a price and the right unit.

- [ ] **Step 4: Run** the same command → PASS.

- [ ] **Step 5: Commit** `feat(purchase-prices): pure pricing rules`.

### Task 2: Rate lookup and table builder

**Files:**
- Create: `lib/purchase-prices/rates.ts`, `lib/purchase-prices/build.ts`
- Test: `lib/purchase-prices/__tests__/rates.test.ts`, `build.test.ts`

**Interfaces:**
- Consumes: Task 1 types and `filterLines`, `chooseSource`, `lastPurchase`, `windowAverage`, `perPieceUsd`.
- Produces:
  - `interface RateRow { date: string; rate: number }`
  - `buildRateLookup(tables: { actual: RateRow[]; legacy: RateRow[] }): RateFor` — latest rate on or before the date in the line's own table; otherwise the other table; otherwise `null`.
  - `interface PriceRow { nombre: string; categoria: string; unidad: string; estado: 'ok' | 'fijo' | 'sin_compras'; fuente: Source | 'fijo' | null; nota: string; lastPriceUsd: number | null; lastDate: string | null; lastSupplier: string | null; lastDoc: string | null; lastArticle: string | null; avgPriceUsd: number | null; avgCount: number; diffPct: number | null; lastPerPieceUsd: number | null; avgPerPieceUsd: number | null }`
  - `interface PriceTable { rows: PriceRow[]; sinCompras: { nombre: string; motivo: string }[]; descartados: { nombre: string; source: Source; docNum: string; coArt: string; fecEmis: string; coUni: string; quantity: number; reason: DiscardReason }[]; candidatos: { source: Source; coArt: string; artDes: string; lastDate: string; lines: number }[] }`
  - `buildPriceTable(input: { mapping: MappingRow[]; lines: PurchaseLine[]; rateFor: RateFor; includeLegacy: boolean }): PriceTable`

- [ ] **Step 1: Write failing tests.**
  - `rates.test.ts`: own-table lookup picks the latest date ≤ query; a date before the first row of the own table falls back to the other table; no rows anywhere → `null`.
  - `build.test.ts`:
    - item with current and legacy lines → `fuente 'actual'`, legacy ignored;
    - item with only legacy → `'legacy'`, absent when `includeLegacy: false` (goes to `sinCompras`);
    - item mapped to three current articles (Extra Especial) → last purchase is the latest across all three and `lastArticle` names its code;
    - `precioFijoUsd 0.5` → `estado 'fijo'`, `lastPriceUsd 0.5`, no dates;
    - all lines discarded → in `sinCompras`, no row with prices, and every dropped line in `descartados`;
    - `diffPct` = last/avg − 1, `null` when avg missing;
    - unmapped purchased articles appear in `candidatos` with last date and line count; mapped ones do not;
    - mapping `nota` is copied to the row.

- [ ] **Step 2: Run** `bun test --env-file=.env.local lib/purchase-prices/__tests__/` → FAIL.
- [ ] **Step 3: Implement** `rates.ts` and `build.ts`. Match article codes by `trim().toLowerCase()`. Items with `estado 'sin_compras'` still get a `PriceRow` with nulls so the Precios sheet lists the whole lista in lista order.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(purchase-prices): rate lookup and table builder`.

### Task 3: Mapping reader, validation, and the reviewed mapping (user gate)

**Files:**
- Create: `lib/purchase-prices/mapping.ts`, `lib/purchase-prices/draft.ts`, `data/purchase-prices/lista.txt`, `scripts/purchase-prices-draft-mapping.ts`
- Test: `lib/purchase-prices/__tests__/mapping.test.ts`, `draft.test.ts`

**Interfaces:**
- Consumes: `MappingRow`.
- Produces:
  - `parseMappingCsv(text: string): MappingRow[]` — strips BOM, accepts `,` or `;` delimiter at header level, list cells split on `;`, numbers accept `0,5`.
  - `validateMapping(rows: MappingRow[], known: { actual: Set<string>; legacy: Set<string> }): string[]` — error messages for unknown codes and rows with no codes, no `precioFijoUsd` and not marked in `nota` as `SIN COMPRAS`.
  - `draftMapping(lista: string[], actual: { coArt: string; artDes: string; coUni: string }[], legacy: same): { row: MappingRow; revisar: 'exacto' | 'aproximado' | 'sin_match'; candidatos: string }[]` — normalizes accents/case/punctuation; `exacto` only when normalized names are equal.
  - CSV columns: `nombre,categoria,unidad,co_art_actual,co_art_legacy,nota,precio_fijo_usd,gramos_por_pieza,unidades_por_paquete`.

- [ ] **Step 1: Write failing tests.** `parseMappingCsv` with a BOM, `;` delimiter, `0,5` decimal and multi-code cell `0000084;0000170`; `validateMapping` flags an unknown code and an empty row; `draftMapping` marks "Ajo" ↔ "Ajo" `exacto`, "AC. SORBICO" ↔ "Acido Sorbico" `aproximado`, and an unmatched name `sin_match`, never auto-picking two articles for one name.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Create `data/purchase-prices/lista.txt`** with the user's list (one name per line, trimmed, original order and spelling), excluding `HARINA INTEGRAL`.
- [ ] **Step 6: Implement `scripts/purchase-prices-draft-mapping.ts`** (`bun run purchase-prices:draft-mapping`): reads both ERPs' purchased articles (Task 4 reader), writes `data/purchase-prices/mapping.draft.csv` plus a `revisar` and `candidatos` column. Never writes `mapping.csv`.
- [ ] **Step 7: Run it, apply the user's decisions by editing the draft** — Harina panadera → `0000084` only; Harina Extra Especial → `0000170` plus Atlas/Doña Mara Extra Especial codes found in the ERP (list them for the user); Aceite de soya → girasol codes, `nota` "Sustituto: aceite de girasol"; Agua `precio_fijo_usd 0.5`; Huevo no legacy code; bobinas get `gramos_por_pieza` left blank for the user.
- [ ] **Step 8: GATE — show the user the table of non-`exacto` matches and wait for corrections.** Then save as `data/purchase-prices/mapping.csv`, run `validateMapping` against the live ERPs, and fix all errors.
- [ ] **Step 9: Commit** `feat(purchase-prices): mapping reader, draft tool and reviewed mapping`.

### Task 4: ERP reader and legacy pool

**Files:**
- Create: `lib/purchase-prices/erp-reader.ts`, `lib/purchase-prices/legacy-pool.ts`
- Test: `lib/purchase-prices/__tests__/erp-reader.test.ts` (pure mapping of recordset rows only; no DB)

**Interfaces:**
- Consumes: `PurchaseLine`, `RateRow`, a `sql.ConnectionPool`.
- Produces:
  - `fetchPurchaseLines(pool: sql.ConnectionPool, source: Source): Promise<PurchaseLine[]>` — non-voided (`ISNULL(f.anulado,0)=0`) `saFacturaCompra` ⨝ `saFacturaCompraReng` ⨝ `saArticulo`, left join the supplier table for the name (confirm its table and column names via `INFORMATION_SCHEMA` first), `RTRIM` on char columns, `fec_emis` returned as `YYYY-MM-DD`.
  - `fetchUsdRates(pool: sql.ConnectionPool): Promise<RateRow[]>` — `saTasa` rows where `co_mone IN ('USD','US$')`, ascending.
  - `fetchKnownArticles(pool: sql.ConnectionPool): Promise<{ coArt: string; artDes: string; coUni: string }[]>` — distinct purchased articles.
  - `getLegacyPool(): Promise<sql.ConnectionPool>` using `LEGACY_DB_*`, same options as `scripts/dwh-legacy-2025-import.ts`.
  - exported pure `toPurchaseLine(row: Record<string, unknown>, source: Source): PurchaseLine`.

- [ ] **Step 1: Test** `toPurchaseLine` trims strings, converts a `Date` to `YYYY-MM-DD` using UTC parts (the ERP returns midnight-UTC dates), maps `cost_unit_om` null → `null`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Smoke check** (not a test): print line counts per source from both ERPs; expect ~current thousands, legacy more, no exceptions.
- [ ] **Step 6: Commit** `feat(purchase-prices): ERP reader`.

### Task 5: Workbook writer

**Files:**
- Create: `lib/purchase-prices/workbook.ts`
- Test: `lib/purchase-prices/__tests__/workbook.test.ts`

**Interfaces:**
- Consumes: `PriceTable`.
- Produces: `buildPriceWorkbook(table: PriceTable): Buffer` — sheets `Precios`, `Sin compras`, `Descartados`, `Candidatos` (exact names). In `Precios`: null numbers render the text `Sin datos`; `estado 'fijo'` renders fuente `Fijo`; the `nota` column is present; `diffPct` is a number formatted as percent by the header label "Dif. último vs prom. (%)".

- [ ] **Step 1: Test** by reading the buffer back with `XLSX.read`: four sheets in order; a row with `lastPriceUsd null` has `Sin datos` in the price cells (not `0`, not empty); a numeric price stays numeric.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** with the `xlsx` package (`aoa_to_sheet`, column widths). **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(purchase-prices): xlsx workbook`.

### Task 6: CLI and the full report

**Files:**
- Create: `scripts/purchase-prices-export.ts`
- Modify: `package.json` (scripts `purchase-prices:export`, `purchase-prices:draft-mapping`)

**Interfaces:**
- Consumes: Tasks 2–5.
- Produces: `bun run purchase-prices:export [-- --out <path>]`; default output `data/purchase-prices/precios-insumos-YYYY-MM-DD.xlsx`; refuses to overwrite an existing file (exit 2); `--no-legacy` builds the tab's variant; exit 1 on mapping validation errors (prints them).

- [ ] **Step 1: Implement** the CLI: read mapping → `validateMapping` → fetch lines and rates from both ERPs → `buildPriceTable({ includeLegacy: true })` → `buildPriceWorkbook` → write file. Print counts per sheet.
- [ ] **Step 2: Run** `bun run purchase-prices:export` and check: Aveiro flour last price ≈ 0.78 USD/kg, Aceite de girasol ≈ 3.7–3.9 USD/L order of magnitude, azúcar last purchase is a KG line, Huevo from current only, Agua 0.5 `Fijo`.
- [ ] **Step 3: Give the user the file path and a summary** (rows with prices, Sin compras count, Descartados count) and wait for feedback; mapping corrections go back through Task 3's CSV.
- [ ] **Step 4: Commit** `feat(purchase-prices): export CLI`.

### Task 7: API route and Analítica tab

**Files:**
- Create: `app/api/precios-insumos/route.ts`, `app/(app)/analitica/tabs/tab-precios-insumos.tsx`
- Modify: `app/(app)/analitica/lib/tab-keys.ts` (key `'precios-insumos'`, label `'Precios de insumos'`), `app/(app)/analitica/analitica-client.tsx` (`TAB_COMPONENTS`), any existing test that enumerates `TAB_KEYS`
- Test: `app/api/precios-insumos/__tests__/route.test.ts`, `app/(app)/analitica/tabs/__tests__/tab-precios-insumos.test.tsx`

**Interfaces:**
- Consumes: `requireDwhAccess(request)`, `getPool()`, Tasks 2–5, `data/purchase-prices/mapping.csv`.
- Produces: `GET /api/precios-insumos` → `PriceTable` JSON (`includeLegacy: false`); `?format=xlsx` → workbook download; errors as `{ error: string }` with `captureException`; `export const dynamic = 'force-dynamic'`.

- [ ] **Step 1: Route test** (mock access and builder): no session → 401; session without `dwh` → 403; `dwh` user → 200 with `rows`; `?format=xlsx` → `Content-Type` `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`.
- [ ] **Step 2: Component test** (RTL, follow `app/(app)/analitica/components/__tests__/`): a row with `lastPriceUsd: null` renders "Sin datos" and not `$0`; a `fijo` row shows a "Fijo" badge; the categoría filter hides rows; search by name works.
- [ ] **Step 3: Run** both → FAIL.
- [ ] **Step 4: Implement** the route, the tab (table sortable by name/last/avg/diff, categoría select (small enum, native `<select>`), search box, "Exportar a Excel" link to `?format=xlsx`, note "Siempre en USD · promedio de los 60 días hasta la última compra · solo ERP actual"), and the registry entries.
- [ ] **Step 5: Run** `bun run test:components` and the route test → PASS; `bun run build` type-checks.
- [ ] **Step 6: Visual check** with `bun dev` (use the `run` skill): open `/analitica?tab=precios-insumos`, confirm the table loads and export downloads.
- [ ] **Step 7: Commit** `feat(purchase-prices): API route and Analítica tab`.

### Task 8: Live check, docs, and test wiring

**Files:**
- Create: `__tests__/integration/purchase-prices.integration.test.ts`
- Modify: `package.json` (`test:purchase-prices-erp`, add `--path-ignore-patterns='**/purchase-prices.integration.test.ts'` to `test` and `test:unit`), `AGENTS.md` (Directory Map entry and a short "Precios de insumos" section), `INSTRUCTIONS.md` only if it lists CLI commands

- [ ] **Step 1: Write the read-only integration test**: pick one known USD invoice line (Aveiro, 2026-11-18, qty 1350) from the current ERP and assert `priceLineUsd` ≈ `0.77778` (4 decimals) and equals `cost_unit / tasa` within 0.001; assert BSD-invoice price for azúcar 2026-11-24 equals `1674.0773 / rate` using the live `saTasa`.
- [ ] **Step 2: Run** `bun run test:purchase-prices-erp` → PASS.
- [ ] **Step 3: Update `AGENTS.md`** with the invariants from Global Constraints (cost_unit is BSD, USD source `cost_unit_om`, current-wins, Sin datos, CLI-only legacy).
- [ ] **Step 4: Run** `bun run test` and `bun run build` → all pass.
- [ ] **Step 5: Commit** `docs/test: purchase prices live check and AGENTS notes`.
