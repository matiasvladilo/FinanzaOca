# Panel de Distribuidora

**Fecha:** 2026-12-04
**Estado:** diseño aprobado, pendiente de plan de implementación

## Problema

Distribuidora es la única unidad del grupo sin pantalla propia. Hoy aparece
como una fila referencial en el Resumen por Sucursal del dashboard — su gasto y
su venta interna, nada más. No hay forma de ver qué vende, a quién, con qué
stock, ni cuánto le compra a cada proveedor.

Y falta algo operativo que hoy se hace a ojo: saber **qué productos hay que
pedir y cuánto**. El dato está en ConectOca (stock e histórico de ventas) pero
nadie lo mira junto.

## Alcance

Una página `/distribuidora` con tres solapas, siguiendo el molde de
`/produccion`. **Todo es de solo lectura.** No se escribe en ConectOca.

Gestionar Distribuidora desde la app (editar precios, manejar pedidos, cargar
stock) queda **explícitamente fuera**: sería el primer camino de escritura hacia
la base de producción y necesita su propio spec, con permisos por rol,
validación, registro de cambios y forma de deshacer. Hoy la app no escribe en
ninguna base: cero `insert`, `update`, `upsert` o `delete` en todo `src/`.

## Decisiones tomadas

1. **Tres solapas**: Resumen financiero, Reposición, Productos.
2. **La reposición se calcula por velocidad de venta, no por `min_stock`.** Solo
   10 de los 387 productos tienen mínimo cargado; en cambio 342 de los 379
   elegibles tuvieron venta en los últimos 30 días. La velocidad cubre el 90%
   del catálogo y el mínimo el 3%.
3. **Cobertura por defecto: 10 días** (ciclo semanal de pedidos + 3 de colchón),
   editable desde el panel. El usuario confirmó que en general se pide una vez
   por semana, aunque varía según el proveedor; el agrupamiento por proveedor
   permite ajustar el pedido caso por caso sin necesidad de un plazo distinto
   configurado por cada uno.
4. **Se extiende `/api/distribuidora-data`**, que ya lee la planilla de gastos,
   para que además consulte ConectOca. Una sola ruta alimenta el panel.
5. **La ruta vive en Next, no en el backend Express.** La regla de arquitectura
   del proyecto manda la lógica sensible a Render, pero apunta a servicios
   externos (Anthropic, Resend). Leer Supabase y Sheets server-side desde una
   API route de Next ya es el patrón de `produccion-data`, `ventas` y la propia
   `distribuidora-data`. Se consultó al usuario y aprobó seguir ese patrón.

## Datos disponibles (verificados contra la base)

Proyecto Supabase `xxmiujtywnnlqmekakzq` (ConectOca). La rama de categorías se
resuelve igual que en `produccion-data`: la categoría `DISTRIBUIDORA` y sus
hijas por `parent_id` (ver `esCategoriaDistribuidora`).

| Dato | Tabla | Cobertura real |
|---|---|---|
| Stock actual | `products.stock` | 387 de 387 |
| Seguimiento de stock | `products.track_stock` | 386 de 387 |
| Mínimo configurado | `products.min_stock` | **10 de 387** |
| Histórico de ventas | `order_items` | 342 de 379 elegibles con venta en 30 días |
| Precio de compra y proveedor | `precios_compra` | **145 de 387** |
| Costo del stock | `product_lots.costo_unitario` | **298 de 380 activos** |
| Compras a proveedores | planilla de Facturas | ya la lee la ruta actual |

`business_replenishment_settings` (`coverage_days`, `alert_days`) existe en
ConectOca pero está **vacía**: es una función de ellos sin configurar. No se usa
— el parámetro de cobertura vive en el panel.

## Qué responde al filtro de período y qué no

La página lleva el mismo selector de período que `/produccion`, pero no todas
las solapas lo obedecen, y la diferencia es deliberada:

- **Resumen y Productos responden al filtro.** Son análisis de un período: qué
  se vendió y qué se compró entre tal y tal fecha.
