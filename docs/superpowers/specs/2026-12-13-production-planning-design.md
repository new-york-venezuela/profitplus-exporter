# Production planning from sales

Date: 2026-12-13
Status: awaiting approval
Mockup: https://claude.ai/artifact/7NHfhBe1zLz7nefDKKjuAq (private, invented data)

## Intent

High-volume SKUs are baked on Monday, Wednesday and Friday. Today the quantity comes from asking each seller how much they expect to sell on given days. This feature replaces that with a suggestion built from sales history, reviewed customer by customer so opportunities are spotted, then approved and saved as a production order.

## Goals

- Suggest one quantity per product for one bake.
- Let anyone check a number: which weeks and which buyers it comes from.
- Approve, store and print the production order.
- Point out stores buying far less than similar ones, to pass to sellers.

## Non-goals

- Per-customer quantities, a split by delivery day, trend or seasonality, frozen SKUs, anything written to Profit Plus.

## Approaches considered

The first version (same day) forecast customer by customer: regular customers, a lumped "other customers" line and chains spread
over five weekdays. It was hard to explain, gave 0 for products bought every other visit, and put far too little on chain invoice days.
Replaced, after review, by one average over everyone. Trade-off accepted: no per-store quantities and no split by delivery day.

## Screens

`/produccion`, gated on the `production` module: setup (bake date, delivery dates, SKUs); **Cantidades** (8 weeks, average, editable bake
quantity, typical error, buyers per product, approve, print); **Oportunidades** (under-buying stores, seller filter, mark); **Avisos**
(marks grouped by seller, copy).

## Demand rules

See AGENTS.md, "Producción". Source: `Fact_Sales` gross units, voided excluded, invoice date taken as delivery date.
