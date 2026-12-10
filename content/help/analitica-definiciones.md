# Definiciones de Analítica

Todas las cifras de Analítica salen del Data Warehouse, que se actualiza desde Profit Plus. Los montos son **sin IVA** salvo que se indique lo contrario.

## Resumen

La pestaña **Resumen** muestra, para el período elegido:

- **Ventas del período:** tres tarjetas, *Ventas brutas*, *Devoluciones* y *Neto* (neto = brutas − devoluciones, con las devoluciones por fecha de la devolución, o de su factura original si elige esa base en el selector). Cada una indica unidades, clientes/tiendas (clientes distintos con facturas, con devoluciones o con ventas netas positivas) y precio promedio (monto ÷ unidades); la de devoluciones añade la tasa de devolución. Un precio sin unidades se muestra "Sin datos". Las tres **incluyen la consignación** en montos, unidades y clientes, igual que la gráfica, la pestaña Ventas y la *Facturación*; por eso no coinciden con el Total de Seguimiento, que la excluye.
- **Clientes:** *Total* = clientes vigentes (no inactivos) en el maestro, sin contar las raíces de consignación; *Activos* = de esos mismos clientes, los que tienen al menos una factura en el período, y su porcentaje del total; *Nuevos* = registrados en el período, sin el lote migrado en la puesta en marcha. Las tres tarjetas son **sin consignación**, como en Seguimiento.
- **Cuentas por cobrar:** *Saldo inicial* (el snapshot de CxC más reciente en o antes del día anterior al período; la tarjeta indica su fecha, o "Sin snapshot" si no hay ninguno) + *Facturación* (ventas brutas sin IVA) − *Cobros* (con IVA) y *Pendiente*, que no es el resultado de esa suma sino el saldo real de todas las facturas abiertas según el snapshot más reciente al último día del período (la tarjeta indica su fecha). Sin snapshot muestra "Sin datos".
- **Ventas netas y devoluciones:** barras apiladas (netas + devoluciones = brutas) por día, semana o mes, con la tasa de devolución como línea sobre el eje derecho.

El ritmo del mes (días laborables transcurridos) ya no está en Resumen: se muestra en **Seguimiento**.

## Ventas brutas

Suma de las líneas de factura de venta del período:

- **Sin IVA.** El IVA no forma parte de la venta.
- **Sin facturas anuladas.**
- **Netas de descuentos**, tanto el de línea como el descuento global de la factura.
- **Por fecha de la factura.** Se toma el día de emisión, sin importar la hora.
- **Antes de devoluciones.**

## Unidades vendidas

Suma de las cantidades facturadas en el período, sin facturas anuladas y antes de devoluciones. Es la misma cifra que muestra la pestaña Ventas. En "Desempeño por vendedor" cuenta todas las facturas del vendedor, incluida la consignación.

## Pendiente por cobrar

Saldo total pendiente de cobro (todas las facturas con saldo, sin notas de crédito) según el snapshot de CxC más reciente **al último día del período seleccionado**. La tarjeta indica la fecha real del snapshot ("al 28/09/2026"). Si no existe un snapshot a esa fecha o antes, muestra "Sin datos". En USD se valora a la tasa de la fecha del snapshot.

## Productos

La pestaña **Productos** baja de **línea** a **sublínea** (Artesanal / Industrial) y de ahí a **producto**. La **categoría** (Fresco / Congelado) es un filtro, no un nivel: al elegirla, todas las tablas y gráficos de la pestaña se limitan a esa categoría.

