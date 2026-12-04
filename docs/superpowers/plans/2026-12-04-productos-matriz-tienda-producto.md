# Productos › Matriz tienda × producto Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a `Matriz` view to Productos (stores × products, drillable on both axes, units with an "under 50 % of expected" flag at Tienda × SKU) and remove the old product × group matrix.

**Architecture:** One new API section returns filtered, sparse Tienda × SKU units plus server-computed `expected`; pure TypeScript modules build the row/column trees, roll-ups and flags in the browser (approach B of the spec). Expected units come from a pure peer/median module fed by an all-stores query.

**Tech Stack:** Next.js 16 App Router, Bun test (`bun test`, happy-dom component tests), `mssql` via `getDwhPool()`, URL-synced state hooks.

**Spec:** `docs/superpowers/specs/2026-12-04-productos-matriz-tienda-producto-design.md`

## Global Constraints

- Units = `Fact_Sales.QuantitySold`, `IsVoided = 0`, gross (no returns netted). Currency toggle is irrelevant to this view.
- `GAP_THRESHOLD = 0.5`, `MIN_EXPECTED_UNITS = 1`, `MIN_PEERS = 5` (import from `lib/prospect/peers.ts`).
- Flag only at Tienda × SKU; rolled-up cells are raw units (no expected, no flag, no colour scale).
- Expected = `totalUnits(S) × median over peers of units(P,K)/totalUnits(P)`; peers = other active (`IsInactive = 0`), non-consignment, segment-bearing stores with sales in the period, same segmento AND route (≥5), else same segmento (≥5), else `null` ("Sin datos"). A store with no route skips the route tier; a "Sin grupo" store, an inactive store and a consignment root get `null` and are never peers.
- Peers, store totals and the median ignore the seller / ruta / segmento / línea / tienda filters; they depend only on the period.
- Columns = SKUs with sales in the period across ALL stores, narrowed only by product filters (`lineas`, `sublineas`, `categoria`, `q`). Rows = stores passing the store filters (`grupo`, `ruta`, `vendedor`, `tienda`) with sales in the period.
- A cell is returned when `units > 0` OR `expected >= MIN_EXPECTED_UNITS`. If the returned set exceeds `MAX_MATRIX_CELLS` the API answers HTTP 422 `{ error, code: 'too_large', stores, skus }`.
- Segment, route and seller always come from the customer's CURRENT `Dim_Customer` row (`IsCurrent = 1`, by `CustomerCode`). Seller = `Dim_SalesRep` via `cur.DefaultSalesRepCode = r.SalesRepCode`. Cliente = legal entity (`CLIENT_ID_EXPR` in `app/api/dwh/productos/route.ts`). A casa matriz appears under every segmento where it has stores.
- Every user-controlled SQL value uses `.input()`. Page and API are both gated on `'dwh'` (`requireDwhAccess`). Error bodies are `{ error: string }`.
- Flags need an icon AND text, never colour alone; expand buttons use `aria-expanded`.
- URL params (defaults omitted): `vista=catalogo|matriz`, `mfilas=segmento|cliente|tienda` (default `segmento`), `mcols=linea|sublinea|sku` (default `linea`), `vendedor=<SalesRepKey>`, `ruta=<RouteNumber>`, `bajo=1`. Existing: `grupo`, `lineas`, `sublineas`, `categoria`, `q`, `tienda`. The old `matriz=0` is ignored.
- Run tests with `bun test --isolate --env-file=.env.local <path>`; component tests import `screen` from `test/dom-setup` first (see AGENTS.md "Testing Notes").

## Review Focus

- A casa matriz with stores in two segmentos: appears under both, each sub-total equals its visible stores.
- Store with no route, in "Sin grupo", inactive, or a consignment root: `expected` is `null`/route tier skipped as per Global Constraints, never a flag, never 0.
- A SKU that most peers do not buy: median share 0 → expected 0 → never flagged (and not returned unless units > 0).
- Changing `vendedor`/`ruta`/`grupo` never changes any `expected` value for the same store × SKU.
- Result over `MAX_MATRIX_CELLS`: UI shows the refine-filters message with the store × product counts, no table.
- Empty period / filters matching no store: empty state, no crash; a one-store chain still shows its Cliente row.

---

### Task 1: Expected-units module (pure)

