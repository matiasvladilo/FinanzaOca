# Registro de Cierre de Caja

- [x] Guardar y consultar cierres con sesión existente, alcance por sucursal, total derivado y evento de auditoría.
- [x] Habilitar el formulario y el listado paginado, con filtros de mes y sucursal.
- [x] Conectar los cierres nuevos al análisis de staging desde el corte configurado y preservar los cierres históricos de la demostración.
- [x] Probar creación, reintentos, permisos, bloqueo de período, total de ventas y navegación en escritorio y móvil.

El alta admite un cierre por sucursal y fecha, incluso en un día sin ventas. El responsable se prellena con la sesión y puede editarse. El actor de auditoría se obtiene siempre de la sesión. Los tres importes son pesos chilenos enteros y no negativos. El total y el mes se calculan al guardar. Las fechas son de Chile, desde 2020 hasta hoy, y se puede registrar en períodos abiertos.

## Datos de la demostración en staging

La migración `20261127131722` crea las tablas, las políticas y el alta de cierres. La demostración del tablero usa cierres ficticios con el corte de La Reina el 1 de septiembre de 2026 y el de Bilbao el 3 de septiembre. Los cierres anteriores a cada corte provienen de los datos históricos ficticios de la vista aislada.

Para repetir la demostración después de reiniciar la rama de staging, abrir Ingreso de registros → Cierre de Caja con la sesión de administrador de prueba y registrar estos dos cierres si faltan. La migración se aplica en staging antes de cargar los datos. El responsable puede ser el nombre de prueba prellenado en el formulario.

| Fecha | Sucursal | Efectivo final | Tarjetas | Transferencias | Total |
| --- | --- | ---: | ---: | ---: | ---: |
| 4 de septiembre de 2026 | La Reina | $775.000 | $1.000.000 | $225.000 | $2.000.000 |
| 4 de septiembre de 2026 | Bilbao | $350.000 | $500.000 | $150.000 | $1.000.000 |

En septiembre, la demostración debe mostrar $3.000.000 de ventas consolidadas para esas dos sucursales. En agosto mantiene los cierres históricos ficticios. Este procedimiento corresponde a la rama de Supabase `gestion-locales-staging`.

## Verificación

- Staging confirmó el total y el mes calculados, la auditoría, un cierre en cero, el rechazo de duplicados y períodos cerrados y el acceso por sucursal.
- Chrome confirmó el filtro por sucursal con el administrador a 1280 px. A 375 px, un usuario de Puente registró un cierre ficticio de $45.000 y pudo verlo en el historial.
- Las pruebas de indicadores conservaron las cifras de agosto y combinaron los cierres de septiembre con los ajustes de traspasos confirmados. El resultado se validó para cada sucursal y en el consolidado.