- **Matriz tienda × producto:** en la vista *Matriz*, cada celda son **unidades brutas** vendidas en el período (sin descontar devoluciones). Las filas bajan de segmento a cliente (casa matriz) y a tienda; las columnas, de línea a sublínea y a SKU. Solo las celdas tienda × SKU se evalúan: *esperado* = lo que compran sus pares (tiendas activas del mismo segmento y ruta; si hay menos de 5, del mismo segmento) a la escala de la tienda. Una celda sale marcada cuando vendió menos del 50 % de lo esperado ("▼ bajo") o nada ("✕ sin compras"). Con menos de 5 pares, o sin segmento, se muestra "Sin datos". Los pares no dependen de los filtros de vendedor, ruta o segmento. En períodos cortos (menos de 28 días) las alertas son poco fiables.
- **Presencia y profundidad por producto:** clientes y tiendas que compraron el producto y su porcentaje sobre los clientes y tiendas activos del período (la categoría no reduce ese denominador). *Primera línea* = lo compra el 70% o más de los clientes activos; *Segunda línea* = 30% o más; *Addon* = menos. Con una tienda seleccionada no se muestra la clasificación (con un solo cliente no tiene sentido). La tasa de devolución usa la fecha de la devolución.

## Pestaña Clientes: origen y estado

Cada cliente se describe con dos ejes.

- **Origen** (fijo, según el año en que termina el rango): *Patrimonio* = registrado antes del 1 de enero de ese año o en el lote migrado en la puesta en marcha (28/03/2026); *Nuevo* = registrado durante ese año, fuera del lote migrado. El mismo cliente es Nuevo en su año de registro y Patrimonio al mirar el año siguiente.
- **Estado en el período** (frente al período anterior equivalente): *Nuevo en el período* = su primera factura de toda la historia cae en el período; *Retenido* = compró en el período y en el anterior; *Recuperado* = compró en el período, no en el anterior, y ya había comprado antes; *Enfriado* = compró en el período anterior y no en este; *Perdido* = enfriado y sin comprar hace más de 3 ventanas de su frecuencia de visita (medido hasta el cierre del período; un cliente sin frecuencia de visita no llega a "Perdido"); *Sin ventas aún* = registrado, sin ninguna factura.
- "Nuevo" (origen) y "Nuevo en el período" (estado) son cosas distintas: un cliente registrado este año que compra por primera vez en el período es ambos.
- Sin un período anterior comparable (por ejemplo un año ya cerrado) solo se pueden determinar "Nuevo en el período" y "Sin ventas aún". Los clientes activos, el patrimonio retenido y los perdidos y enfriados usan los clientes vigentes del maestro (los inactivos no cuentan) e incluyen las raíces de consignación.
- La tabla de tendencia por casa matriz y tienda muestra **ventas brutas** (sin IVA); una tienda que solo tuvo devoluciones no aparece.

## Cobertura de clientes

La última venta y los promedios de la sección "Cobertura de clientes" no dependen del período seleccionado; solo "Sin compras en el período" y "Clientes nuevos" usan el rango de fechas.

- **Última venta:** la fecha de la última factura (sin anuladas) en todo el histórico. "Sin datos" significa que no existe ninguna factura para ese cliente.
- **USD/mes y Unidades/mes:** promedio de los últimos 12 meses calendario (el mes en curso incluido), calculado **solo sobre los meses en que el cliente tuvo facturas**. Un cliente que compró en enero, marzo y abril se promedia entre 3. Ventas brutas, sin IVA, en USD a la tasa de cada factura.
- **Estados:** *Nunca vendido* (ni el cliente ni su entidad tienen facturas), *Vende vía matriz* (el cliente no tiene facturas propias pero otra tienda de su misma entidad sí), *Sin ventas 30+ días* (última venta hace más de 30 días) y *Activo*.
- **Vendedor:** el vendedor por defecto actual del cliente.
- **Versiones del cliente:** se muestra solo la versión vigente (nombre y vendedor actuales); las ventas se suman sobre todas las versiones del mismo código.
- Los clientes inactivos se excluyen salvo que se marque "Incluir inactivos".
- **Orden por Días sin vender (ascendente):** primero los "Sin datos", luego los de más días sin vender, hasta los más recientes.
- **Grupo y ruta:** salen de la ficha actual del cliente en Profit Plus (grupo = segmento del cliente; ruta = zona de ruta). Los filtros de arriba de la pestaña aplican a toda la pestaña; en Entidad, las devoluciones se atribuyen a la entidad completa.
- **Visita vencida:** el cliente lleva más días sin comprar que su frecuencia de visita (semanal 7, quincenal 15, mensual 30). Un cliente sin frecuencia asignada muestra "Sin frecuencia" y nunca figura como vencido. El cumplimiento es al día ÷ (al día + vencidas).
- **Sin compras en el período:** clientes asignados (no inactivos) sin ninguna factura, sin anuladas, en el rango de fechas elegido. Un cliente registrado después del fin del rango no cuenta (todavía no existía).
- **Tipo:** *Patrimonio* = registrado antes del año del rango o en el lote migrado en la puesta en marcha (28/03/2026); *Nuevo* = registrado en el año del rango, fuera de ese lote. Sin fecha de registro se muestra "—".