**Files:**
- Create: `lib/productos/matriz-expected.ts`
- Test: `lib/productos/__tests__/matriz-expected.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export const GAP_THRESHOLD = 0.5;
  export const MIN_EXPECTED_UNITS = 1;
  export interface PeerStore { code: string; segmentCode: string | null; route: number | null; inactive: boolean; consignment: boolean }
  export interface StoreSkuUnits { store: string; sku: string; units: number }
  export interface PeerContext { /* opaque, built once per request */ }
  export function buildPeerContext(stores: PeerStore[], units: StoreSkuUnits[]): PeerContext;
  export function expectedUnits(ctx: PeerContext, storeCode: string, sku: string): number | null;
  export type CellFlag = 'bajo' | 'sin_compras' | null;
  export function flagOf(units: number, expected: number | null): CellFlag;
  ```

- [ ] **Step 1: Write failing tests** (`matriz-expected.test.ts`), each with small hand-computed fixtures:
  - `expectedUnits` = store total × median peer share (e.g. 6 same-route peers with SKU shares 0.1,0.1,0.2,0.2,0.3,0.3 → median 0.2; store total 100 → 20).
  - fewer than 5 route peers falls back to segmento peers; fewer than 5 there too → `null`.
  - store with `route: null` uses the segmento tier directly; `segmentCode: null` → `null`; inactive store and consignment store → `null`; inactive/consignment/null-segment stores never count as peers; the store itself is never its own peer.
  - peers that buy none of K count as share 0 (6 peers, 4 with no K → expected 0).
  - `flagOf(0, 10)` → `'sin_compras'`; `flagOf(4, 10)` → `'bajo'`; `flagOf(5, 10)` → `null` (exactly 50 %); `flagOf(0, 0.9)` → `null`; `flagOf(3, null)` → `null`.
  - invariance: adding extra stores that are not peers (other segmento) does not change the result.
- [ ] **Step 2: Run** `bun test --isolate --env-file=.env.local lib/productos/__tests__/matriz-expected.test.ts` → FAIL (module missing).
- [ ] **Step 3: Implement** the module per the signatures. Precompute per-store totals and per-store SKU maps once in `buildPeerContext`; `expectedUnits` filters peers by tier and takes the median of `units(P,K)/total(P)` (zero when P has no K). Stores with total units 0 are not peers.
- [ ] **Step 4: Run** the same command → PASS.
- [ ] **Step 5: Commit** `git add lib/productos && git commit -m "feat(productos): peer-based expected units for the store x product matrix"`.

### Task 2: Matrix tree, roll-up and view builder (pure)

**Files:**
- Create: `lib/productos/matriz.ts`
- Test: `lib/productos/__tests__/matriz.test.ts`

**Interfaces:**
- Consumes: `CellFlag`, `flagOf` from Task 1.
- Produces:
  ```ts
  export type RowLevel = 'segmento' | 'cliente' | 'tienda';
  export type ColLevel = 'linea' | 'sublinea' | 'sku';
  export interface MatrizStore { code: string; name: string; clienteId: string; clienteName: string; segmentCode: string | null; segmentName: string | null; seller: { key: number; name: string } | null }
  export interface MatrizSku { code: string; name: string; linea: string; sublinea: string }
  export interface MatrizCell { store: string; sku: string; units: number; expected: number | null }
  export interface MatrizData { stores: MatrizStore[]; skus: MatrizSku[]; cells: MatrizCell[] }
  export interface ViewRow { id: string; level: RowLevel; label: string; depth: number; expandable: boolean; open: boolean; sellers: string[]; storeCode?: string }
  export interface ViewCol { id: string; level: ColLevel; label: string; parentLabel?: string; expandable: boolean; open: boolean; skuCode?: string }
  export interface ViewCell { units: number; expected?: number | null; flag?: CellFlag }
  export interface MatrizView { rows: ViewRow[]; cols: ViewCol[]; cells: ViewCell[][]; rowTotals: number[]; colTotals: number[]; grandTotal: number }
  export function buildMatrizView(data: MatrizData, o: { rowLevel: RowLevel; colLevel: ColLevel; openRows: ReadonlySet<string>; openCols: ReadonlySet<string>; soloBajo: boolean }): MatrizView;
  export function canFilterBajo(rowLevel: RowLevel, colLevel: ColLevel): boolean; // true only for ('tienda','sku')
  export const NO_GROUP_LABEL = 'Sin grupo';
  ```

