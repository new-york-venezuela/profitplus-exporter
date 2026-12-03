# Precios de insumos desde el DWH: diseño

Reemplaza la pestaña de Analítica descrita en `2026-12-03-purchase-prices-design.md`. El reporte Excel completo (ERP actual + legacy, `bun run purchase-prices:export`) no cambia.

## Intención

La pestaña "Precios de insumos" hoy consulta el ERP en cada carga y es una tabla demasiado ancha. El usuario quiere:

- Que la pestaña lea solo del DWH, sin tocar el ERP por petición.
- Solo datos del ERP nuevo (el legacy queda únicamente en el Excel de la línea de comandos).
- Precios por unidad, exportables a Excel.
- Una tabla que quepa en el espacio: una fila por insumo que se expande y muestra el gráfico de sus últimas compras.
- Estabilidad del precio por proveedor y rapidez de compra (con qué frecuencia compramos, como aproximación al consumo).

## Metas, no metas

- Metas: pestaña rápida y sin ERP; mismas cifras que el Excel para el ERP actual; gráfico, frecuencia y estabilidad por insumo.
- No metas: legacy en la pestaña; escribir al ERP; cambiar el Excel completo; consumo real (la frecuencia de compra es solo una aproximación).
- Anti-meta: dos cálculos que den precios distintos para el mismo insumo.

## Enfoques considerados

- **A. Procedimiento `Load_*` en T-SQL dentro de la carga incremental** (elegido por el usuario). Camino normal del DWH. Cuesta reescribir en SQL el filtro de compras y mantener el mapeo en una tabla.
- B. Script TypeScript que calcula con el código existente y escribe al DWH (recomendado por mí). Una sola fuente de reglas. Descartado por el usuario.
- C. Solo un resumen por insumo. Descartado: no permite gráfico ni frecuencia.

Para que A no se desvíe del Excel, las reglas de filtro se escriben en SQL con una prueba de paridad contra `lib/purchase-prices/rules.ts` (ver Pruebas).

## Diseño

### Datos en el DWH (migración nueva `migrations/dwh/0049_purchase_prices.sql`, re-ejecutable)

1. `dim.Dim_PurchaseItem`: un renglón por insumo de la lista. Columnas: `Nombre`, `Categoria` (Insumo/Empaque), `Unidad` (KG/UNID/LT...), `CoArtActual` (varios códigos posibles), `Nota`, `PrecioFijoUsd` (Agua), `GramosPorPieza`, `UnidadesPorPaquete`. Fuente de verdad: `data/purchase-prices/mapping.csv`. Lo carga `bun run purchase-prices:sync-mapping` (TypeScript, reutiliza `parseMappingCsv`/`validateMapping`; el legacy se ignora). Reemplaza la tabla completa en cada ejecución. Decisión mía: el CSV sigue siendo lo que el usuario edita; la tabla es una copia.
2. `dim.Dim_PurchaseItemArticle`: (`ItemKey`, `ProductCode`), uno por código del ERP actual del insumo.
3. `fact.Fact_PurchasePrice`: una fila por línea de compra del ERP actual que pertenece a un insumo mapeado, con `ItemKey`, `DateKey`, `SupplierKey`, `InvoiceNumber`, `LineNumber`, `Quantity`, `UnitCode`, `PriceUsd` (NULL si no se pudo valorar), `DiscardReason` (NULL = aceptada; `unidad`, `moneda`, `sin_tasa`, `atipica`). Se refresca completa en cada carga (volumen pequeño, igual que `Fact_Invoice_Retention`).
4. `dwh.Load_Fact_PurchasePrice`, agregado a `INCREMENTAL_LOAD` después de `Load_Fact_Purchases`.

`fact.Fact_Purchases` no sirve tal cual: no guarda la unidad (`co_uni`) ni el precio en moneda original (`cost_unit_om`). El proc nuevo lee `Ncake_a.dbo.saFacturaCompra/Reng` directamente (como los demás `Load_*`), con `RTRIM`/`COLLATE SQL_Latin1_General_CP1_CI_AS` en los cruces.

### Reglas del proc (espejo de `rules.ts`, solo ERP actual)

- Precio USD: factura USD (`co_mone` USD) = `cost_unit_om`; factura BSD = `cost_unit` / `saTasa.tasa_v` USD del ERP actual en la última fecha menor o igual a la emisión (no `fact.Fact_ExchangeRate`: el DWH solo tiene tasas desde 2026-03-16 y el ERP actual tiene compras desde enero); `BS` = descartada `moneda`; sin tasa = `sin_tasa`. Nunca 0: sin dato es NULL.
- Se conserva solo la línea cuyo `co_uni` es la unidad del insumo (`unidad`).
- `atipica`: total de línea (precio x cantidad) menor a 0.25 USD, o precio a más de 5 veces de la mediana del insumo (con 3 o más líneas), mediana calculada en SQL sobre las líneas con precio.
- Facturas anuladas fuera.

### Cálculo en la aplicación (TypeScript, sobre filas aceptadas del DWH)

Ruta `GET /api/dwh/precios-insumos` (gate `'dwh'`, lee solo el DWH; mueve y reemplaza `app/api/precios-insumos`). Devuelve por insumo, calculado con `lastPurchase` y `windowAverage` de `rules.ts`:

