# Cierre del MVP de Gestión de Locales

El trabajo y la demostración se realizan en el worktree de Gestión de Locales, con la sesión existente y una rama aislada de Supabase. Las fechas y los datos de prueba son ficticios.

- [x] Registrar Merma por sucursal. Guardar los cambios con su actor, motivo, valores y estado. Integrar los registros vigentes en el análisis de staging con el corte de cada sucursal.
- [x] Consultar Facturas, Traspasos, Cierres, Merma y cambios de período en un Historial de solo lectura. Buscar por módulo, fecha del evento, sucursal, actor, estado y acción. Aplicar RLS a los eventos y autorizar los filtros en el servidor.
- [x] Conectar la vista de Producción y la generación de informes a los adaptadores de prueba. Verificar los cálculos y la vista previa de los informes con datos ficticios y el envío desactivado.
- [x] Completar las solicitudes y acciones auditadas de Cierre de Caja.
- [x] Ejecutar las pruebas de permisos, regresión financiera, entorno aislado y navegación. Documentar la demostración, el alcance de los cortes y la verificación pendiente para un despliegue.

## Datos de demostración

Los cortes de prueba son el 1 de septiembre de 2026 para La Reina y Producción, y el 3 de septiembre de 2026 para Bilbao. Los importes del histórico ficticio de agosto son $10.000 en Merma de los locales y $50.000 en costos de Producción. Si se reinicia la rama de staging, se pueden volver a registrar los siguientes valores ficticios de septiembre en los módulos de registros.

| Fecha | Sucursal | Módulo | Registro | Importe |
| --- | --- | --- | --- | ---: |
| 4 de septiembre de 2026 | La Reina | Merma | Pan de prueba, Vencimiento | $8.000 |
| 8 de septiembre de 2026 | Bilbao | Merma | Fruta de prueba, Vencimiento | $5.000 |
| 4 de septiembre de 2026 | Producción | Merma | Masa de prueba, Rotura | $2.000 |
| 4 de septiembre de 2026 | Producción | Facturas | Gasto de proveedor de prueba con pago por transferencia | $180.000 |

En la vista de Producción, septiembre muestra $1.180.000 de ventas ficticias, $180.000 de costos y $2.000 de merma. El informe exclusivo de Producción muestra un pedido, los importes de ventas y costos del día correspondiente y los mismos totales del período. El informe de las cuatro sucursales de venta muestra $13.000 de merma. Los cierres de venta de La Reina y Bilbao tienen [sus propios datos de demostración](2026-11-27-gestion-locales-cierre-caja.md).

## Verificación final en staging

- La rama aislada tiene las migraciones de Merma, Historial, lectura de Producción y acciones de Cierre de Caja.
- Un administrador inició sesión y cambió entre áreas en Chrome a 1280 px. Un usuario de Bilbao inició sesión a 375 px, registró una merma ficticia y consultó su evento en el Historial.
- El Historial de Merma registró una corrección de $8.500 a $8.000 con su motivo. Rechazó el acceso de otra sucursal y conservó la visibilidad de los traspasos para origen y destino.
- Cierre de Caja conservó el identificador original tras una corrección de $25.000 a $30.000. La anulación retiró el cierre de ventas y la restauración lo reincorporó.
- El informe y el cron de prueba devolvieron una vista previa con cero correos enviados. El perfil de Producción leyó solo su análisis con los permisos de la sesión existente.
- Pasaron 274 pruebas de Vitest y 47 de scripts. Cinco pruebas remotas opcionales de Vitest quedaron omitidas en la ejecución local. Los flujos remotos se comprobaron por separado contra staging. Pasó TypeScript del código fuente y la revisión de ESLint encontró cero diagnósticos nuevos.

## Validación de la compilación

Las seis rutas financieras afectadas delegan al mismo código desde sus respectivos módulos internos. Next.js conserva cada ruta y la configuración de ejecución de informes. TypeScript carga explícitamente los tipos globales de Node y React en el worktree.

Pasaron la comprobación global de TypeScript, el comando estándar `npm run build` y la compilación con Webpack. Se usó una copia temporal con la red externa bloqueada, la fuente Inter de Google Fonts disponible localmente y el entorno sin credenciales operativas. Las pruebas de aplicación y los recorridos de staging volvieron a pasar.

La compilación estándar arrancó con `next start`. El login devolvió HTTP 200. Una visita a Registros sin sesión redirigió al login y la generación de informes sin sesión devolvió HTTP 401.

Los cortes y las ventas ficticias se usan solo en staging. La validación de un despliegue requiere confirmar el destino de los registros, las fuentes reales de Producción, los cortes por sucursal y la configuración de envío de informes.
