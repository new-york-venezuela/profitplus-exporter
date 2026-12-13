# Production Planning Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A `/produccion` page that suggests quantities per customer, SKU and delivery date from sales history, lets the planner review customer by customer, and saves an approved production order.

**Architecture:** The DWH is read once, when a plan is created. Pure functions in `lib/production/` turn sales rows into suggested lines and per-customer context, which are saved as a snapshot in SQLite. Review, totals, approval and notices work only on that snapshot.

**Tech Stack:** Next.js 16 App Router on Bun, `mssql` (DWH), Drizzle + `bun:sqlite`, React Testing Library on happy-dom.

**Spec:** `docs/superpowers/specs/2026-12-13-production-planning-design.md`. Mockup: https://claude.ai/artifact/7NHfhBe1zLz7nefDKKjuAq

## Global Constraints

- Read `AGENTS.md` first. There is no middleware: the page and every API route check access themselves.
- Nothing is written to Profit Plus or the DWH. No new DWH migration.
- UI copy in Spanish. Missing values render "Sin datos", never 0.
- DWH queries use `.input()` for user-controlled values. Sales are `Fact_Sales.QuantitySold` with `IsVoided = 0`.
- Errors are `{ error: string }`. Successful writes call `captureEvent(session.sub, ...)`; catches call `captureException`.
- Constants, verbatim from the spec: window 8 same weekdays; regular = invoiced in at least 4 of 8; opportunity = `flagOf` of `lib/productos/matriz-expected.ts` (under half of similar stores); return warning above `RETURN_RATE_ALERT` (0.08); consignment = weekly average / 5.
- Dates are `YYYY-MM-DD` strings handled with `lib/seguimiento/iso-date.ts`; no date library.
- Work on branch `feat/production-planning`. Commit per task. Do not push.
- Test command: `bun test --isolate --env-file=.env.local <path>`.

## Review Focus

1. A delivery date on a weekend, holiday or on/before the bake date: rejected with a message (Task 4).
2. A quantity typed as blank, negative or decimal: blank is 0, the others never reach the database (Tasks 4, 6).
3. A DWH several days stale: the window ends at the last loaded day and the page warns (Tasks 3, 6).
4. A SKU with no sales history: suggestion 0 and typical error "Sin datos", not 0% (Task 2).
5. A second plan for the same bake date, or an edit to an approved plan: refused, nothing overwritten (Task 3).

## File Structure

```
lib/production/
  types.ts        shared types (below)
  calendar.ts     bake and delivery dates, history windows
  forecast.ts     suggestion rules
  insights.ts     opportunity context and backtest
  queries.ts      DWH reads
  build.ts        DWH rows -> NewPlan
  repo.ts         SQLite
  validators.ts   request bodies
  access.ts       module gate
  view.ts         Plan -> queue, totals, notices (used by the UI)
app/api/production/options, plans, plans/[id]
app/(app)/produccion/  page.tsx, produccion-client.tsx, components/{setup-form,review-view,totals-view,notices-view}.tsx
```

`lib/production/types.ts` (create in Task 1, extend nowhere else):

```ts
export type IsoDate = string;
export interface SaleDay { customerCode: string; sku: string; date: IsoDate; units: number }
export interface Customer {
  code: string; name: string; sellerName: string; segmentCode: string | null; route: number | null;
  inactive: boolean; consignmentRoot: { code: string; name: string } | null;
}
export type LineType = 'regular' | 'otros' | 'consignacion';
export interface SuggestedLine { lineType: LineType; customerCode: string; sku: string; deliveryDate: IsoDate; suggested: number }
// customerCode is '' for 'otros' and the chain root code for 'consignacion'.
export interface SkuContext { sku: string; weekly: number; similar: number | null; opportunity: boolean; returnRate: number | null }
export interface PlanCustomer { code: string; name: string; sellerName: string; context: SkuContext[]; reviewed: boolean }
export interface PlanLine extends SuggestedLine { id: number; final: number }
export interface NewPlan {
  bakeDate: IsoDate; deliveryDates: IsoDate[]; dataThrough: IsoDate;
  skus: { code: string; name: string }[];
  errors: Record<string, number | null>;            // sku -> typical error, 0.12 = 12%
  customers: Omit<PlanCustomer, 'reviewed'>[];
  lines: SuggestedLine[];
}
export interface Plan extends Omit<NewPlan, 'customers' | 'lines'> {
  id: number; status: 'draft' | 'approved'; orderNumber: number | null;
  approvedBy: string | null; approvedAt: number | null;
  customers: PlanCustomer[]; lines: PlanLine[]; flags: { customerCode: string; sku: string }[];
}
```

