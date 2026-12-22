# Venta real de Producción: separar la venta interna de ConectOca de la venta externa

**Fecha:** 2026-12-02
**Estado:** diseño aprobado, pendiente de plan de implementación

## Problema

El dashboard cuenta como venta del grupo los ~$17,7M que Producción le "vende" a
las sucursales por ConectOca. Esa venta es ficticia: la plata no entra de afuera,
se mueve entre unidades propias. La venta real al público ya la registra cada
local en su Cierre de Caja, y la única plata que entra de terceros por el lado de
Producción es el pan a clientes externos (~$517k en el período observado).

Hay además un doble conteo en los gastos que hoy queda tapado por el primero:

- Cada local carga el pan que le compra a Producción como gasto propio, bajo el
  proveedor `Panadería y Pastelería` (ver `normalizeProveedorName`,
  `src/lib/data/parsers.ts:134`).
- Además, el total consolidado suma los insumos de Producción
  (`src/app/page.tsx:332` y `src/app/page.tsx:436`).

Como el precio de ConectOca es el costo de producción, esas dos cifras
representan el mismo pan. Hoy el error se compensa de casualidad: la venta
ficticia infla las ventas en la misma magnitud en que el doble costo infla los
gastos, y el margen sale aproximadamente bien por razones equivocadas.

Por eso **no se puede corregir una sola de las dos patas**. Sacar la venta
ficticia sin sacar el costo duplicado deja el margen subestimado en el monto
intercompañía.

### Lo que NO es el problema

- **Distribuidora ya está bien resuelta.** `esCategoriaDistribuidora`
  (`src/app/api/produccion-data/route.ts:64`) recorre el `parent_id` de cada
  categoría y excluye toda la rama DISTRIBUIDORA antes de calcular
  `ventasConectOca`, así que los $17,7M son panadería y pastelería puras. Su
  gasto ya se muestra como referencia sin sumar (`src/app/page.tsx:313`).
- **El desfase de 15 a 30 días no hay que resolverlo.** Las facturas se imputan
  por fecha de vencimiento, así que la harina de septiembre aparece como gasto en
  octubre y nunca va a calzar con la venta del mismo mes. Esto es justamente el
  motivo para contar el costo de un solo lado en vez de intentar netear venta
  contra costo.

## Decisiones tomadas

1. **Venta real de Producción = solo pan externo.** La venta ConectOca de
   panadería y pastelería se muestra como número simbólico y no suma a ningún
   total.
2. **El gasto de Producción deja de sumar al consolidado.** Pasa a ser
   referencial, exactamente el trato que ya tiene Distribuidora. El costo del pan
   queda contado una sola vez, en las Facturas del local que lo compró.
3. **Las Facturas de los locales no se tocan.** Su Índice 60 y su gestión quedan
   intactos — fue una decisión explícita: el encargado de cada local se mide con
   su costo de mercadería completo.
4. **Los ratios internos de Producción se miden contra el volumen producido**
   (venta ConectOca de panadería + venta externa), no contra la venta externa
   sola. Con costos de $11,3M contra ventas de $517k, cualquier porcentaje
   calculado sobre la venta externa sería ilegible.

### Alternativa descartada

Dar de baja el proveedor `Panadería y Pastelería` de las Facturas de cada local y
mantener los insumos de Producción en el total. Es contablemente equivalente,
pero cambia el Índice 60 de las cuatro sucursales y rompe la forma en que cada
encargado gestiona su local. Se descartó por eso.

## Diseño

### Capa de datos — `src/app/api/produccion-data/route.ts`

| Campo | Hoy | Nuevo |
|---|---|---|
| `kpi.totalVentas` | ConectOca + pan externo | **solo pan externo** |
| `kpi.ventasInternas` | no existe | venta ConectOca de panadería y pastelería (simbólica) |
| `kpi.volumenProducido` | no existe | `ventasInternas + totalVentas`, base de todos los ratios |
| `kpi.rentabilidad` | sobre `totalVentas` | sobre `volumenProducido` |
| `ventasPorMes` | volumen mensual | sin cambios — alimenta el gráfico de la página de Producción |
| `ventasExternasPorMes` | no existe | nueva serie, solo pan externo; la consume el dashboard |

`fetchProduccionForReport` (informe por correo y asistente) adopta el mismo
criterio: su `totalVentas` pasa a ser `panExterno`, y conserva `ventasConectOca`
como campo aparte.

### Dashboard — `src/app/page.tsx`

- `produccionSummary.ventas` toma `kpi.totalVentas`, que ahora es la venta
  externa. El Resumen por Sucursal y el total consolidado quedan corregidos sin
  tocar el componente.
- La serie histórica mensual pasa a leer `ventasExternasPorMes` en vez de
  `ventasPorMes`.
- `totalGastos += produccionGastosActivo` se elimina en los dos lugares
  (`:332` y `:436`). El gasto se sigue asignando a `gastosPorSucursal['Producción']`
  para mostrarlo como referencia.
- El Índice 60 de Producción pasa a mostrarse como `—`: con venta externa y gasto
  referencial, el ratio no tiene significado.
- Producción lleva un distintivo propio que marque su gasto como referencial. No
  puede reusar el chip `SOLO GASTOS` de Distribuidora, porque Producción sí tiene
  una venta real que mostrar en la misma fila — el distintivo tiene que calificar
  al gasto, no a la fila entera.

### Página de Producción — `src/app/produccion/page.tsx`

- La tarjeta principal muestra la venta externa real, con la venta interna
  ConectOca como subtítulo explicativo.
- `% de costos`, `% de merma`, `rentabilidad`, participación por producto y
  ticket promedio se calculan contra `volumenProducido`, y las etiquetas lo dicen.
- El gráfico mensual sigue mostrando el volumen producido, con el eje nombrado en
  consecuencia para que no se confunda con venta real.

### Asistente — `src/lib/asistente/tools.ts`

La descripción de `obtener_produccion` tiene que distinguir los tres campos de
venta, para que el modelo no reporte el volumen interno cuando le preguntan
cuánto vendió Producción.

## Consecuencias esperadas

- El **margen consolidado sube**, porque el costo del pan deja de contarse dos
  veces.
- El **total de ventas del grupo baja** en el monto de la venta intercompañía, y
  pasa a representar solo plata que entró de terceros.
- El Índice 60 de las cuatro sucursales **no cambia**.

## Testing

- Vitest sobre las funciones puras nuevas: la serie externa mensual y la
  separación interno/externo del KPI. Se sigue la convención de
  `src/app/api/produccion-data/route.test.ts` (mockear `@/lib/google-sheets`,
  `@/lib/supabase`, `@/lib/supabase-controlpan` y `@/lib/auth-api` a nivel de
  módulo para evitar `server-only`).
- Verificación en el navegador: comparar el total consolidado y el Resumen por
  Sucursal antes y después, y confirmar que el Índice 60 de cada local quedó
  idéntico.