- [ ] **Step 1: Write failing tests**:
  - roll-up: segmento row units = sum of its stores' cells; línea column = sum of its SKUs; `grandTotal` equals the sum of all `cells` units; row/col totals add up to it at every level combination.
  - a Cliente with stores in two segmentos appears under both with only that segmento's stores; its two sub-totals plus any others equal `grandTotal`.
  - a one-store chain shows a Cliente row with one Tienda child; `segmentCode: null` goes under `Sin grupo`, sorted last.
  - `openRows` containing a segmento id expands it one level even when `rowLevel` is `segmento`; node ids are stable (`s:<segment>`, `s:<segment>|c:<clienteId>`, `…|t:<code>`; columns `l:<linea>`, `l:<linea>|sl:<sublinea>`, `…|k:<code>`).
  - flags: only cells whose row is a Tienda and col is a SKU carry `expected`/`flag`; every rolled-up cell has `units` only.
  - `soloBajo` with `rowLevel='tienda', colLevel='sku'` keeps only stores/SKUs with ≥1 flagged cell; with any other level combination it is ignored (never partial sums).
  - Cliente row `sellers` lists distinct seller names of its visible stores; Tienda row has at most one; Segmento row `[]`.
  - sorting: rows and columns by total units desc, ties by label.
- [ ] **Step 2: Run** `bun test --isolate --env-file=.env.local lib/productos/__tests__/matriz.test.ts` → FAIL.
- [ ] **Step 3: Implement** `matriz.ts`: build full trees from `stores`/`skus`, index cells by `store|sku`, expand per level/open sets, roll up by summing leaf units. Leaves with `units 0` but `expected ≥ MIN_EXPECTED_UNITS` are real cells (rendered `0` + flag).
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `git commit -am "feat(productos): matrix tree, roll-up and flag view builder"` (add new files first).

### Task 3: Matriz query and handler

**Files:**
- Create: `lib/productos/matriz-queries.ts`, `lib/productos/matriz-filter.ts`
- Test: `lib/productos/__tests__/matriz-filter.test.ts`

**Interfaces:**
- Consumes: `ItemFilter`/`parseItemFilter`/`bindItemFilter`/`itemFilterSql` (`lib/productos/item-filter.ts`), `TiendaFilter` helpers, `buildDateWhereClause`, `getFlaggedRootCodes` + `DEFAULT_ROOT_SHARE_THRESHOLD` (`app/api/dwh/lib/consignment.ts`), `buildPeerContext`/`expectedUnits`.
- Produces:
  ```ts
  export const MAX_MATRIX_CELLS = 60_000; // placeholder: tune on production-sized data
  export interface MatrizFilter { vendedor: number | null }
  export function parseMatrizFilter(sp: URLSearchParams): MatrizFilter; // vendedor: positive int32 else null
  export async function fetchMatriz(pool: sql.ConnectionPool, o: { dateWhere: string; filter: ItemFilter; tienda: TiendaFilter | null; categoria: string | null; vendedor: number | null; consignmentRoots: string[] }): Promise<MatrizData | { tooLarge: { stores: number; skus: number } }>;
  export async function fetchVendedores(pool: sql.ConnectionPool): Promise<{ value: string; label: string }[]>;
  export async function fetchRutas(pool: sql.ConnectionPool): Promise<{ value: string; label: string }[]>;
  ```

