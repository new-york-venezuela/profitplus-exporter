# CxC: subtotal / IVA / retenciones — design

Date: 2026-11-26. Status: draft for approval. Tab: Analítica → CXC y Cobranzas
(`app/(app)/analitica/tabs/tab-cxc.tsx`, `app/api/dwh/cxc/route.ts`).

## Intent and why

Today the CxC tab shows one number per invoice: the open balance (`saldo`). In
Venezuela that balance mixes three things with different collection mechanics:

- the **subtotal** (base + exempt), paid in cash;
- the **IVA**, of which a *contribuyente especial* withholds 75% and pays only
  25% in cash;
- the **retención** (the 75%), which is not cash: the customer sends a
  comprobante and we register it in the ERP, which settles that part of the balance.

Example: subtotal 110, of which 10 taxable. IVA 1.6, total 111.6. A normal
taxpayer owes 111.6 cash. A special taxpayer owes 110.4 cash and 1.2 as retención.

Management needs to know (a) how much cash to expect vs how much must be covered
by retenciones, and (b) how fast retenciones arrive. A retención must be
registered **within the month of the invoice** to be declared in that month's VAT
return; otherwise it goes to the next return and loses another month to
devaluation.

## Goals

1. Split every open balance into **subtotal, IVA, retención esperada, retención
   recibida, retención pendiente, efectivo pendiente**.
2. Core KPIs: **Facturas impagas** and **Facturas sin retención**.
3. Retención timeliness: age of pending retenciones in months past deadline,
   and a retención DSO (days from invoice date to retención registered) plus
   % received in the invoice's month.
4. Remove the "Cobros por día de semana y estado de vencimiento" chart and every
   piece of code that only fed it (query, response field, type, tests).
5. A table at the bottom, one row per **casa matriz** (aggregated by RIF), with
   open invoices (which), invoices without retención (which), and owed by
   category (subtotal, IVA, retención).
6. Point-in-time **snapshots** of the new amounts, so history and trends are
   available later without recomputation.

## Non-goals / anti-goals

- No writes to the ERP. Read-only, like the rest of the DWH.
- Not a tax-compliance report: figures are management estimates, not the
  declared VAT. 100% withholders and ISLR retenciones are out of scope.
- No `null` shown as `$0` or `0`: unknown USD is "Sin datos".
- Do not count a non-withholding customer's IVA as "owed in retención".
- Credit notes (N/CR) and debit notes keep their current treatment in the
  balance and aging. They are excluded from the retención KPIs.