## Ventas por cliente

La tabla siempre está agrupada por **Entidad** (cadena o razón social). Cada Entidad se puede abrir ("▸") para ver sus **tiendas**, y cada tienda para ver sus **productos**. Las filas hijas usan las mismas columnas y unidades que la tabla principal (ventas brutas, devoluciones, ventas netas, unidades, tasa de devolución, descuento), por lo que las tiendas suman exactamente la Entidad y los productos suman su tienda. Una Entidad con una sola tienda también se puede abrir.

La gráfica "Tendencia de ventas" muestra **unidades** por defecto, ya que el dinero se ve en Resumen; el selector "Unidades | Dinero" cambia la métrica.

## Devoluciones

Suma de las líneas de devolución de clientes (módulo de devoluciones de Profit), sin IVA y sin las anuladas. Cada línea está enlazada a la factura que devuelve, así que una devolución se puede ubicar de dos formas:

- **Por fecha de devolución** (la opción por defecto). La devolución cuenta en el período en que se emitió la nota de crédito. Así, las cifras de un mes cerrado no cambian cuando llegan devoluciones posteriores.
- **Por fecha de factura.** La devolución resta del período de su factura original. Así, las ventas netas de un mes cuadran con un cálculo hecho factura por factura. Un mes ya cerrado puede cambiar si después llega una devolución de una de sus facturas. Con la base por defecto (fecha de devolución), las ventas netas = brutas − devoluciones ya no cuadran factura por factura; para esa conciliación use *Por fecha de factura*.

El selector **Devoluciones** es global: aparece en Resumen, Ventas y Devoluciones, se conserva al cambiar entre ellas y permite escoger cualquiera de las dos bases. Las demás pestañas (Seguimiento, Clientes, Productos, Finanzas, Histórico 2025 y el perfil del vendedor) siempre usan la fecha de la devolución.

**Indicadores de la pestaña Devoluciones.** Todos usan la base elegida en el selector (por defecto, la fecha de devolución, es decir, la de la nota de crédito) y comparan contra las ventas brutas del mismo período: *Devoluciones netas*, *Tasa de devolución* (devoluciones ÷ ventas brutas), *Unidades devueltas* (y su proporción sobre las unidades vendidas), *Notas de crédito* (cantidad y promedio), *Producto más devuelto*, *Cliente con más devoluciones* (por Entidad) y *Mayor tasa por vendedor* (solo vendedores con al menos 1% de las ventas brutas del período, para que un vendedor con una sola factura no encabece la lista).

## Ventas netas

**Ventas netas = Ventas brutas − Devoluciones**, con las devoluciones por fecha de devolución (o por fecha de factura, según el selector global de Resumen, Ventas y Devoluciones).