- Último precio, fecha y proveedor; promedio de 60 días hasta la última compra; diferencia porcentual. Sin compras o precio fijo siguen igual (insumos sin compras aparecen con "Sin compras", Agua como "Fijo"). Precio por pieza para empaque, como hoy.
- **Frecuencia de compra** (últimos 12 meses desde la última compra del insumo): número de compras (días distintos), días medianos entre compras, cantidad media por compra y cantidad comprada por día. Con menos de 3 compras, "Sin datos" en los días medianos, nunca 0.
- **Estabilidad** (mismos 12 meses): mínimo, máximo, coeficiente de variación del precio, y los mismos valores por proveedor (promedio y número de compras).
- **Serie para el gráfico**: compras de los últimos 12 meses (fecha, precio, cantidad, proveedor).
- Fecha de la última carga (`LoadedAtUtc` máximo).
- `?format=xlsx`: hojas Precios, Descartados y Sin compras, con el mismo generador de libro que el reporte completo; el nombre del archivo lleva la fecha. El Excel de la línea de comandos queda sin cambios.

### Interfaz (`tabs/tab-precios-insumos.tsx`)

- Una fila por insumo con solo: nombre (con etiqueta Fijo/Sin compras), unidad, último precio con su fecha, promedio 2 meses y diferencia, más una flecha para expandir. Proveedor y nota pasan a la fila expandida. Sin desplazamiento horizontal; en pantallas angostas se oculta primero la fecha.
- Fila expandida (se monta solo al abrirse, como el acordeón de Productos): gráfico de puntos con una línea por proveedor (Recharts, color + forma por proveedor, no solo color), debajo la frecuencia y la estabilidad, y una tabla por proveedor.
- Filtros de categoría y búsqueda, orden por columnas, botón "Exportar a Excel", y "Datos al <fecha de la última carga>".
- Nulos: "Sin datos", nunca $0.

## Pruebas

- Parser/sync del mapeo reutiliza las pruebas existentes; prueba nueva de que el sync reemplaza y rechaza códigos desconocidos.
- Puras (TDD): frecuencia, estabilidad y agrupación por proveedor, con los casos de pocas compras y de un solo proveedor.
- Ruta: auth 401/403, forma de la respuesta, xlsx, mapeo vacío.
- Componente: expandir/colapsar, filtros, nulos, sin desplazamiento horizontal.
- Paridad (integración, solo lectura, fuera de `test`): para el ERP actual real, `Fact_PurchasePrice` tras `Load_Fact_PurchasePrice` da los mismos precios y descartes que `filterLines` de TypeScript, insumo por insumo. Falla si divergen.

## Qué queda al constructor

Nombres de columnas y de índices, el tamaño del gráfico, y el orden por defecto de las filas. Revisar el Excel completo con el usuario cuando termine la paridad.

## Riesgos conocidos

- Dos implementaciones de las reglas (SQL y TypeScript): mitigado con la prueba de paridad; hay que mantenerla verde.
- La pestaña muestra datos de la última carga; si la carga no corre, los datos envejecen (la fecha de carga se ve en pantalla).

## Adición (2026-12-03): inventario por insumo

Pedido del usuario: mostrar cuánto hay en inventario de cada insumo. Decisión del usuario: **solo almacenes de materia prima y empaque** (`14` Materia Prima Depósito Urbina y `10` Material Empaque Palo Verde); el `13` (Gastos/Administrativos) queda fuera.

- **Datos:** `fact.Fact_PurchaseItemStock` (ItemKey, ProductCode, WarehouseCode, WarehouseName, UnitCode, Stock), refresco completo dentro de `dwh.Load_Fact_PurchasePrice` (misma transacción). Fuente: `Ncake_a.dbo.saStockAlmacen` con `tipo = 'ACT'` y `stock <> 0`, solo los almacenes `14` y `10`, solo los códigos mapeados. `UnitCode` = unidad principal del artículo (`saArtUnidad.uni_principal = 1`), que es la unidad en que el ERP guarda el stock. Los códigos de almacén viven en el SQL de la migración (cambiarlos = nueva migración); decisión mía por simplicidad.
- **Unidad:** el stock se muestra en la unidad del ERP, sin convertir. Si difiere de la unidad del precio (hoy 7 códigos: crema de leche, esencia de vainilla, fresa entera, mantequilla, Nescafé, pimienta molida), se muestra con su propia unidad (p. ej. "12 UNID") y no se calcula cobertura. Dos códigos de un mismo insumo con unidades distintas no se suman: total "Sin datos".
- **Sin filas de stock:** un insumo con artículo mapeado y sin stock en esos almacenes muestra 0 (hay cero ahí); un insumo sin artículo mapeado muestra "Sin datos".
- **Pestaña:** columna "Inventario" (cantidad y unidad). Fila expandida: detalle por almacén y "Cobertura: ~N días" = inventario / cantidad comprada por día (solo con unidad coincidente y consumo estimado; si no, "Sin datos").
- **Excel:** la exportación del DWH agrega las columnas Inventario y Unidad inventario a la hoja Precios (el Excel completo por línea de comandos no cambia).