- **Reposición ignora el filtro.** Responde "qué pido hoy", y para eso el stock
  relevante es el de ahora y la velocidad se mide sobre una ventana fija de 30
  días hacia atrás. Mirar la reposición de un mes cerrado no significa nada: el
  stock que muestra `products.stock` es el actual, no el que había entonces.
  El panel lo dice en pantalla para que no se lea como un dato del período.

## Solapa 1 — Resumen financiero

KPIs: venta a los locales (ConectOca), compras a proveedores (planilla),
diferencia entre ambas, y valor del stock.

La **diferencia** es el número más informativo del panel. Si Distribuidora
traspasa a costo debería ser cero, y no lo es: en noviembre vendió $18.280.241 y
compró $17.288.834, casi $1M de brecha. Sirve para distinguir margen escondido
de desfase de facturación — las facturas se imputan por vencimiento, así que
compra y venta del mismo mes nunca calzan exacto.

Debajo: evolución mensual de venta contra compra, top proveedores (ya calculado
por la ruta actual), venta por local y top productos.

La venta por local se atribuye por la cuenta que hizo el pedido, igual que en
`localDePedidoConectOca` de `produccion-data`. Las cuentas vistas en los últimos
60 días son las 4 sucursales, Despachooca y dos cuentas personales.

## Solapa 2 — Reposición

Una fila por producto activo (`archived_at is null`) con seguimiento de stock
(`track_stock` verdadero y `unlimited_stock` falso). Un producto de stock
ilimitado no se repone, así que no tiene por qué ocupar una fila en la lista de
qué pedir.

```
velocidad diaria   = unidades vendidas en la ventana / días de la ventana
días de cobertura  = stock actual / velocidad diaria
sugerido a pedir   = max(0, velocidad × díasDeCobertura − stock actual)
```

Columnas: producto, stock actual, velocidad diaria, días que quedan, sugerido,
proveedor, precio de compra y costo estimado de esa línea.

- Ventana de venta para la velocidad: **30 días**. Se eligió sobre 60 porque
  reacciona antes a un cambio de demanda; el costo es que 21 productos más caen
  en "sin movimiento" (342 con venta en 30 días contra 363 en 60).
- Orden por urgencia (menos días de cobertura primero).
- Agrupable por proveedor, para armar el pedido de cada uno.
- Parámetro de días de cobertura editable, por defecto 10.

Un producto sin ventas en la ventana tiene velocidad cero: no se le puede
calcular cobertura ni sugerido. Va en una sección aparte de "sin movimiento" en
vez de mostrarse con cobertura infinita, que ensuciaría el orden por urgencia.

El costo estimado del pedido se muestra junto con cuántas líneas quedaron sin
precio de compra, en vez de un total que aparenta ser completo cuando cubre el
37% del catálogo.

## Solapa 3 — Productos

Catálogo completo: stock, precio de venta, precio de compra, y cuánto pidió cada
local en el período. Es la vista de "ver todo" sin tocar nada.

## Funciones puras y testing

El cálculo de reposición sale a funciones puras, testeadas con Vitest siguiendo
la convención de `src/app/api/produccion-data/route.test.ts` (mockear
`@/lib/google-sheets`, `@/lib/supabase`, `@/lib/supabase-controlpan` y
`@/lib/auth-api` a nivel de módulo para evitar `server-only`):

- `calcularVelocidadDiaria(unidades, dias)`
- `calcularReposicion(stock, velocidadDiaria, diasCobertura)` → `{ diasRestantes, sugerido }`

Bordes a cubrir: producto sin ventas (velocidad 0), stock en 0, stock negativo
por dato corrupto, ventana de 0 días, y sugerido que nunca puede dar negativo.

La atribución por local y el armado de los KPIs se verifican en el navegador
contra los números que ya conocemos de noviembre ($18.280.241 de venta,
$17.288.834 de compra, $7.115.895 de stock valorizado).

## Lo que NO cambia

El dashboard, la fila referencial de Distribuidora en el Resumen por Sucursal, y
el criterio de que su gasto y su venta no suman a los totales del grupo. Este
panel solo agrega una pantalla; no toca ningún cálculo existente.