La pestaña **Histórico 2025** muestra solo el año 2025 del sistema anterior y cuenta las devoluciones por su propia fecha (la de la nota de crédito), dentro de 2025; las devoluciones registradas fuera de 2025 quedan fuera de esa pestaña, y enero y febrero de 2026 del sistema anterior no se muestran en ninguna.

## Tasa de devolución

Devoluciones ÷ ventas brutas. Cuando aparece junto a las ventas netas, usa las mismas devoluciones de esa tabla. En la pestaña Devoluciones usa las devoluciones según la base elegida en el selector (por defecto, fecha de devolución).

## Qué no está incluido

- **Notas de crédito hechas fuera del módulo de devoluciones.** Esto incluye descuentos, correcciones de precio, consignación y devoluciones cargadas como nota de crédito simple. Hoy no restan de las ventas en ninguna pestaña.
- **El recargo por diferencial cambiario** de las devoluciones.
- **Notas de débito.**

## Montos en USD

Cada línea se convierte a la tasa de venta de **su propia fecha**, no a la tasa de hoy. Los días sin tasa publicada (fines de semana y feriados) usan la última tasa anterior. Las devoluciones se convierten a la tasa de la **fecha de su factura original**, porque su monto en bolívares es el precio de esa factura.

En **Finanzas**, los movimientos anteriores a la primera tasa registrada no tienen tasa histórica. Esos movimientos no se suman en USD, y la pestaña indica el monto que quedó fuera.

## Seguimiento y consignación

La pestaña **Seguimiento** y el perfil del vendedor excluyen las facturas emitidas a la raíz de una cadena con patrón de consignación, porque no se puede saber qué vendedor generó esa venta. El monto excluido aparece aparte (nota al pie con la lista de facturas). **Resumen** sí incluye esas facturas, así que su total por vendedor es mayor.

## Cobranza, DSO y tasa de cobranza

La cobranza y el saldo por cobrar incluyen IVA. Por eso la **Tasa cobr.** y el **DSO** se comparan contra las ventas **con IVA**:

- **Tasa cobr.:** cobrado ÷ ventas con IVA.
- **DSO:** saldo ÷ (ventas con IVA − devoluciones con IVA de los 90 días previos) × 90.

**Tendencias de CxC.** El DSO y la antigüedad de saldos en el tiempo siguen el período seleccionado y el mismo criterio de agrupación que Resumen y Ventas: por día o semana si el período es de hasta un mes, por semana si es de hasta un año y por mes en los demás casos. Cada punto es el **último snapshot de cuentas por cobrar dentro de ese día, semana o mes**; los períodos sin snapshot no se dibujan (no se interpola). El detalle de la fecha del snapshot aparece al pasar el cursor.

**Vencido y al corriente.** *Vencido* es todo saldo que ya pasó su fecha de vencimiento (tramos 1-30, 31-60, 61-90 y >90 días); *al corriente* es el que aún no vence. En el Top 10 de concentración de crédito, vencido + al corriente = saldo.

**Concentración de deuda por cliente (Top 15).** Se escoge y se ordena por **saldo vencido** (de mayor a menor; a igual vencido, por saldo total), no por saldo total: así un cliente con mucha deuda pero sin vencimientos no desplaza a quienes hay que cobrar primero. En cada barra, lo rojo ya venció (más oscuro = más antiguo, empezando desde el eje) y lo gris aún no vence.

## Retenciones de IVA (CXC y Cobranzas)

