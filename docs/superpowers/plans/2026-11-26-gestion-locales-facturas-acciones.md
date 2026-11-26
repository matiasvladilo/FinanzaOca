# Correcciones y anulaciones de Facturas

- [x] Ejecutar las transiciones en una transacción de PostgreSQL con autorización por rol y sucursal, historial y revisión de concurrencia.
- [x] Habilitar consulta del historial y administración de períodos para el administrador. Los meses calendario comienzan abiertos y se consultan por fecha de emisión.
- [x] Conectar el flujo en Facturas. El local solicita corrección o anulación en su sucursal. El administrador corrige, anula, restaura o rechaza solicitudes con motivo.
- [x] Probar el flujo completo en staging con administrador y dos locales, incluidas las correcciones que cambian de período. Comprobar la vista en escritorio y móvil.

Cada operación exige un motivo. Corregir, anular o restaurar en un mes cerrado requiere autorización administrativa explícita, registrada junto al cambio. Una corrección verifica tanto la fecha de emisión original como la propuesta. Para registrar una factura nueva en un mes cerrado, el administrador debe reabrir ese mes. Una solicitud o su rechazo conserva los valores financieros.

El historial conserva los valores antes y después de cada cambio, el actor de la sesión, la fecha y el motivo. La anulación conserva la factura y su folio. El administrador puede restaurarla mediante una nueva transición auditada.

Las migraciones de staging son `20261126205332` y `20261126210122`. La prueba de flujo comprobó ocho movimientos de auditoría y la reapertura del período ficticio utilizado. El formulario y el historial se revisaron a 375 y 1280 px. Pasaron 153 pruebas Vitest locales, 44 del entorno aislado y el puente, ESLint dirigido y TypeScript de `src/`.
