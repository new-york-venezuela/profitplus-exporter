# Productos › Matriz tienda × producto — design

Status: draft for approval. Date: 2026-12-04.

## Intent

Management wants to see, per store, which SKUs are being sold too little, so a
seller can be pointed at a specific SKU in a specific store and the company can
reach a sales goal. Today the Productos tab shows who buys a SKU (customer
accordion) but not who should buy and doesn't, and nothing links a SKU gap to
the seller who can act on it.

The answer is a second view inside Productos: a configurable matrix with
customers on the rows and products on the columns, drillable on both axes. It
replaces the existing product × customer-group matrix.

## Goals

- One view where rows are Segmento → Cliente (casa matriz) → Tienda and columns
  are Línea → Sublínea → SKU, each axis independently rolled up or drilled down.
- Cell value is **units sold in the period**. At the Tienda × SKU level a cell is
  flagged when units are under 50 % of the units expected for a store of that
  size (see "Expected units").
- The seller (customer's current seller) is shown under the customer's and the
  store's name, and is also a filter.
- Filters that make the table small enough to analyse (see "Filters").
- Every control is in the URL, like the rest of Productos.
- The old product × group matrix is removed once this ships.

## Non-goals

- No goals/targets per SKU or per store (`seller_targets` is untouched).
- No "Oportunidades de venta" section in the seller profile and no new pill in the
  customer accordion. Both can reuse the same data later.
- No judgement above Tienda × SKU: rolled-up cells (segment, cliente, línea,
  sublínea) are raw units only. No expected, no flag, no colour scale.
- No new ERP or DWH tables, no migration. Read-only against the DWH.
- The seller-profile print bug (gray pages) is a separate item, not part of this.

## Anti-goals

- A flag that is mostly noise (every small store flagged on every SKU).
- A seller filter that silently changes what "expected" means.
- A rolled-up total that does not add up to the sum of what is visible.
- Colour as the only carrier of meaning (flags need an icon and text).

## Approaches considered

- **A. Server builds each view.** Every drill/roll-up is a request. Small
  payloads, but a wait per click and a query variant per level combination.
- **B. Server sends filtered, sparse Tienda × SKU data once; browser drills and
  rolls up (chosen).** Units are additive so roll-ups are exact; expand/collapse
  is instant; only filters or period refetch. Cost: payload size, handled with a
  cap and a "refine filters" message.
- **C. Hybrid with lazy store fetch.** Smaller payloads, a request per expansion
  and more code; not needed yet.

Chosen by the product owner: **B**.

## Design

### Placement

Productos gets a view switch `Catálogo | Matriz` (`vista=catalogo|matriz`,
default `catalogo`, defaults omitted from the URL). The Matriz view reuses the
Productos control bar filters where they apply. The old `matriz=0` URL param
(collapse of the removed matrix) is ignored.

### Rows (Segmento → Cliente → Tienda)

- Segmento = the store's CURRENT `ErpSegmentCode` (`Dim_Segment`), unassigned =
  "Sin grupo". Cliente = legal entity (casa matriz); Tienda = customer code.
- A segment is a property of the store, so a casa matriz with stores in several
  segments appears under each of them, with only that segment's stores beneath
  it. Totals therefore always equal the sum of the visible children.
- A one-store chain still shows its Cliente row with one Tienda child.
- Under each Cliente and Tienda name: the seller (current seller of the store).
  A Cliente row with several sellers shows "N vendedores" (names on hover/title).
  A Segmento row shows no seller.

### Columns (Línea → Sublínea → SKU)

Same hierarchy as the Productos master table (`LineName`, `SubLineName`,
product). Nulls use the existing "Sin línea" / "Sin sublínea" labels.

### Drill and roll-up

- Two level selectors set the default depth of each axis:
  `mfilas=segmento|cliente|tienda`, `mcols=linea|sublinea|sku` (defaults omitted).
- Any node can also be expanded/collapsed individually (button with
  `aria-expanded`); the open set is local UI state, not URL state. Changing a
  level selector resets it.
- Rolled-up cells are sums of units over the leaves beneath them. A first column
  (sticky) and header row (sticky) stay visible; the table sits in an
  `overflow-x-auto` wrapper. Total row and total column are always present.

### Cells

- Leaf cell (Tienda × SKU): `units` plus, when an expected value exists,
  `units / expected` in small text. Flagged cells (units < 50 % of expected and
  expected ≥ 1) show an icon and the word ("▼ bajo" or "✕ sin compras" when
  units = 0), with `aria-label` stating units and expected. Never colour alone.
- A store with no sales of a SKU whose expected is ≥ 1 shows `0` (flagged); one
  whose expected < 1 shows a neutral dot.
- Rolled-up cell: units only.
- Peer group too small (fewer than 5): leaf shows units and "Sin datos" for
  expected, never a flag, never zero.

### Expected units

For store S, SKU K, in the selected period:

`expected(S, K) = totalUnits(S) × median over peers P of ( units(P, K) / totalUnits(P) )`

- `totalUnits` is over ALL products (not the filtered ones). Units are
  `Fact_Sales.QuantitySold`, voided documents excluded, like the rest of Productos.
- Peers = other active stores (`IsInactive = 0`) with sales in the period, in the
  same Segmento and on the same route (current `Dim_Customer` row, `Dim_Zone`).
  If fewer than 5 on the route, widen to the whole Segmento; if still fewer than 5,
  expected is `null` ("Sin datos"). Minimum peers = 5 (same constant as Perfil de
  prospecto, `MIN_PEERS`). The geo-based nearest-routes tier of the prospect
  profile is not used (a simpler route → segmento fallback is enough here).
- Peers that buy none of K count as share 0, so a SKU that most peers do not buy
  gets expected 0 and is never flagged.
- Peers, store totals and the median are computed from ALL stores, independent of
  the seller / ruta / segmento / línea / tienda filters, so filtering never changes
  what "expected" means. They depend only on the period.
- Flag rule constants: `GAP_THRESHOLD = 0.5`, `MIN_EXPECTED_UNITS = 1`.

### Filters

Reuse: segmento (`grupo`), `ruta`, `lineas`, `sublineas`, `categoria`, `q`
(SKU code or name), `tienda` (`e:`/`t:` keys), period (global `dateRange`).
New: `vendedor` (SalesRep key of the customer's CURRENT seller; a Cliente row then
contains only matching stores). New toggle `bajo=1` "Solo bajo lo esperado": keeps
only stores with at least one flagged SKU and SKUs with at least one flagged
store; it is only available when rows are at Tienda and columns at SKU (so the
displayed numbers are never partial sums).

### Which cells and columns are returned (builder-check answers, my calls)

- **Columns** = every SKU with sales in the period across ALL stores that pass
  the product filters only (`lineas`, `sublineas`, `categoria`, `q`). Store-side
  filters (seller, route, segmento, tienda) do not narrow the columns, so a SKU
  that the filtered stores never bought but their peers did still appears: that
  is the opportunity. Product filters are how the column count is reduced.
- **Rows** = stores that pass the store filters and have sales in the period.
  An inactive store with sales is shown as a row, with expected = "Sin datos".
- **Cells** are materialised by the server, which owns the peer data: a pair is
  returned when `units > 0` OR `expected >= MIN_EXPECTED_UNITS` (the zero cells
  are the point). The browser never computes `expected`; it only rolls up units
  and applies the flag rule to the returned `units` / `expected` pair.
- `MAX_MATRIX_CELLS` counts the returned pairs (the dense-where-it-matters set).
- **Peers, no route / no segment**: a store with no route skips the route tier
  and goes straight to the segmento tier; a store in "Sin grupo" has no
  meaningful peer pool and shows "Sin datos". "Sin grupo" stores never count as
  peers for others.
- **Consignment roots** are shown as rows (as in the rest of Productos) but are
  excluded from every peer pool and never get an expected value.
- **Units are gross** (`QuantitySold`); returns are not netted. Stated in a
  tooltip on the view title.
- **No extra minimum-volume guard** beyond `MIN_EXPECTED_UNITS`; when the period
  is shorter than 28 days the view shows a one-line hint that flags are noisy on
  short ranges.
- Flags exist only at Tienda × SKU; a count of flagged SKUs per store was
  considered and rejected (no judgement above the leaf).

### Size guard

If the returned set exceeds `MAX_MATRIX_CELLS` the API
returns a clear error code and the UI says to refine the filters and shows the
store × product counts. The constant must be tuned against real production
volumes (the local ERP/DWH copy is stale and is not a valid sizing source).
Default view (rows Segmento, columns Línea) is still served from the same leaf
data.

### Architecture

- `GET /api/dwh/productos?section=matriz` (gated `'dwh'`, same session checks as
  the rest of the route; `.input()` for every user value). Returns `{ stores,
  skus, cells, expected, peerInfo }` where `expected` is per (store, SKU) cell
  present or needed.
- `lib/productos/matriz-expected.ts` (pure): peer selection and median share.
- `lib/productos/matriz.ts` (pure): builds the row and column trees, rolls up,
  applies the `bajo` filter, flag rule. Unit-tested.
- `lib/productos/matriz-queries.ts`: one grouped sales query by customer code ×
  product for the period (all stores, for peers) and one for the filtered scope
  (or one query filtered in TypeScript), reading only DWH tables through
  `getDwhPool()`.
- UI: `components/productos/matriz/` (matrix table, level selectors, node
  toggles, filter additions) and `lib/matriz-params.ts` for URL state.
- CSV export of the currently visible table (`buildCsv`).

### Removal of the old matrix

Remove `group-share-matrix.tsx`, `lib/productos/group-share.ts`,
`fetchGroupShare` in `queries.ts`, `handleGrupos` / `section=grupos` in the
route, the `matriz` URL param and their tests; update AGENTS.md and
`content/help` accordingly.

## Constraints

- AGENTS.md rules apply: DWH only, no ERP joins; independent auth check in page
  and API; null USD is "Sin datos", never 0 (not relevant to units, but keep the
  convention anywhere money appears); current-row attribution by customer code.
- Units, not currency; the global currency toggle does not affect the matrix.

## Left to the builder

- Exact SQL and indexing; whether peers and scoped data come from one query.
- Visual details (column header grouping, density, sticky offsets), within the
  rules above.
- Value of `MAX_MATRIX_CELLS` after measuring production-sized data.
- Whether consignment-root customer codes are treated as stores (Productos
  includes consignment today; Seguimiento excludes it). Default: follow Productos.