- [ ] **Step 1: Write failing tests** for `parseMatrizFilter` (valid int, blank, non-numeric, negative, > 2147483647 → null).
- [ ] **Step 2: Run** `bun test --isolate --env-file=.env.local lib/productos/__tests__/matriz-filter.test.ts` → FAIL.
- [ ] **Step 3: Implement** `matriz-filter.ts` and `fetchMatriz`: (a) one grouped query of ALL stores × SKUs for the period (units by current-row CustomerCode × `RTRIM(ProductCode)`, product filters applied to the SKU side only, no store filters) plus a store-totals query without any product filter; (b) store attributes (segment code/name, route number, inactive flag, entity id/name, seller) from the CURRENT `Dim_Customer` row; (c) `buildPeerContext` from (a)+(b) with `consignment = code ∈ consignmentRoots`; (d) rows = stores passing `grupo`/`ruta`/`vendedor`/`tienda` filters with sales (any SKU passing the product filters) in the period; (e) emit a cell for every row-store × column-SKU pair with `units > 0 OR expected >= MIN_EXPECTED_UNITS`; (f) return `{ tooLarge }` when cells exceed `MAX_MATRIX_CELLS`. `fetchVendedores`: sellers of at least one active customer (`Dim_SalesRep`); `fetchRutas`: `Dim_Zone` where `IsRoute = 1`, label `ZoneName`.
- [ ] **Step 4: Run** the filter test → PASS; `bunx tsc --noEmit` clean.
- [ ] **Step 5: Commit** `git commit -am "feat(productos): matrix queries (all-store peers, scoped rows, size guard)"`.

### Task 4: API route `section=matriz` and option lists

**Files:**
- Modify: `app/api/dwh/productos/route.ts` (new branch before the final 400; options `?vendedores=1`, `?rutas=1` next to `?categorias=1`)
- Modify: `app/(app)/analitica/types.ts` (add `MatrizResponse = MatrizData`)
- Test: `app/api/dwh/productos/__tests__/route.matriz.test.ts` (copy the mocking setup of `route.catalogo.test.ts`)

**Interfaces:**
- Consumes: `fetchMatriz`, `fetchVendedores`, `fetchRutas`, `parseMatrizFilter`, `getFlaggedRootCodes`.
- Produces: `GET /api/dwh/productos?dateRange&section=matriz&grupo&ruta&vendedor&tienda&categoria&lineas&sublineas&q` → `200 MatrizData` | `422 { error, code: 'too_large', stores, skus }`; `?vendedores=1` and `?rutas=1` → `{ vendedores | rutas: {value,label}[] }`.

- [ ] **Step 1: Write failing tests**: 403/401 when `requireDwhAccess` denies (copy the pattern of the existing route tests); returns `MatrizData` for a mocked recordset; `vendedor`, `ruta`, `grupo` bound via `.input()` (assert in captured `inputs`, never concatenated into `sql`); `expected` for the same store × SKU is identical with and without `vendedor=…` (mock both calls with the same data); too-large → 422 with `code: 'too_large'`; DB error → 500 `{ error }` and `captureException` called.
- [ ] **Step 2: Run** `bun test --isolate --env-file=.env.local app/api/dwh/productos/__tests__/route.matriz.test.ts` → FAIL.
- [ ] **Step 3: Implement** the branch using the file's existing try/catch + `captureException` + `jsonWithCache` conventions; keep the SQL in `lib/productos/matriz-queries.ts` (do not grow `route.ts`).
- [ ] **Step 4: Run** the new test and `route.test.ts`/`route.catalogo.test.ts`/`route.filters.test.ts` → PASS.
- [ ] **Step 5: Commit** `git commit -am "feat(api): productos section=matriz plus vendedores/rutas option lists"`.

### Task 5: URL state for the Matriz view

**Files:**
- Modify: `app/(app)/analitica/lib/productos-params.ts` (add `vista: 'catalogo' | 'matriz'`; remove `matriz: boolean`)
- Create: `app/(app)/analitica/lib/matriz-params.ts`
- Test: `app/(app)/analitica/lib/__tests__/matriz-params.test.ts`; extend the existing productos-params test file if one exists, else add cases to the new test.

**Interfaces:**
- Produces:
  ```ts
  export interface MatrizParams { mfilas: RowLevel; mcols: ColLevel; vendedor: string | null; ruta: string | null; bajo: boolean }
  export function parseMatrizParams(sp: URLSearchParams): MatrizParams;
  export function applyMatrizParams(sp: URLSearchParams, patch: Partial<MatrizParams>): URLSearchParams;
  export function useMatrizParams(): [MatrizParams, (p: Partial<MatrizParams>) => void];
  ```