---

### Task 1: Calendar and suggestion rules

**Files:** Create `lib/production/{types,calendar,forecast}.ts`; Test `lib/production/__tests__/{calendar,forecast}.test.ts`

**Interfaces — Produces:**
- `nextBakeDate(today: IsoDate): IsoDate` — first Monday, Wednesday or Friday on or after `today` that is not a holiday.
- `defaultDeliveryDates(bake: IsoDate): IsoDate[]` — Mon → Tue, Wed; Wed → Thu, Fri; Fri → next Mon; any other day → next day. Non-working days (`isWorkingDay`) are dropped, not replaced.
- `windowDates(deliveryDate: IsoDate, through: IsoDate, dataFrom: IsoDate, n = 8): IsoDate[]` — up to `n` most recent non-holiday dates of the same weekday within `[dataFrom, through]`, newest first.
- `suggest(input: SuggestInput): SuggestedLine[]` with `SuggestInput = { customers: Customer[]; sales: SaleDay[]; skus: string[]; deliveryDates: IsoDate[]; through: IsoDate; dataFrom: IsoDate }`.

Rules for `suggest`, per delivery date with window `W`:
- Excluded entirely: inactive customers and their sales. Customers with a `consignmentRoot` are never regular and never part of "otros".
- Regular on that date: invoiced (any SKU) on at least `ceil(W.length / 2)` dates of `W`; nobody when `W` is empty.
- A customer regular on **any** of the delivery dates gets one line per SKU per delivery date: median units over the invoiced dates of that weekday (SKU absent = 0), `Math.round`ed; 0 on a date where the customer is not regular.
- `otros`, per SKU and date: units on `W` of customers not regular on that date, divided by `W.length`, rounded. Always emitted.
- `consignacion`, per chain, SKU and date: the chain's units over the 56 days ending at `through`, `/ 8 / 5`, rounded.

- [ ] **Step 1: Write the failing tests**

```ts
// calendar.test.ts
expect(nextBakeDate('2026-12-13')).toBe('2026-12-14');
expect(defaultDeliveryDates('2026-12-14')).toEqual(['2026-12-15', '2026-12-16']);
expect(defaultDeliveryDates('2026-12-18')).toEqual(['2026-12-21']);
expect(defaultDeliveryDates('2026-12-23')).toEqual(['2026-12-24']);   // 25 is a holiday
expect(windowDates('2026-12-15', '2026-12-12', '2026-01-01')).toHaveLength(8);
expect(windowDates('2026-12-15', '2026-12-12', '2026-01-01')[0]).toBe('2026-12-08');
expect(windowDates('2027-01-01', '2026-12-31', '2026-12-20')).toEqual([]); // the only Friday in range, 25 Dec, is a holiday
```

`forecast.test.ts`: build sales with a helper over the Tuesdays `windowDates('2026-12-15', '2026-12-12', '2026-01-01')`. Tests, each with its assertion:
- `invoiced 4 of 8 is regular`: units 10,12,14,16 → line suggested `13`.
- `invoiced 3 of 8 is not regular; units go to otros`: 8 units on 3 dates → no regular line, otros `3`.
- `sku absent on an invoiced day counts 0 in the median`: invoiced 4 days, SKU B bought on 1 → B suggested `0`.
- `inactive customer contributes nothing`: no lines, otros `0`.
- `consignment chain gets weekly average / 5`: 400 units in the last 56 days → `10`, and otros `0`.
- `sku with no history`: every line for it is `0`.
- `no data window`: `dataFrom` after `through` → no regular lines, otros `0`.

- [ ] **Step 2: Run** `lib/production/__tests__/` — FAIL, modules missing.
- [ ] **Step 3: Implement** the four functions.
- [ ] **Step 4: Run** again — PASS.
- [ ] **Step 5: Commit** `feat(produccion): delivery calendar and suggestion rules`

