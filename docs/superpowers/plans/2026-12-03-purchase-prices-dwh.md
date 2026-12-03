# Precios de insumos desde el DWH: plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** La pestaña "Precios de insumos" de Analítica lee solo del DWH (ERP nuevo), con tabla compacta y filas expandibles (gráfico de compras por proveedor, frecuencia de compra, estabilidad) y exportación a Excel.

**Architecture:** Un procedimiento `dwh.Load_Fact_PurchasePrice` (T-SQL, dentro de `INCREMENTAL_LOAD`) valora en USD cada línea de compra del ERP actual de los insumos mapeados y guarda aceptadas y descartadas en `fact.Fact_PurchasePrice`. El mapeo (`mapping.csv`) se copia a `dim.Dim_PurchaseItem*` con un comando. Una ruta `/api/dwh/precios-insumos` lee esas tablas y calcula último precio, promedio, frecuencia y estabilidad en TypeScript con las funciones puras ya existentes; la pestaña la consume. El Excel completo de la línea de comandos (con legacy) no cambia; una prueba de paridad compara SQL contra `rules.ts`.

**Tech Stack:** Next.js 16, Bun, mssql, T-SQL (`migrations/dwh/`), Recharts, `xlsx`, RTL + happy-dom.

**Spec:** `docs/superpowers/specs/2026-12-03-purchase-prices-dwh-design.md` (reemplaza la pestaña de `2026-12-03-purchase-prices-design.md`).

## Global Constraints