- [ ] **Step 1: Write failing tests**: defaults omitted from the URL (`mfilas=segmento`, `mcols=linea`, no `vendedor`/`ruta`/`bajo`); invalid values fall back to defaults; unrelated params (`dateRange`, `tab`, `nivel`, `q`) are preserved by `applyMatrizParams`; `parseProductosParams` reads `vista=matriz`, defaults to `catalogo`, ignores a stale `matriz=0`; setting `bajo` while levels are not `tienda`/`sku` is stripped (use `canFilterBajo`).
- [ ] **Step 2: Run** → FAIL. **Step 3:** Implement (mirror `productos-params.ts`; `applyProductosParams` must stop emitting `matriz`). **Step 4:** Run → PASS.
- [ ] **Step 5: Commit** `git commit -am "feat(productos): URL state for the Matriz view"`.

### Task 6: Matrix table component

**Files:**
- Create: `app/(app)/analitica/components/productos/matriz/matriz-table.tsx`, `.../matriz/matriz-cell.tsx`
- Test: `app/(app)/analitica/components/__tests__/productos-matriz-table.test.tsx`

**Interfaces:**
- Consumes: `MatrizView`, `ViewRow`, `ViewCol` from Task 2.
- Produces: `export default function MatrizTable(props: { view: MatrizView; onToggleRow(id: string): void; onToggleCol(id: string): void }): JSX.Element`. Sticky first column and header row inside an `overflow-x-auto` wrapper; total row and column always present; seller names shown under the Cliente and Tienda labels (`N vendedores` + `title` listing them when a Cliente has several); expand buttons `aria-expanded`.

- [ ] **Step 1: Write failing tests** (import `screen` from `test/dom-setup` first; `cleanup` in `afterEach`): rolled-up cell renders units only (no icon/expected); a flagged leaf renders `▼ bajo` or `✕ sin compras` text plus `units / expected` and an `aria-label` containing both numbers; a leaf with expected `null` renders units and "Sin datos"; clicking a row's expand button calls `onToggleRow(id)`; the seller line appears under a Tienda name; "2 vendedores" for a multi-seller Cliente; a leaf `0` with expected < 1 renders a neutral dot.
- [ ] **Step 2: Run** `bun test --isolate --env-file=.env.local "app/(app)/analitica/components/__tests__/productos-matriz-table.test.tsx"` → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS.
- [ ] **Step 5: Commit** `git commit -am "feat(productos): matrix table component"`.

### Task 7: Matriz view in the Productos tab (filters, CSV, guards)

**Files:**
- Create: `app/(app)/analitica/components/productos/matriz/matriz-view.tsx`, `app/(app)/analitica/lib/matriz-csv.ts`
- Modify: `app/(app)/analitica/tabs/tab-productos.tsx` (view switch `Catálogo | Matriz`; Catálogo content unchanged)
- Modify: `app/(app)/analitica/components/productos/control-bar.tsx` only if the view switch lives there; otherwise leave untouched.
- Test: `app/(app)/analitica/components/__tests__/productos-matriz-view.test.tsx`, `app/(app)/analitica/lib/__tests__/matriz-csv.test.ts`