- Devaluation-loss KPI (pending retención at invoice-date rate vs today's rate)
  is a natural follow-up, not in this scope.

## Verified findings (local ERP copy, may be stale — recheck on production)

- Retenciones are registered through the cobro: `saCobroRetenIvaReng` has
  `numero_documento` (invoice number), `monto_ret_imp`, `base_imponible`,
  `num_comprobante`, `rif_comprador`; the cobro also creates `IVAN`/`IVAP`
  documents in `saDocumentoVenta` (`doc_orig = 'COBRO'`). It joins to
  `saDocumentoVenta` by `numero_documento = nro_doc` (FACT).
- Sample ratio `monto_ret_imp / monto_imp` = 0.75 exactly. Every customer with a
  retención row has `saCliente.contribu_e = 1`.
- Registering the retención drops the invoice `saldo` (sample invoices with
  retención have `saldo = 0`). So `saldo` of an open invoice **includes** the
  retención still pending.
- **Trap:** `dim.Dim_Customer.IsSpecialTaxpayer` is loaded from `saCliente.contrib`
  (any contribuyente, 184 customers), not `contribu_e` (special taxpayer, 158).
  Using it would expect retenciones from 26 customers that never withhold.
- `saCobroRetenIvaReng.fecha_documento` is the *invoice* date, not the date the
  retención was registered. **Resolved:** `fact.Fact_Collections` already carries
  `RetentionIVAAmount` (from `saCobroDocReng.monto_retencion_iva`) per invoice
  with the cobro date in `DateKey`; locally it matches `saCobroRetenIvaReng`
  on 531 of 531 invoices. The new load reads retenciones from `Fact_Collections`,
  not from `saCobroRetenIvaReng`.
- `saDocumentoVenta` header gives the split directly: `total_bruto` = subtotal
  (pre-IVA), `monto_imp` = IVA, `total_neto` = total; `total_neto − monto_imp =
  total_bruto` on the sampled invoices. No line-level sums are needed.
- `dim.Dim_Customer` already carries `LegalEntityRIF`; analytics roll up to
  `dim.Dim_LegalEntity` (casa matriz). The CxC route already supports
  `clienteDimension=cliente_entidad|cliente_tienda`.

## Approaches considered

| | What | Trade-off |
|---|---|---|
| 1. Snapshot only | Add amount columns to `Fact_AR_Snapshot` | Sees only invoices still open; once paid, retención speed is lost. |
| **2. New fact + snapshot columns (chosen)** | `fact.Fact_Invoice_Retention` (all FACTs of withholding customers, open and closed) plus amount columns on the snapshot | Full history of retención speed; one more migration and load proc. |
| 3. Live ERP queries from the API | Query ERP in `app/api/dwh/cxc` | Breaks the rule that `app/api/dwh/*` never reads ERP tables. Rejected. |

Option 2 chosen by the user.

## Design

### Rules (single source of truth, pure and unit-tested in `lib/cxc/retentions.ts`)

- `retentionAgent` = `saCliente.contribu_e = 1` (new `Dim_Customer.IsRetentionAgent`).
- `expectedRetention = round(vat * 0.75, 2)` if retention agent, else `null`
  (n/a), never 0.
- `retentionReceived` = sum of `monto_ret_imp` for the invoice.
- `retentionPending = max(0, expectedRetention − retentionReceived)` for open invoices.
- `cashPending = max(0, saldo − retentionPending)`; `saldo = cashPending + retentionPending`
  invariant, with the odd partial-payment case documented and tested.
- `deadline = end of the invoice's calendar month`.
- Late: registered after the deadline, or missing once `today > deadline`.
- `monthsLate` = number of month boundaries between the deadline and the
  registration date (or today if pending); 0 when on time. Each unit is one more
  monthly VAT declaration of devaluation.
- Retención DSO = amount-weighted average days from invoice date to registration,
  over invoices with a retención registered in the window; plus `% en el mes`.
- "Sin retención" invoice = retention agent, open FACT, `retentionReceived = 0`.

### Data (DWH)

- Migration `0045`: `dim.Dim_Customer.IsRetentionAgent` (load proc and SCD2
  comparison updated; backfilled), re-runnable.
- Migration `0046`: `fact.Fact_Invoice_Retention`, one row per FACT (non-void) of
  a retention agent: `InvoiceNumber`, `CustomerKey`, `InvoiceDateKey`,
  `Subtotal`, `VatAmount`, `ExpectedRetention`,
  `RetentionReceived`, `FirstRetentionDateKey`, `LastRetentionDateKey`, `DeadlineDateKey`.
  `Load_Fact_Invoice_Retention` is a full idempotent MERGE of all FACTs of
  retention agents on every run (retención rows land long after the invoice, so
  a watermark would miss them; the volume is small). Collation handled in the
  proc, per the README convention. `LastRetentionDateKey` is the date of the
  last retención line and drives lateness and DSO.
- Migration `0047`: `Fact_AR_Snapshot` gains `Subtotal`, `VatAmount`,
  `ExpectedRetention`, `RetentionReceived` (nullable; `NULL` = not a retention
  agent or not a FACT). `Snapshot_Fact_AR` fills them from
  `Fact_Invoice_Retention`. Old snapshots stay `NULL`, which the UI shows as
  "Sin datos", never 0. The existing `dwh:snapshot-load` job needs no change.

### API (`/api/dwh/cxc`, still gated on `'dwh'`)

- Remove `WEEKDAY_VENCIMIENTO_QUERY`, `weekdayVencimiento`, `WeekdayVencimientoRow`.
- Add `retention` to the main response: cash vs retención pending, subtotal and
  IVA of open FACTs, the two KPI counts, months-late buckets (en plazo, 1, 2, 3+),
  retención DSO and % in-month, and a retención DSO trend (by invoice month,
  from `Fact_Invoice_Retention`).
- New `section=clientes` (like `debtConcentration`): one row per casa matriz
  (or per store with `clienteDimension=cliente_tienda`), each with its open
  invoices and invoices without retención listed (number, date, saldo, subtotal,
  IVA, retención pending, months late). Retention fields are `null` (n/a) for
  non-agents.
- Currency follows the existing Bs/USD toggle and the route's current USD
  conversion; `null` USD = "Sin datos".

### UI (`tab-cxc.tsx`)

- Cards: Saldo total · Efectivo esperado · Retenciones por recibir · Facturas
  impagas · Facturas sin retención · Retención DSO (and % recibido en el mes).
- Keep: aging, DSO trend, aging trend, debt concentration. Remove the weekday chart
  and tidy the layout, unused imports, types, and tests.
- New: retenciones por antigüedad (months late) and retención DSO trend.
- Bottom: "Clientes: facturas y retenciones" table, expandable rows listing the
  invoices, search and CSV via the shared `data-table`. Columns: casa matriz,
  facturas abiertas, facturas sin retención, subtotal, IVA, retención pendiente,
  efectivo pendiente, peor atraso (meses). Non-agents show "N/A" in the retención
  columns.

### Testing

Pure rules unit-tested (split, partial retención, month boundary, non-agent n/a,
null USD). DWH integration tests for the two new loads and the snapshot columns on
a disposable database. Route and component tests following the existing CxC ones.
A read-only production reconciliation script compares loaded totals to the ERP.

## Left to the builder

- Final copy (Spanish labels) and chart styling.

## Calls made without the user (check these)

- 75% fixed rate for retention agents; a per-customer override is deferred.
- Retention registration date = date of the cobro, not the invoice date.
- Month-late bucketing: en plazo / 1 / 2 / 3+.
- Table aggregates by casa matriz by default, with the existing dimension toggle.
- Retención DSO is amount-weighted.