- **Subtotal e IVA**: el saldo de una factura se separa en subtotal (base más exento) e IVA.
- **Contribuyente especial**: retiene el 75% del IVA. Paga en efectivo el subtotal más el 25% del IVA y cubre el 75% restante con una **retención** (el comprobante que envía y que se registra en el ERP). Los demás clientes pagan todo en efectivo y muestran N/A en las columnas de retención.
- **Efectivo esperado** = saldo menos la retención que aún debe llegar. **Retenciones por recibir** = 75% del IVA menos lo ya registrado.
- **Facturas sin retención**: facturas abiertas de contribuyentes especiales, con IVA, sin ninguna retención registrada.
- **Atraso de la retención**: debe registrarse dentro del mes de la factura para declararse en ese mes; cada mes adicional es otra declaración de IVA de devaluación.
- **DSO de retenciones**: días promedio, ponderado por monto, entre la factura y su última retención, por mes de factura. "A tiempo" es el porcentaje de facturas cuya retención llegó dentro del mes.
- **USD**: en CxC cada documento se convierte siempre a la tasa de su fecha de emisión (igual que en el ERP), no a la del día del corte. Efectivo esperado + Retenciones por recibir = Saldo total pendiente.
- Los cortes anteriores a esta función no tienen subtotal, IVA ni retención y muestran "Sin datos", nunca cero.

## Finanzas

- **Ingresos operativos** son las ventas netas del período.
- **Utilidad bruta (proxy)** resta las compras como aproximación del costo, porque Profit no registra el costo de producto.
- **Resultado después de intereses e impuestos** es el margen operativo menos los intereses y los impuestos pagados por caja. No es la utilidad neta contable.

## Mapa de clientes

**Ingresos** en el mapa son las ventas brutas, solo de los clientes activos en Profit y agrupadas por código de tienda. Por eso no coinciden con los totales de Analítica. El segmento A/B/C también puede diferir, porque Analítica lo calcula por entidad.

## Seguimiento

La pestaña **Seguimiento** muestra, para un mes y por **vendedor**, **ruta** o **grupo de cliente**, una cuadrícula con una fila por cada uno más el Total. Las columnas son: *Brutas*, *Devoluciones* (con su tasa), *Netas*, *Unidades* (vendidas / meta; debajo devueltas y netas), *Clientes activos* (de la semana actual: con factura / asignados), *Nuevos*, *Precio prom.* y *Proyección*. Haga clic en una fila para ver su detalle y en un cliente para ver sus líneas de factura.