- Solo ERP actual en DWH y pestaña. El legacy solo existe en `bun run purchase-prices:export`.
- Sin dato = `null` = "Sin datos", nunca `$0`. Menos de 3 compras: días medianos entre compras "Sin datos".
- Migraciones del DWH re-ejecutables (`IF NOT EXISTS` / `CREATE OR ALTER`); cruces con `RTRIM` y `COLLATE SQL_Latin1_General_CP1_CI_AS`; el nombre de la base del ERP es `Ncake_a` como en los demás `Load_*`.
- Reglas idénticas a `lib/purchase-prices/rules.ts`: unidad igual a `unidad` del mapeo (sensible a mayúsculas); `BS` = `moneda`; USD = `cost_unit_om`; BSD = `cost_unit` / tasa USD última en o antes de `fec_emis` (`Ncake_a.dbo.saTasa.tasa_v`, USD; ruling in the ledger: the DWH rate table starts 2026-03-16); `atipica` = precio x cantidad < 0.25 USD o precio a más de 5x de la mediana del insumo (3 o más líneas con precio y total válido); facturas anuladas fuera.
- Promedio = ponderado por cantidad en los 60 días hasta la última compra; última compra desempata por fecha, número de documento, renglón (`lastPurchase`).
- Estadísticas de frecuencia y estabilidad: ventana de 365 días que termina en la última compra aceptada del insumo.
- La ruta nueva exige `requireDwhAccess`; la ruta vieja `app/api/precios-insumos` se elimina. Respuestas de error: `{ error: string }`.
- Pruebas con `bun test --isolate`; componentes con `import { screen } from 'test/dom-setup'` primero; las pruebas del DWH crean una base desechable (`DW_NAME` propio) como `scripts/dwh/__tests__/fact-invoice-retention.test.ts`.
- Mensajes de commit terminan con `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.

## Review Focus

- Insumo con un solo proveedor o una sola compra: gráfico, tabla por proveedor y estadísticas sin errores; frecuencia "Sin datos".
- Compras sin proveedor en el DWH (`SupplierKey` NULL): aparecen como "Sin proveedor", no se pierden.
- Un insumo con varios códigos de artículo en el mapeo: una sola mediana para todos sus códigos (paridad con `buildPriceTable`).
- Mapeo editado entre cargas: insumo eliminado o código cambiado no deja filas viejas en `Fact_PurchasePrice` ni en la pestaña.
- DWH sin carga todavía (tablas vacías): la ruta responde filas vacías y `loadedAtUtc: null`; la pestaña dice que falta cargar, no muestra error.

---

### Task 1: Estadísticas puras por insumo

**Files:**
- Create: `lib/purchase-prices/stats.ts`
- Test: `lib/purchase-prices/__tests__/stats.test.ts`

**Interfaces:**
- Consumes: `addDaysKey(key: string, days: number): string` de `@/lib/dates`.
- Produces:
  ```ts
  export const STATS_WINDOW_DAYS = 365;
  export interface AcceptedPurchase { date: string; supplier: string | null; docNum: string; renglon: number; quantity: number; priceUsd: number }
  export interface Frequency { purchases: number; medianGapDays: number | null; avgQtyPerPurchase: number | null; qtyPerDay: number | null }
  export interface Stability { minUsd: number; maxUsd: number; cv: number | null }
  export interface SupplierStat { supplier: string; purchases: number; avgUsd: number; lastUsd: number; lastDate: string }
  export interface SeriesPoint { date: string; supplier: string; priceUsd: number; quantity: number }
  export interface ItemDetail { frequency: Frequency; stability: Stability | null; suppliers: SupplierStat[]; series: SeriesPoint[] }
  export const NO_SUPPLIER = 'Sin proveedor';
  export function buildItemDetail(purchases: AcceptedPurchase[]): ItemDetail | null; // null when purchases is empty
  ```

- [ ] **Step 1: Write failing tests** in `stats.test.ts` (`buildItemDetail`):
  - ventana: compras anteriores a 365 días antes de la última no cuentan.
  - `frequency.purchases` cuenta días distintos; dos compras el mismo día cuentan 1; `medianGapDays` es la mediana de los saltos entre días distintos y es `null` con menos de 3 días distintos; `avgQtyPerPurchase` = cantidad total / compras (días); `qtyPerDay` = (cantidad total menos la de la última compra) / días entre la primera y la última compra de la ventana, `null` con menos de 2 días distintos.
  - `stability`: min, max y `cv` = desviación estándar poblacional / media de los precios (no ponderada); `cv` es `null` con una sola compra; `null` ítem sin compras en la ventana no ocurre (siempre hay la última).
  - `suppliers`: agrupados por proveedor (`null` → `NO_SUPPLIER`), promedio simple, último precio y fecha, ordenados por número de compras descendente luego nombre.
  - `series`: ordenada por fecha ascendente, un punto por compra, proveedor `NO_SUPPLIER` si es `null`.
  - lista vacía → `null`; una sola compra → frecuencia con `purchases: 1`, resto `null` salvo `avgQtyPerPurchase`.
- [ ] **Step 2: Run** `bun test --isolate lib/purchase-prices/__tests__/stats.test.ts`. Expected: FAIL (módulo no existe).
- [ ] **Step 3: Implement** `stats.ts` con las firmas de arriba; la ventana usa `addDaysKey(lastDate, -STATS_WINDOW_DAYS)` inclusive.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(purchase-prices): per-item frequency and stability stats`.

---

### Task 2: Migración, procedimiento de carga y paridad con `rules.ts`

**Files:**
- Create: `migrations/dwh/0049_purchase_prices.sql`
- Modify: `lib/dwh/incremental-load-sql.ts` (agregar `EXEC dwh.Load_Fact_PurchasePrice;` después de `Load_Fact_Purchases`)
- Test: `scripts/dwh/__tests__/fact-purchase-price.test.ts`

