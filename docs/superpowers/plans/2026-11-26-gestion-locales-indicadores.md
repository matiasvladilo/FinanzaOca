# Integración de gastos e indicadores

- [x] Aplicar la fecha de corte por local a los gastos históricos de Sheets, las facturas nuevas y los traspasos confirmados.
- [x] Integrar los valores ajustados en la respuesta diaria y mensual que consumen Ventas, Factor Índice y el tablero.
- [x] Conservar los importes de las facturas por proveedor y medio de pago, los cierres que alimentan ventas y los cálculos existentes de fechas.
- [x] Verificar un mes anterior al corte y uno posterior con cierre ficticio, registros de staging y pruebas por perfil.

Cada local integrado conserva las facturas de Sheets anteriores al corte y usa facturas de Supabase desde el día de corte, inclusive. Un traspaso solo suma si su fecha de imputación alcanza el corte de las dos sucursales. Así se incorpora el par completo incluso cuando los locales cambian de fuente en días diferentes.

La integración en este paso corresponde al conjunto de locales atendidos por `/api/ventas`. Producción tiene una fuente y un agregado aparte. En staging se prueban La Reina y Bilbao sin acceder a planillas de producción. El cálculo de ventas usa el flujo existente de Cierre de Caja con valores de prueba en la vista aislada.

El lanzador aislado acepta estas dos variables opcionales en el `.env.local` del worktree. La opción de datos ficticios requiere cortes válidos y solo se activa en la vista aislada con el puente de staging.

```dotenv
GESTION_LOCALES_CORTE_GASTOS={"la-reina":"2026-09-01","bilbao":"2026-09-03"}
GESTION_LOCALES_ANALISIS_FICTICIO=1
```

La comprobación en localhost usó datos con forma de Sheets y filas de Supabase staging. Agosto mostró $370.000 de gasto histórico. Septiembre mostró $600.000 en La Reina con índice de 30 %, $700.000 en Bilbao con índice de 70 % y $1.300.000 consolidados. Se comprobaron los perfiles administrador, La Reina, Bilbao y Puente. Las filas históricas posteriores al corte, un traspaso confirmado antes del corte de Bilbao y un traspaso pendiente quedaron fuera del cálculo.

En Chrome, el tablero y Factor Índice se revisaron a 1280 px. Ventas se revisó con sesión local de Bilbao a 375 px. Pasaron 196 pruebas Vitest y 47 del entorno aislado y el puente.
