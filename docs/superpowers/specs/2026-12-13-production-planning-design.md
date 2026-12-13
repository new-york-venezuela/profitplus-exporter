# Production planning from sales

Date: 2026-12-13
Status: awaiting approval
Mockup: https://claude.ai/artifact/7NHfhBe1zLz7nefDKKjuAq (private, invented data)

## Intent

High-volume SKUs are baked on Monday, Wednesday and Friday. Today the quantity comes from asking each seller how much they expect to sell on given days. This feature replaces that with a suggestion built from sales history, reviewed customer by customer so opportunities are spotted, then approved and saved as a production order.

## Goals

- Suggest units per customer, SKU and delivery date for one bake.
- Review customer by customer, adjust, and flag opportunities.
- Show SKU totals, approve them, and store the production order.
- Show how reliable the suggestion has been.

## Non-goals (first version)

- Weekly planning of the frozen SKUs baked on the other days.
- Delivery-note spreadsheets (`Fact_ConsignmentDeliveries`) and legacy pre-March-2026 data.
- Sending messages to sellers, or seller logins.
- Writing anything to Profit Plus.
- Ingredient requirements, finished-goods stock netting, seasonality models.

## Approaches considered

| Approach | Trade-off |
|---|---|
| A. SKU total per delivery date | Most stable and simplest; no customer view, so no opportunities |
| B. Customer by customer, summed | Shows opportunities; noisy per customer and day, errors accumulate |
| C. Seller x SKU x day grid | Close to today's process; hides which customer is under-buying |

Chosen: **B**, because the review is done customer by customer. Its weakness is covered by C's grouping (seller) and A's total used as a check (the "other customers" line below).

## Screens

A new page `/produccion`, in Spanish, gated on a new `production` module.

1. **Setup**: bake date; delivery dates (prefilled, editable); SKUs (the saved high-volume list, editable).
2. **Revisar clientes**: a queue (opportunities first, filterable by seller). Per customer: usual order, similar stores, return rate, and one editable quantity per delivery date. Actions: flag an opportunity, mark reviewed and go to the next, accept all without opportunities.
3. **Totales**: per SKU and delivery date: regular customers, other customers, consignment, total to bake, typical error. Approve here.
4. **Avisos**: flagged opportunities grouped by seller, with copy to clipboard.

A saved plan is a draft until approved. Approving gives it an order number and locks it; reopening returns it to draft. Past orders are listed.

## Demand rules

Source: `DWH_AlimentosNY`, `Fact_Sales` gross units, voided excluded, invoice date taken as delivery date. Window: the last 8 occurrences of each delivery weekday, holidays skipped. Data runs through yesterday, and the page says which date.

- Customers are attributed by the current `Dim_Customer` row; inactive customers are left out. Seller is the current `DefaultSalesRepCode`.
- **Regular** on a weekday: invoiced on it in at least 4 of the 8. Suggestion per SKU: the average units over those invoiced days (0 when the SKU was absent), rounded. The average and the median are both shown so the operator can choose (changed 2026-12-13; it was the median, which gave 0 for products bought every other visit).
- **Other customers** line, per SKU and date: average units of that weekday over the window, across all non-consignment customers, minus the regular customers' average over the same days (days without an invoice count as 0 in both), never below 0. Editable. This keeps irregular buyers from disappearing from the total.
- **Consignment** chains (the existing detection in `app/api/dwh/lib/consignment.ts`): one line per chain, weekly average divided by 5 per delivery date. Editable.
- **Opportunity**: the existing peer rule of Productos > Matriz (`lib/productos/matriz-expected.ts`): the store buys under half of what similar stores (same segment and route) would. A return rate above 8% is shown next to it as a warning.
- **Typical error**: the same rules replayed over the last 8 delivery weeks, comparing suggested with actual SKU totals. Too little history shows "Sin datos", never 0%.
- Sales are not true demand: a sold-out day looks like low demand. The page states this.

## Storage

App SQLite (Drizzle, new migration): saved high-volume SKUs; plans (bake date, delivery dates, status, order number, who approved and when); plan lines (line type, customer code, article code, delivery date, suggested, final); per-plan reviewed customers; opportunity flags. Suggestions are saved with the plan so they do not shift when data reloads, and so suggested, final and actual can be compared later.

## Code shape

- `lib/production/`: pure forecast, other-customers and backtest functions; DWH queries; SQLite repo; access check.
- `app/api/production/*`: each route checks the session and module itself.
- `app/(app)/produccion/`: page and components. New module added as AGENTS.md "Adding a new module" describes.
- Tests: unit tests for the pure rules (holidays, thresholds, medians, rounding, missing data), repo tests, component tests for review and approval.

## Calls made without you (check these)

1. Invoice date equals delivery date.
2. Default calendar: Monday bakes for Tuesday and Wednesday, Wednesday for Thursday and Friday, Friday for Monday.
3. The numbers 8 weeks, 4 of 8, half of peers and 8% returns.
4. Consignment spread evenly over weekdays.
5. Frozen SKUs are left out of this version.

## Left to the builder

Layout details beyond the mockup, table names, and how much is computed in SQL versus TypeScript.