**Interfaces:**
- Consumes: `dim.Dim_Supplier`, `dim.Dim_Currency`, `fact.Fact_ExchangeRate`, `Ncake_a.dbo.saFacturaCompra/saFacturaCompraReng`.
- Produces (todo en `migrations/dwh/0049_purchase_prices.sql`):
  - `dim.Dim_PurchaseItem(ItemKey int IDENTITY PK, Nombre varchar(120) NOT NULL UNIQUE, Categoria varchar(10) NOT NULL, Unidad varchar(6) NOT NULL, Nota varchar(300) NOT NULL DEFAULT '', PrecioFijoUsd decimal(18,5) NULL, GramosPorPieza decimal(18,5) NULL, UnidadesPorPaquete decimal(18,5) NULL, SortOrder int NOT NULL, LoadedAtUtc datetime2(3))`.
  - `dim.Dim_PurchaseItemArticle(ItemKey int FK → Dim_PurchaseItem ON DELETE CASCADE, ProductCode char(30), PK (ItemKey, ProductCode))`.
  - `fact.Fact_PurchasePrice(PurchasePriceKey bigint IDENTITY PK, ItemKey int FK ON DELETE CASCADE, DateKey int, SupplierKey int NULL FK Dim_Supplier, InvoiceNumber char(20), LineNumber int, ProductCode char(30), Quantity decimal(18,5), UnitCode varchar(6), PriceUsd decimal(18,6) NULL, DiscardReason varchar(10) NULL, LoadedAtUtc datetime2(3), UNIQUE (ItemKey, InvoiceNumber, LineNumber))`. `DiscardReason` NULL = aceptada; valores `unidad | moneda | sin_tasa | atipica`.
  - `dwh.Load_Fact_PurchasePrice` (sin parámetros): refresco completo en una transacción (DELETE + INSERT). Una línea de compra por cada par (ítem, código de artículo mapeado) cuyo código coincide ignorando mayúsculas y relleno; precio y motivo según las reglas de Global Constraints; `atipica` se evalúa solo sobre las líneas con unidad correcta y precio válido; el insumo con `PrecioFijoUsd` no genera filas.

- [ ] **Step 1: Write failing test** `fact-purchase-price.test.ts` (arnés de base desechable, ver `fact-invoice-retention.test.ts`; cargar `Load_Dim_Currency`, `Load_Fact_ExchangeRate`, `Load_Dim_Supplier`, luego el procedimiento nuevo). Casos, cada uno sembrando `Dim_PurchaseItem(Article)` a mano con una sola línea y comparando contra `Ncake_a`:
  - procedimiento existe y corre con tablas de mapeo vacías (0 filas, no error).
  - una factura USD de un artículo de prueba produce `PriceUsd = cost_unit_om`.
  - una factura BSD produce `cost_unit / RateSell` de la última fecha en o antes de la emisión.
  - línea con unidad distinta → `unidad`; moneda `BS` → `moneda`; línea sin tasa → `sin_tasa`; total < 0.25 → `atipica`.
  - insumo con 3+ líneas y una a más de 5x de la mediana → esa línea `atipica`; un insumo con dos códigos usa una sola mediana.
  - segunda ejecución del procedimiento no duplica filas; quitar un insumo del mapeo y recargar deja 0 filas suyas.
  - Para estos casos, buscar en `Ncake_a` facturas reales con las condiciones (como hacen las demás pruebas del directorio); si una condición no existe en los datos, insertar la fila de prueba solo si el arnés ya lo hace para otras pruebas; de lo contrario, probar esa rama con el caso de paridad de la Task 7 y dejarlo anotado en el ledger como `Ruling`.