---

### Task 2: Opportunity context and typical error

**Files:** Create `lib/production/insights.ts`; Test `lib/production/__tests__/insights.test.ts`

**Interfaces:**
- Consumes: `suggest`, `windowDates` (Task 1); `buildPeerContext`, `expectedUnits`, `flagOf` (`lib/productos/matriz-expected.ts`); `RETURN_RATE_ALERT`.
- Produces:
  - `customerContext(input: { customers: Customer[]; sales: SaleDay[]; returns: SaleDay[]; skus: string[]; codes: string[]; through: IsoDate }): Map<string, SkuContext[]>` — 56 days ending at `through`. `weekly` = units / 8 and `similar` = expected / 8, both rounded to integers; `similar` null when there is no peer group; `opportunity` = `flagOf(units, expected) !== null`; `returnRate` = returned / sold, null when nothing sold. Peer totals use **all** SKUs in `sales`, not only `skus`; consignment stores are never peers.
  - `typicalErrors(input: SuggestInput): Record<string, number | null>` — for each SKU, replay `suggest` for the same weekdays in each of the 8 previous weeks with `through` = the day before that date; error = mean of `|suggestedTotal - actual| / actual` over points with `actual > 0` and a non-empty window. Fewer than 4 points → `null`.

- [ ] **Step 1: Write the failing tests**
  - `store buying under half its peers is an opportunity`: 6 stores, same segment and route, five split units 50/50 between A and B, the sixth buys 90 A / 10 B → context for B: `opportunity: true`, `similar > weekly`.
  - `no peer group`: 2 stores → `similar: null`, `opportunity: false`.
  - `return rate`: sold 100, returned 9 → `returnRate` `0.09`.
  - `steady demand has zero error`: 10 units every Tuesday for 17 weeks → `errors['A'] === 0`.
  - `sku with no history is null, not 0`: `errors['NEW'] === null`.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement** both functions.
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `feat(produccion): peer opportunities and backtest`

---

### Task 3: SQLite storage

**Files:** Modify `lib/db/schema.ts`; generate `migrations/sqlite/0017_*.sql` with `bun run db:generate`; Create `lib/production/repo.ts`; Test `__tests__/unit/production/repo.test.ts` (setup as `__tests__/unit/geo/routes-repo.test.ts`)

**Interfaces — Produces** (all synchronous, `db: AppDb` from `lib/geo/routes-repo`):
- `readSkus(db): { code: string; name: string }[]`, `saveSkus(db, skus): void` (replace all)
- `createPlan(db, plan: NewPlan, createdBy: string): number` — one transaction; `final` = `suggested`; throws `DuplicatePlanError` (carries `planId`) when the bake date already has a plan.
- `readPlan(db, id): Plan | null`
- `listPlans(db): { id, bakeDate, status, orderNumber, totalUnits }[]` — newest bake date first.
- `setFinal(db, planId, changes: { lineId: number; final: number }[]): void`
- `setReviewed(db, planId, customerCodes: string[], reviewed: boolean): void`
- `setFlag(db, planId, customerCode: string, sku: string, on: boolean): void`
- `approvePlan(db, planId, userName: string, now: number): number` — returns the order number: the plan's existing one, else max + 1.
- `reopenPlan(db, planId): void`
- Errors: `PlanNotFoundError`, `PlanLockedError` (any of `setFinal`/`setReviewed`/`setFlag`/`approvePlan` on an approved plan), `DuplicatePlanError`.

Tables: `production_skus` (code pk, name); `production_plans` (bake_date unique, delivery_dates/skus/errors as JSON text, data_through, status, order_number unique nullable, created_by, created_at, approved_by, approved_at); `production_plan_lines` (plan_id cascade, line_type, customer_code, sku, delivery_date, suggested, final; unique on the first five); `production_plan_customers` (plan_id cascade, code, name, seller_name, context JSON, reviewed; unique plan_id+code); `production_plan_flags` (plan_id cascade, customer_code, sku; unique).

