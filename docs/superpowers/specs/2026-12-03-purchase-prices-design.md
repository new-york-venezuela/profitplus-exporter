> **Nota (2026-12-03):** la pestaña de Analítica descrita aquí fue reemplazada por una versión que lee del DWH: ver `2026-12-03-purchase-prices-dwh-design.md`. El Excel completo por línea de comandos sigue como se describe aquí.

# Precios de insumos (last purchase vs 2-month average, USD) — design

Status: draft for approval (2026-12-03).

## Intent and why

The user manages a list of ~125 raw materials and packaging items (the "lista"). They need a current
USD cost per item, taken from real purchases, to compare two views of price: the **last purchase**
(LIFO-style) and the **average of the last 2 months of purchases**. Every price is indexed to the
purchase's own exchange rate, whether the invoice was in BSD or USD.

Items not bought since the ERP migration (so absent from the current ERP) must still get a price from
the legacy ERP (`Ncake_a_old`). Where both have purchases, the current ERP wins.

Two outputs, one code path:
1. An **Analítica tab** (current ERP only, exportable to Excel).
2. A **CLI** that writes a **full Excel** (current + legacy merged), generated now for the user to work with.

## Goals

- One row per lista item: last price (USD, date, supplier, document, source), 2-month average (USD,
  number of purchases in window), difference last vs average, and a per-piece price where the user has
  supplied the data to compute it.
- Same numbers in the tab and the CLI (shared pure builder).
- Every judgment visible: substitutes, fixed estimates, discarded lines and unmapped candidates are
  listed in the workbook, never hidden.

## Non-goals / anti-goals

- No writes to any ERP, no DWH involvement, no new SQLite tables, no mapping editor UI.
- No feeding into recipe costing (possible later; recipes keep their FIFO layers).
- The running app never connects to the legacy server (AGENTS.md rule). Legacy is read only by the CLI.
- Anti-goal: a plausible but wrong number. Missing data shows "Sin datos", never `$0`; a guessed
  conversion is never applied silently.

## Findings that drive the design (verified live, 2026-12-03)

- `saFacturaCompraReng.cost_unit` is **always BSD**, even on USD invoices. `cost_unit_om` holds the
  original currency. Check: Aveiro flour, USD invoice 2026-11-18, `cost_unit` 712.95, `cost_unit_om`
  0.77778, `tasa` 916.65 (712.95 / 916.65 = 0.778).
- BSD invoices carry `tasa = 1` (no rate). Currency codes: current `BSD`/`USD`/`BS` (1 doc); legacy
  `BSD`/`US$`/`BS` (1 doc).
- Current ERP purchases span 2026-01-06 → 2026-11-24; legacy 2020-12-07 → 2026-05-07, so the two overlap
  in time. Hence the rule "an item with any current purchase uses current only" (no double counting).
- Stray lines exist under real articles (quantity 1 at a tiny or odd cost: Huevo 0.01–0.13, Aveiro 20 /
  123.46). Non-KG lines on KG articles are rare (one SAC of azúcar; Aveiro "UNID" lines that are really kg).
- Legacy `saTasa` ends 2026-03-13, but legacy purchases run to 2026-05-07.
- Legacy pre-redenomination dates (before 2021-10) may hold unscaled BSD amounts.

## Price rules

For each mapped ERP article line (non-voided invoice, `anulado = 0`, `reng_num` line of `saFacturaCompraReng`):

1. **Unit filter.** Accept only lines whose `co_uni` equals the mapping's `unidad` (KG for ingredients by
   weight, LTS for liquids, UNID for eggs and other counted items). Others go to the "Descartados" sheet with
   reason `unidad`.