- [ ] **Step 2: Run** `bun test --isolate --env-file=.env.local --timeout 30000 scripts/dwh/__tests__/fact-purchase-price.test.ts`. Expected: FAIL (tablas/procedimiento no existen).
- [ ] **Step 3: Implement** la migración con las tablas e índices (`IX_Fact_PurchasePrice_ItemKey_DateKey`) y el procedimiento. Aproximación: CTE `Lines` con unión a `Dim_PurchaseItemArticle` y `saFacturaCompra/Reng`; `OUTER APPLY (SELECT TOP 1 RateSell … DateKey <= fecha ORDER BY DateKey DESC)` con la clave de moneda USD (patrón de `usdConversionJoin`); `PERCENTILE_CONT(0.5) WITHIN GROUP … OVER (PARTITION BY ItemKey)` sobre candidatos; mediana solo aplica con `COUNT >= 3`; proveedor por `Dim_Supplier` (LEFT JOIN, NULL permitido). Comparación de unidad con `COLLATE Latin1_General_100_BIN2`. Agregar la línea a `INCREMENTAL_LOAD` y revisar `scripts/dwh/__tests__` por pruebas que enumeren el batch (actualizarlas).
- [ ] **Step 4: Run** el mismo comando y `bun test --isolate lib/customer-mapping lib/dwh`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(dwh): Fact_PurchasePrice and Load_Fact_PurchasePrice`.

---

### Task 3: Sincronización del mapeo al DWH

**Files:**
- Create: `lib/purchase-prices/dwh-sync.ts`, `scripts/purchase-prices-sync-mapping.ts`
- Modify: `package.json` (script `purchase-prices:sync-mapping`)
- Test: `lib/purchase-prices/__tests__/dwh-sync.test.ts`; casos de ejecución en `scripts/dwh/__tests__/fact-purchase-price.test.ts`

**Interfaces:**
- Consumes: `parseMappingCsv`, `validateMapping` (`./mapping`), `fetchKnownArticles` (`./erp-reader`), `MAPPING_PATH`/`MappingError` (`./load`), `MappingRow`.
- Produces:
  ```ts
  export interface SyncPlan { items: { nombre: string; categoria: string; unidad: string; nota: string; precioFijoUsd: number | null; gramosPorPieza: number | null; unidadesPorPaquete: number | null; sortOrder: number; codes: string[] }[] }
  export function planMappingSync(mapping: MappingRow[]): SyncPlan; // uses coArtActual only, trims codes, keeps CSV order as sortOrder
  export async function syncMappingToDwh(dwhPool: sql.ConnectionPool, plan: SyncPlan): Promise<{ items: number; codes: number }>; // one transaction: MERGE by Nombre, replace codes, delete items no longer in the plan (cascade), then EXEC dwh.Load_Fact_PurchasePrice
  ```

- [ ] **Step 1: Write failing tests**: `planMappingSync` ignora el legacy, recorta códigos, conserva el orden del CSV y mantiene `precioFijoUsd`, `gramosPorPieza`, `unidadesPorPaquete`; un insumo sin código actual produce `codes: []`. Casos en el archivo DWH: tras `syncMappingToDwh` el plan queda en las tablas y re-ejecutar con un insumo menos lo borra con sus filas de `Fact_PurchasePrice`; sincronizar dos veces no duplica; cambiar `unidad` actualiza el insumo sin cambiar su `ItemKey`.
- [ ] **Step 2: Run** `bun test --isolate lib/purchase-prices/__tests__/dwh-sync.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `dwh-sync.ts` y el script (`bun run purchase-prices:sync-mapping`): lee `mapping.csv`, valida contra los artículos del ERP actual (`getPool()`; el legacy no se consulta, códigos legacy no se validan), aborta con los problemas si hay (`MappingError`), sincroniza con `getDwhPool()` e imprime cuántos insumos y códigos. Códigos de salida: 0 ok, 1 error de validación o conexión.
- [ ] **Step 4: Run** el test unitario y el archivo DWH. Expected: PASS.
- [ ] **Step 5: Commit** `feat(purchase-prices): sync mapping to the DWH`.

---

### Task 4: Lectura del DWH y construcción de la respuesta

**Files:**
- Create: `lib/purchase-prices/dwh-view.ts` (puro), `lib/purchase-prices/dwh-reader.ts` (SQL)
- Test: `lib/purchase-prices/__tests__/dwh-view.test.ts`, `lib/purchase-prices/__tests__/dwh-reader.test.ts`