- **Mes de referencia:** el mes en que termina el rango de fechas elegido (con "30 días" o "12 meses", el mes actual). Las cifras son de ese mes, hasta ayer (las facturas de hoy aún no están cargadas), y el encabezado muestra el ritmo del mes (días laborables transcurridos; se excluyen sábados, domingos y los feriados nacionales de Venezuela).
- **Brutas, devoluciones y netas:** ventas brutas sin IVA, devoluciones del mismo período y netas = brutas − devoluciones. No incluyen la facturación agregada de consignación (que se lista aparte, igual que en el perfil del vendedor).
- **Metas contra brutas:** la meta de ventas (USD) se compara con la proyección de las ventas **brutas** al cierre del mes; las unidades, con la proyección de unidades brutas.
- **Estado:** *En meta* (proyección ≥ 100% de la meta), *Cerca* (≥ 85%) o *Bajo meta*; se muestra con icono y texto. Sin meta definida aparece "Sin meta" (nunca en rojo). Las metas se definen por vendedor, así que las filas de ruta y grupo no tienen meta ni estado; el Total sí.
- **Proyección:** ventas del mes ÷ (días laborables transcurridos ÷ días laborables del mes).
- **Cliente asignado:** el cliente pertenece al vendedor, ruta o grupo que tiene hoy en su ficha del ERP; las facturas antiguas siguen al cliente. Los clientes inactivos no cuentan, ni los registrados después del mes de referencia (al consultar un mes pasado).
- **Vendedor en la cuadrícula vs. perfil del vendedor:** la cuadrícula suma las ventas de los clientes que hoy tiene asignados el vendedor, mientras que el perfil del vendedor cuenta las facturas según el vendedor que figura en el documento. Si un cliente fue reasignado, las dos cifras pueden diferir.
- **Matriz semanal (detalle):** *Sem 1..5* y *Total* con clientes asignados y activos, % activos, brutas, devoluciones y netas (en monto y unidades) y precio promedio. Las semanas son semanas ISO (lunes a domingo); los montos de cada semana se recortan al mes, de modo que una semana que empieza en el mes anterior solo suma los días del mes. La semana actual es parcial y las futuras quedan en blanco. Un cliente está **activo** en una semana si tuvo al menos una factura en ella; % = activos ÷ asignados. La activación cuenta la semana completa de lunes a domingo, incluso los días fuera del mes, mientras que los montos se recortan al mes: un cliente cuya única factura de esa semana cayó en el mes vecino cuenta como activo. La columna *Total* muestra las cifras del mes de la cuadrícula.
- **Estimado al cierre del mes:** proyección de unidades y de USD frente a su meta, con el mismo estado. "Meta parcial" indica que falta la meta de algún vendedor del grupo; "Meta compartida", que la meta de un vendedor abarca varias rutas o grupos. Debajo, las brutas por categoría (línea de producto) con su participación y proyección; las líneas se leen de Profit Plus y las menores se agrupan en "Otros".
- **Mes a mes:** gráfica de los últimos 12 meses con ventas brutas (barras apiladas por categoría) y unidades brutas (línea, eje derecho), para el vendedor, ruta o grupo seleccionado o, sin selección, para el Total. Cada barra se divide en una sección por categoría (línea de producto, como en el bloque Categorías): se muestran por separado las 6 categorías con más ventas brutas en USD en los 12 meses (cada factura convertida a la tasa de su propia fecha, de modo que los meses recientes no pesen más por la tasa; el ranking es en USD aunque la gráfica se vea en Bs., así que las categorías no cambian al alternar la moneda; una categoría sin ventas en USD va después de las que sí tienen, ordenada por Bs.) y el resto, junto con los productos sin categoría, se agrupa en **Otros**. Dentro de cada mes la categoría con más ventas va abajo y las menores encima (el orden puede cambiar de un mes a otro); Otros siempre va arriba. Las secciones suman las ventas brutas del mes. Cada categoría tiene su color y su textura, y la leyenda las lista todas. Un mes sin datos queda vacío (no se dibuja como cero), una categoría sin tasa USD se muestra como "—", y el mes en curso se marca como parcial. El detalle al pasar el cursor lista cada categoría del mes (en el orden de la barra, de abajo hacia arriba) y luego brutas, devoluciones, netas y el cambio frente al mes anterior (no se calcula para el mes parcial). Las devoluciones son del mes completo, no por categoría.
- **Metas:** botón "Editar metas" en el detalle del vendedor (ventas USD, visitas por semana, clientes nuevos y unidades). La meta de ventas siempre se muestra en USD aunque se haya elegido Bs.
- **Precio promedio:** ventas ÷ unidades vendidas del mes (las unidades de distintas líneas se suman tal como se facturan).
- **Clientes nuevos:** clientes registrados en el mes, sin contar el lote migrado en la puesta en marcha, frente a la meta de clientes nuevos. La lista del detalle muestra sus ventas netas.
- **Visita vencida:** el cliente lleva más días sin comprar que su frecuencia de visita (semanal 7, quincenal 15, mensual 30). Un cliente sin frecuencia asignada nunca figura como vencido ("Sin frecuencia").

## Cómo cuadrar con un Excel de Profit

Para que un Excel cuadre con las ventas netas de Analítica:

1. Excluya las facturas y devoluciones anuladas.
2. Use montos sin IVA: la base de cada línea, no el total neto con IVA del documento.
3. Reste el descuento global de la factura.
4. Filtre por fecha de factura e incluya todo el último día. Las fechas tienen hora, así que un filtro `BETWEEN '…-01' AND '…-30'` deja fuera las facturas del 30 después de medianoche.
5. Reste solo las devoluciones del módulo de devoluciones, ubicadas en el mes de la devolución (o en el de su factura original, si quiere cuadrar con el selector de base *Por fecha de factura*).