**Interfaces:**
- Consumes: Tasks 2, 4, 5, 6; `buildCsv` (`lib/csv.ts`).
- Produces: `MatrizPanel` (default export of `matriz-view.tsx`, named so it doesn't clash with the `MatrizView` type) props `{ dateRange: DateRange; params: ProductosParams }`; `export function matrizToCsv(view: MatrizView): string` (visible table, UTF-8 BOM through `buildCsv`).

- [ ] **Step 1: Write failing tests**: renders `Cargando…`, then the table from a mocked `fetch`; a 422 `too_large` response shows "Refina los filtros" with the store and product counts and no table; level selectors (`mfilas`, `mcols`) call the params setter and reset the open sets; the "Solo bajo lo esperado" toggle is disabled unless rows = Tienda and columns = SKU; vendedor and ruta options come from `?vendedores=1`/`?rutas=1`; a date range shorter than 28 days shows the one-line "las alertas son poco fiables en rangos cortos" hint; the title tooltip states units are gross; `matrizToCsv` includes one header row and the visible rows with units, and puts the flag text in a separate column for flagged leaves.
- [ ] **Step 2: Run** the two test files → FAIL. **Step 3:** Implement. Fetch with the same `useSection` pattern as `tab-productos.tsx` (extract it to a shared hook file only if the duplication is more than the hook itself). Reuse `ControlBar` filters where they apply (tienda, categoría, líneas, sublíneas, grupo, q) and add vendedor (`SearchableSelect`), ruta (`SearchableSelect`) and the `bajo` toggle in the Matriz view only. **Step 4:** Run → PASS.
- [ ] **Step 5: Commit** `git commit -am "feat(productos): Matriz view with filters, size guard and CSV export"`.

### Task 8: Remove the old product × group matrix

**Files:**
- Delete: `app/(app)/analitica/components/productos/group-share-matrix.tsx`, `app/(app)/analitica/components/__tests__/productos-group-share-matrix.test.tsx`, `lib/productos/group-share.ts`
- Modify: `app/api/dwh/productos/route.ts` (remove `handleGrupos`, the `grupos` section branch and imports; header comment), `lib/productos/queries.ts` (remove `fetchGroupShare`, `GroupShareQueryOptions`, now-unused helpers), `app/(app)/analitica/types.ts` (remove `ProductosGroupShareResponse`), `app/(app)/analitica/tabs/tab-productos.tsx` (remove the "Participación por grupo de cliente" card, `gruposUrl`, `matriz` usage), `app/api/dwh/productos/__tests__/route.filters.test.ts` (drop `grupos` cases), `e2e/analitica-consolidation.spec.ts` (drop the `grupos` mock at line 86 and `'grupos'` in the section loops at lines 151 and 163)

- [ ] **Step 1: Delete/modify** the files above. **Step 2: Run** `bunx tsc --noEmit` and `bun run lint` → clean (no dangling imports). **Step 3: Run** `bun test --isolate --env-file=.env.local app/api/dwh/productos "app/(app)/analitica" lib/productos` → PASS. **Step 4: Verify** a request with `section=grupos` now returns 400 `Sección no válida`: add that assertion to `route.matriz.test.ts`.
- [ ] **Step 5: Commit** `git commit -am "refactor(productos): remove the product x group matrix (replaced by Matriz)"`.

### Task 9: Docs and final verification

**Files:**
- Modify: `AGENTS.md` (Directory Map: add `lib/productos/matriz*.ts`, remove `group-share.ts`/`group-share-matrix.tsx`; "Analítica tabs (consolidated) → Productos": replace the group-share matrix paragraph with a Matriz paragraph stating the rules in Global Constraints, link the spec; Environment notes none), `content/help/analitica-definiciones.md` (short "Matriz tienda × producto" definition: units, expected, 50 % rule, peers, gross units)

- [ ] **Step 1:** Update the docs. **Step 2: Run** `bun run test:unit` and `bun run test:components` → PASS; `bun run lint` and `bunx tsc --noEmit` → clean.
- [ ] **Step 3: Manual check** against a dev server with a real DWH: open `/analitica?tab=productos&vista=matriz`; confirm (a) default view Segmento × Línea shows no flags, (b) expanding to Tienda × SKU shows flags with text, (c) changing `vendedor` does not change any `expected`, (d) a wide, unfiltered range shows the refine-filters message and `MAX_MATRIX_CELLS` is tuned from the real counts (the local DWH copy is stale: do not size from it), (e) CSV opens in Excel with accents intact.
- [ ] **Step 4: Commit** `git commit -am "docs: Productos Matriz view (AGENTS.md, help)"`.

---

## Self-review

- **Spec coverage:** placement/URL (Task 5, 7); rows/columns/trees (Task 2); cells/flag (Tasks 1, 2, 6); expected rules and peer fallbacks (Task 1); filters incl. seller + `bajo` (Tasks 3, 4, 5, 7); builder-check answers: columns across all stores, zero-cell materialisation, consignment/inactive handling, gross units, short-range hint (Tasks 3, 7); size guard (Tasks 3, 4, 7); CSV (Task 7); removal of old matrix (Task 8); docs (Task 9). Non-goals respected: no new tables, no seller-profile or accordion changes.
- **Type consistency:** `CellFlag`/`flagOf` defined in Task 1, used in Tasks 2 and 6; `MatrizData`/`MatrizView` defined in Task 2, used in Tasks 3, 4, 6, 7; `canFilterBajo` defined in Task 2, used in Tasks 5 and 7.
- **Known risk:** `MAX_MATRIX_CELLS` is a placeholder until measured on production data (Task 9, step 3).
- **Out of scope here:** the seller-profile print bug (separate item).