**Interfaces:**
- Consumes: `lastPurchase`, `windowAverage`, `perPieceUsd` (`./rules`), `buildItemDetail`, `AcceptedPurchase`, `ItemDetail`, `NO_SUPPLIER` (`./stats`), `PriceRow`, `PriceTable` (`./build`), `PricedLine`, `Unidad`.
- Produces:
  ```ts
  export interface DwhItem { nombre: string; categoria: 'Insumo' | 'Empaque'; unidad: Unidad; nota: string; precioFijoUsd: number | null; gramosPorPieza: number | null; unidadesPorPaquete: number | null }
  export interface DwhPurchaseRow { nombre: string; date: string; supplier: string | null; docNum: string; renglon: number; productCode: string; quantity: number; unitCode: string; priceUsd: number | null; discardReason: 'unidad' | 'moneda' | 'sin_tasa' | 'atipica' | null }
  export interface DwhPriceRow extends PriceRow { detail: ItemDetail | null }
  export interface DwhPriceResponse { rows: DwhPriceRow[]; descartados: PriceTable['descartados']; loadedAtUtc: string | null }
  export function buildDwhPriceResponse(input: { items: DwhItem[]; purchases: DwhPurchaseRow[]; loadedAtUtc: string | null }): DwhPriceResponse;
  export async function fetchDwhPriceInputs(pool: sql.ConnectionPool): Promise<{ items: DwhItem[]; purchases: DwhPurchaseRow[]; loadedAtUtc: string | null }>; // items ordered by SortOrder; loadedAtUtc = MAX(LoadedAtUtc) of Fact_PurchasePrice as ISO string, null when empty
  ```
  `buildDwhPriceResponse`: por insumo con `precioFijoUsd` → fila `estado 'fijo'`, `fuente 'fijo'`, `detail: null`; con compras aceptadas → `estado 'ok'`, `fuente 'actual'`, último precio/fecha/proveedor/documento/artículo, promedio y `diffPct` igual que `buildPriceTable`, por pieza con `perPieceUsd`, `detail = buildItemDetail(accepted)`; sin compras aceptadas → `sin_compras`. `descartados` con la forma de `PriceTable.descartados` (`source: 'actual'`).