- [ ] **Step 1: Write the failing tests**: `create then read round-trips and final equals suggested`; `second plan for a bake date throws DuplicatePlanError with the first id`; `approve gives 1, the next plan 2`; `reopen then approve keeps the number`; `setFinal on approved plan throws PlanLockedError and the value is unchanged`; `setFinal with a line of another plan throws PlanNotFoundError`; `setFlag on then off leaves no flag`.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement** schema, run `bun run db:generate`, implement repo.
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `feat(produccion): plan storage`

---

### Task 4: DWH reads, module access and API

**Files:**
- Create: `lib/production/{queries,build,validators,access}.ts`, `app/api/production/options/route.ts`, `app/api/production/plans/route.ts`, `app/api/production/plans/[id]/route.ts`
- Modify: `lib/db/schema.ts` (module enum), `app/api/admin/users/[id]/modules/route.ts` (`VALID_MODULES`)
- Test: `__tests__/unit/production/{validators,build,access,api}.test.ts`

**Interfaces:**
- Produces:
  - `hasProductionAccess(db, userId, role)`, `requireProductionAccess(request)` — module `'production'`, same shapes as `lib/dwh/access.ts`.
  - `fetchDataRange(pool): { from: IsoDate; to: IsoDate }`; `fetchSales(pool, from, to): SaleDay[]`; `fetchReturns(pool, from, to): SaleDay[]` (by return date); `fetchCustomers(pool, consignmentRoots: string[]): Customer[]` (current `Dim_Customer` rows; seller, segment and route joins as in `lib/productos/matriz-queries.ts`; a customer whose legal entity's root code is flagged gets `consignmentRoot`); `fetchSkus(pool): { code, name }[]` (SKUs sold in the last 90 days).
  - `buildPlan(input: { bakeDate, deliveryDates, skus, today, dataFrom, dataTo, sales, returns, customers }): NewPlan` — pure. `dataThrough` = min(`dataTo`, day before `today`). `customers` = those with regular lines; `context` from Task 2.
  - `parseNewPlan(body): { bakeDate, deliveryDates, skus: {code,name}[] } | { error }` and `parsePatch(body): Patch | { error }` with `Patch = {action:'lines', changes} | {action:'reviewed', customerCodes, reviewed} | {action:'flag', customerCode, sku, on} | {action:'approve'} | {action:'reopen'}`.

Load 17 weeks of sales ending at `dataThrough` (8 for the window plus the backtest). Consignment roots come from `getFlaggedRootCodes` over the last 12 months with `DEFAULT_ROOT_SHARE_THRESHOLD`.

Routes (all 401/403 through `requireProductionAccess`):

| Route | Behaviour |
|---|---|
| `GET options` | `{ skus, savedSkus, bakeDate, deliveryDates, plans }` |
| `POST plans` | validate, save the SKU list, build, create → `201 { id }`; duplicate → `409 { error, planId }` |
| `GET plans/[id]` | `Plan`; unknown → 404 |
| `PATCH plans/[id]` | apply the patch → the updated `Plan`; locked → 409 |

- [ ] **Step 1: Write the failing tests**
  - validators: delivery date equal to bake date → error; Saturday → error; `2026-12-25` → error; empty SKUs → error; `final: -1` and `final: 2.5` → error; `final: 0` accepted.
  - build: `today` 2026-12-13 with `dataTo` 2026-12-08 gives `dataThrough` `'2026-12-08'`; a store that is not regular on any delivery date is not in `customers`.
  - access: admin true; user without grant false; with `'production'` grant true.
  - api (mock `@/lib/db/dwh-mssql` with `mock.module`, `SQLITE_PATH` pinned to a temp file, never `data/exporter.db`): no cookie → 401; user without module → 403; same bake date twice → 201 then 409; PATCH after approve → 409.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `feat(produccion): production API and module gate`

---

### Task 5: View model, page and navigation

**Files:**
- Create: `lib/production/view.ts`, `app/(app)/produccion/{page.tsx,produccion-client.tsx}`, `components/setup-form.tsx`
- Modify: `lib/nav.ts`, `components/sidebar.tsx`, `app/(app)/layout.tsx`, `app/(app)/inicio/page.tsx`, `app/(app)/admin/users/users-client.tsx` (new "Producción" checkbox)
- Test: `lib/production/__tests__/view.test.ts`, extend `lib/__tests__/nav.test.ts`, `app/(app)/produccion/__tests__/setup-form.test.tsx`

**Interfaces — Produces:**
- `queueOf(plan): { code, name, sellerName, reviewed, hasOpportunity }[]` — unreviewed first, then opportunities, then name.
- `totalsOf(plan): { sku, name, byDate: Record<IsoDate, { regular, otros, consignacion, total }>, total, error: number | null }[]`
- `noticesOf(plan): { sellerName, text }[]` — header `Oportunidades para esta semana:`, then one line per flag: `• <cliente>: <sku name>, pide <weekly>, tiendas similares <similar>`.
- `staleDays(dataThrough: IsoDate, today: IsoDate): number` — working days strictly between them.
- `NavAccess.production: boolean`; nav section `Producción`, link `/produccion`, label `Plan de producción`.

`page.tsx` follows `app/(app)/analitica/page.tsx` (redirect `/inicio` without access). The client keeps the open plan in `?plan=<id>`. Setup shows bake date, delivery-date checkboxes, a SKU checklist with search prefilled from the saved list, and past plans; button `Generar sugerencia`; a 409 opens the existing plan.

- [ ] **Step 1: Write the failing tests**: queue order; totals add `regular + otros + consignacion` from `final`; notices grouped by seller with the exact line format; `staleDays('2026-12-08','2026-12-14') === 3`; nav shows `/produccion` only with `production: true`; setup form posts the selected SKUs and on 409 calls `onOpen(planId)`.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `feat(produccion): page, setup and navigation`

---

### Task 6: Review, totals and notices

**Files:** Create `app/(app)/produccion/components/{review-view,totals-view,notices-view}.tsx`; modify `produccion-client.tsx`; Test `app/(app)/produccion/__tests__/{review-view,totals-view}.test.tsx`

**Interfaces — Consumes:** `Plan`, `queueOf`, `totalsOf`, `noticesOf`, `PATCH /api/production/plans/[id]`. Each view takes `{ plan: Plan; patch: (p: Patch) => Promise<boolean> }`; `patch` replaces the plan on success and shows the server's `error` otherwise.

Follow the mockup, with plain `<table>` elements. Review: seller filter, queue, one row per SKU (`Compra / semana`, `Similares / semana`, `Devolución` shown in amber above 8%, one input per delivery date), flag toggle only on opportunity rows, `Revisado, siguiente`, `Aceptar sugerencia en los demás sin oportunidad`. Inputs save on blur. Totals: per date and SKU the three parts and total, editable `otros` and `consignacion`, `Error típico` (`±12%` or `Sin datos`), `Aprobar y crear orden` / `Reabrir plan`, order label `OP-0001`. All views show `Datos hasta <fecha>`, a warning when `staleDays > 1`, and the note `Las ventas no reflejan la demanda no atendida (producto agotado).` Approved plans render read-only. Notices: one card per seller with `Copiar mensaje`.

- [ ] **Step 1: Write the failing tests**
  - `blank input saves 0`; `typing -3 does not call patch with a negative`.
  - `failed save shows the error and restores the previous value`.
  - `Revisado, siguiente marks reviewed and selects the next customer`.
  - `flag button appears only on opportunity rows`.
  - `null error renders Sin datos`; `approved plan has no inputs and shows OP-0001`.
  - `stale data shows the warning`.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `feat(produccion): customer review, totals and notices`

---

### Task 7: Documentation and end-to-end check

**Files:** Modify `AGENTS.md` (module list, directory map, new "Producción" section: rules, constants, tables)

- [ ] **Step 1: Update `AGENTS.md`.**
- [ ] **Step 2: Run** `bun run test:unit`, `bun run lint`, `bun run build`. Expected: all pass; report any failure that predates this branch as such.
- [ ] **Step 3: Manual check** against a running DWH: `bun run migrate`, `bun dev`, create a plan, edit, flag, approve, reopen. Compare one customer's `Compra / semana` with `/analitica?tab=productos`. If no database is reachable, say the check was not done.
- [ ] **Step 4: Commit** `docs: production planning`