2. **USD price per unit.**
   - USD invoice: `cost_unit_om` (already USD).
   - BSD invoice: `cost_unit` / `saTasa` USD `tasa_v` for the latest date on or before `fec_emis`.
     Rate lookup uses the ERP the invoice belongs to, then falls back to the other ERP's `saTasa`
     (builder's call; needed for legacy BSD invoices after 2026-03-13). No rate → price `null` = "Sin datos".
   - `BS` invoices and legacy invoices before 2021-10-01 → "Sin datos" (reason `moneda/fecha`).
3. **Stray lines.** Discard (reason `atípica`) lines worth under 0.25 USD (price × quantity: stray charge lines
   under a real article are worth cents, while small real purchases such as 0.43 kg of pecorino are not), and any
   line whose USD price is more than 5× above or below the median of the item's priced lines (needs 3+ lines).
   Always listed.
4. **Source choice per lista item.** Resolve all mapped current articles together. If at least one accepted
   current line exists, use current only. Otherwise use legacy. Otherwise "Sin compras".
5. **Last price** = the accepted line with the latest `fec_emis` (ties → highest `reng_num`).
6. **2-month average** = quantity-weighted mean of USD price over accepted lines in the 60 days ending at that
   item's last purchase date (anchored to the last purchase so stale items still get an average). Shows the
   number of lines in the window. (Quantity-weighted and last-purchase anchoring are my calls; the user can
   override.)
7. **Difference** = last / average − 1, null when either is missing.
8. When one lista item maps to several articles (Harina Extra Especial: Atlas, Doña Mara, Aveiro Extra
   Especial), the rules above apply to the union of their lines; the last-purchase row names the article.

## Mapping file

`data/purchase-prices/mapping.csv`, committed, one row per lista item, written by hand and reviewed by the
user. Columns: `nombre`, `categoria` (Insumo | Empaque), `unidad` (KG | LTS | UNID), `co_art_actual`
(`;`-separated), `co_art_legacy` (`;`-separated), `nota` (e.g. "Sustituto: aceite de girasol"),
`precio_fijo_usd` (Agua), `gramos_por_pieza` (KG-priced bobinas), `unidades_por_paquete` (packs).

Decisions from the user:
- Harina panadera → Aveiro only.
- Harina Extra Especial → Atlas, Doña Mara or Aveiro Extra Especial articles together.
- Aceite de soya → priced from aceite de girasol, flagged as substitute.
- Harina integral → dropped. Agua stays with a fixed estimate (user said 0.5 per kg; **currency and basis to be confirmed, assumed USD per kg**).
- Azúcar and Harina: KG lines only. Huevo: current purchases only, per UNID.
- Packaging bobinas: priced by KG, per-bag price inferred from the user's estimated weight per bag (2–5 g);
  other packaging priced per purchased unit, and per piece when `unidades_por_paquete` is filled. Without
  the data the per-piece column stays blank ("Sin datos"), never estimated by me.

A first draft of the mapping is generated by matching names against both ERPs and **every match that is not
an exact name hit is flagged for the user**. The draft is a starting point, not the result.

## Components

- `lib/purchase-prices/types.ts`, `mapping.ts` (CSV reader), `rules.ts` (pure: unit filter, stray lines,
  last price, window average, source choice, per-piece), `rates.ts` (rate lookup; pure given a rate table),
  `build.ts` (assembles the rows and the side sheets from raw lines + rates + mapping).
- `lib/purchase-prices/erp-reader.ts`: SQL for `saFacturaCompra`/`Reng` and `saTasa` against a given pool,
  `.input()` for parameters, `RTRIM` on `char` columns. Used for the current ERP by the app and the CLI.
- `lib/purchase-prices/legacy-pool.ts`: legacy pool from `LEGACY_DB_*`, imported only by the CLI.
- `app/api/precios-insumos/route.ts`: gated on the `'dwh'` module (same as Analítica), current ERP only.
  It lives outside `app/api/dwh/*` because it reads raw ERP tables; page and API both check access.
- Analítica tab "Precios de insumos" (`tabs/tab-precios-insumos.tsx`, registered in `lib/tab-keys.ts`):
  filter by categoría, search, sortable table, "Sin datos"/"Sustituto"/"Fijo" badges, Excel export via
  `lib/xlsx.ts`. The global date range and currency do not apply (always USD, windows anchored to the
  last purchase), and the tab says so.
- `scripts/purchase-prices-export.ts`: `bun run purchase-prices:export [-- --out <path>]` → full workbook,
  never overwriting an existing file.

## Workbook

Sheets: **Precios** (the table above), **Sin compras** (lista items with no accepted line in either ERP),
**Descartados** (every dropped line with reason), **Candidatos** (ERP articles purchased but not mapped,
with last date, to help the user spot missing matches).

## Testing

Unit tests for every pure rule (currency choice, rate fallback, stray-line filter, source choice, window
average, per-piece with and without data, null never 0). Component test for the tab's "Sin datos" rendering.
A read-only live check `bun run test:purchase-prices-erp` (excluded from `test` and `test:unit`) reconciles
a handful of known invoices against the ERP.

## Left to the builder

Exact column order and styling of the sheets, tab layout details, the CSV parsing helper, and the precise
rate-fallback implementation, within the rules above.

## Approaches considered

1. **Shared module, tab + CLI (chosen).** Same rules everywhere; mapping by CSV is hand-edited.
2. CLI + Excel only, tab later. Faster, but the tab would re-implement the logic.
3. Editable mapping in SQLite with a UI. Better long term, larger build; the mapping is still being corrected.