- [ ] **Step 1: Write failing tests** (`dwh-view`): fijo (Agua 0.5 → fila fija, por pieza si hay datos); un insumo con 3 compras produce último, promedio ponderado de 60 días y `diffPct` iguales a los de `buildPriceTable` para las mismas líneas (construir ambas entradas en la prueba y comparar); empate de fecha desempata por documento y renglón; compra sin proveedor → `lastSupplier` `null` y proveedor `NO_SUPPLIER` en `detail`; insumo sin filas → `sin_compras` con nulos, nunca 0; descartadas pasan a `descartados` y no a `detail`; entradas vacías → `rows: []`, `loadedAtUtc: null`. (`dwh-reader`): con un pool falso, `fetchDwhPriceInputs` mapea columnas a los tipos, recorta `char` y convierte fechas `DateKey` a `YYYY-MM-DD`.
- [ ] **Step 2: Run** `bun test --isolate lib/purchase-prices/__tests__/dwh-view.test.ts lib/purchase-prices/__tests__/dwh-reader.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** ambos módulos con las firmas de arriba; el SQL de lectura une `Fact_PurchasePrice` con `Dim_PurchaseItem` y `Dim_Supplier` (nombre del proveedor recortado).
- [ ] **Step 4: Run** los mismos tests. Expected: PASS.
- [ ] **Step 5: Commit** `feat(purchase-prices): DWH reader and price view`.

---

### Task 5: Ruta `/api/dwh/precios-insumos` y Excel

**Files:**
- Create: `app/api/dwh/precios-insumos/route.ts`, `app/api/dwh/precios-insumos/__tests__/route.test.ts`
- Modify: `lib/purchase-prices/workbook.ts` (parámetro opcional), `lib/purchase-prices/__tests__/workbook.test.ts`
- Delete: `app/api/precios-insumos/` (ruta y pruebas), tras mover los casos aplicables

**Interfaces:**
- Consumes: `requireDwhAccess`, `getDwhPool`, `fetchDwhPriceInputs`, `buildDwhPriceResponse`, `buildPriceWorkbook`, `captureException`.
- Produces: `GET /api/dwh/precios-insumos` → `DwhPriceResponse` JSON (`Cache-Control` por defecto); `?format=xlsx` → descarga `precios-insumos-YYYY-MM-DD.xlsx` con hojas Precios, Sin compras, Descartados. `buildPriceWorkbook(table: PriceTable, opts?: { includeCandidatos?: boolean }): Buffer` (por defecto `true`; sin cambios para el CLI).

- [ ] **Step 1: Write failing tests**: ruta → 401/403 sin acceso (patrón de las rutas `dwh` con `mock.module`), 200 con la forma de `DwhPriceResponse`, `format=xlsx` devuelve el tipo de contenido y `Content-Disposition`, un error del pool devuelve `{ error }` con 500 y llama `captureException`, tablas vacías devuelven 200 con filas vacías. Libro: con `includeCandidatos: false` la hoja Candidatos no existe; por defecto sigue existiendo.
- [ ] **Step 2: Run** `bun test --isolate app/api/dwh/precios-insumos lib/purchase-prices/__tests__/workbook.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** la ruta (`export const dynamic = 'force-dynamic'`) y el parámetro del libro; para `xlsx` construir un `PriceTable` con `rows`, `sinCompras` (de las filas `sin_compras`, motivo "Sin compras registradas"), `descartados` y `candidatos: []`. Eliminar la ruta vieja.
- [ ] **Step 4: Run** los mismos tests más `bun test --isolate lib/purchase-prices`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(purchase-prices): DWH-backed API route and workbook`.

---

### Task 6: Pestaña compacta con filas expandibles

**Files:**
- Create: `app/(app)/analitica/components/precios-insumos/item-detail-panel.tsx`
- Modify: `app/(app)/analitica/tabs/tab-precios-insumos.tsx`, `app/(app)/analitica/tabs/__tests__/tab-precios-insumos.test.tsx`
- Test: `app/(app)/analitica/components/precios-insumos/__tests__/item-detail-panel.test.tsx`

**Interfaces:**
- Consumes: `DwhPriceResponse`, `DwhPriceRow` (`@/lib/purchase-prices/dwh-view`), `ItemDetail` (`@/lib/purchase-prices/stats`), `TabComponentProps`.
- Produces: `export function ItemDetailPanel({ row }: { row: DwhPriceRow }): JSX.Element` y el default `TabPreciosInsumos`.

- [ ] **Step 1: Write failing tests**. Pestaña: llama `GET /api/dwh/precios-insumos`; tabla con 5 columnas (Insumo, Unidad, Último precio con fecha debajo o junto, Promedio 2 meses, Dif.) y un botón de expandir por fila con `aria-expanded`/`aria-controls`; la tabla no usa contenedor de desplazamiento horizontal (`overflow-x-auto` ausente); filtros de categoría y búsqueda y orden por columnas siguen (con `userEvent`); nulos "Sin datos"; "Exportar a Excel" apunta a `/api/dwh/precios-insumos?format=xlsx`; "Datos al <fecha>" con `loadedAtUtc`; sin carga (`loadedAtUtc: null` y sin filas) muestra "Aún no hay datos cargados", sin rol alert; expandir monta el panel y volver a pulsar lo desmonta; se pueden abrir varias filas. Panel: muestra frecuencia (`N compras en 12 meses · cada X días · Q por compra · P por día`; con `medianGapDays: null` "cada — días / Sin datos"), estabilidad (`mín – máx`, `±cv%`; sin `cv` "Sin datos"), una tabla por proveedor (accesible, sirve de alternativa al gráfico) y el proveedor y nota de la fila; una sola compra no rompe; `detail: null` (fijo/sin compras) muestra solo la nota. El gráfico es Recharts (`ScatterChart`, una serie por proveedor, color y forma distintos); las pruebas no dependen del SVG sino de la tabla accesible, ya que `ResponsiveContainer` no mide bajo happy-dom.
- [ ] **Step 2: Run** `bun test --isolate "app/(app)/analitica/tabs/__tests__/tab-precios-insumos.test.tsx" "app/(app)/analitica/components/precios-insumos"`. Expected: FAIL.
- [ ] **Step 3: Implement** la pestaña y el panel. Diseño visual: tabla `w-full table-fixed`, sin scroll horizontal; fecha oculta en pantallas angostas (`hidden sm:table-cell`); la fila expandida ocupa todo el ancho (`colSpan`); sigue `AGENTS.md` (select nativo para la categoría porque es enum fijo). Quitar `overflow-x-auto`.
- [ ] **Step 4: Run** los mismos tests más `bun test --isolate "app/(app)/analitica"`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(analitica): compact expandable purchase prices tab`.

---

### Task 7: Paridad, documentación y verificación final

**Files:**
- Create: `scripts/dwh/__tests__/purchase-prices-parity.test.ts`
- Modify: `AGENTS.md` (sección "Precios de insumos" y mapa de directorios), `package.json` (`test:purchase-prices-dwh` si las pruebas `scripts/dwh` se excluyen de `test`: copiar el patrón existente), `docs/superpowers/specs/2026-12-03-purchase-prices-design.md` (nota de que la pestaña pasó al DWH, enlazando el spec nuevo)

**Interfaces:**
- Consumes: `loadPriceTable`-style lectura (`fetchPurchaseLines`, `fetchUsdRates`), `buildRateLookup`, `buildPriceTable`, `parseMappingCsv`, `planMappingSync`/`syncMappingToDwh`, `fetchDwhPriceInputs`, `buildDwhPriceResponse`.

- [ ] **Step 1: Write the parity test** (base DWH desechable, solo lectura sobre el ERP): cargar monedas, tasas y proveedores, sincronizar el `mapping.csv` real (códigos validados), correr `Load_Fact_PurchasePrice`; calcular en paralelo `buildPriceTable({ mapping, lines (fetchPurchaseLines actual), rateFor: buildRateLookup({ actual: rates, legacy: [] }), includeLegacy: false })`; para cada insumo comparar `lastPriceUsd`, `lastDate`, `avgPriceUsd`, `avgCount`, `estado` y el conjunto de descartados (documento, renglón, motivo) con `buildDwhPriceResponse`, tolerancia 1e-6 en precios. Debe fallar si divergen.
- [ ] **Step 2: Run** `bun test --isolate --env-file=.env.local --timeout 30000 scripts/dwh/__tests__/purchase-prices-parity.test.ts`. Expected: PASS; si hay diferencias, diagnosticar con `superpowers:systematic-debugging` (tasa `RateSell` vs `saTasa.tasa_v`, relleno de códigos, redondeo de mediana) y corregir el SQL o documentar el desvío como `Ruling` con su costo.
- [ ] **Step 3: Update docs**: AGENTS.md (flujo: `purchase-prices:sync-mapping` después de editar el CSV, la carga nocturna `dwh:incremental-load` refresca `Fact_PurchasePrice`; la pestaña ya no toca el ERP; el Excel CLI sigue con legacy; la paridad SQL/TypeScript y cómo correrla).
- [ ] **Step 4: Run the whole suite** `bun run test`; Expected: sin fallas nuevas respecto de las 111 conocidas (DB integración y `lib/dates.test.ts`); listar por nombre toda falla ajena. Ejecutar además `bun test --isolate lib/purchase-prices "app/(app)/analitica" app/api/dwh/precios-insumos`.
- [ ] **Step 5: Smoke con datos reales**: `bun run purchase-prices:sync-mapping` contra el ambiente local, abrir `GET /api/dwh/precios-insumos` por script (o la pestaña si hay sesión) y comprobar que Aveiro, Azúcar y Pecorino coinciden con el Excel de hoy (0.778, 1.82, 39.33).
- [ ] **Step 6: Commit** `docs/test: purchase prices DWH parity and AGENTS notes`.
