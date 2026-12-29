# Plan de navegación entre áreas

El primer incremento de [Gestión de Locales](../../gestion-locales.md) cubre la entrada posterior al login y el cambio entre áreas. Se trabaja en `codex/gestion-locales` con el guard local y tráfico saliente bloqueado durante la prueba de Next.

- [x] Probar el login y el middleware con sesiones firmadas de administrador, local y roles heredados. Cubrir falta de sesión, perfiles de local sin sucursal y rutas financieras existentes.
- [x] Usar `/areas` después del login de administrador y local con sucursal. Mantener `/` para usuario heredado y `/produccion` para producción. Resolver el destino de análisis como `/` o `/ventas` según el rol.
- [x] Construir `/areas` y `/registros` con el header, los tokens y las tarjetas de La Oca. La entrada de registros identifica su alcance y muestra los módulos previstos como pendientes. La sesión firmada determina qué enlaces se muestran.
- [x] Añadir el selector al sidebar de escritorio y a la navegación inferior móvil. Usar enlaces internos sin cerrar sesión e indicar el área activa. Advertir sobre filtros transitorios al salir de análisis.
- [x] Ejecutar Vitest, ESLint dirigido, comprobación de tipos y una prueba local de navegación. Registrar los resultados y el alcance pendiente de persistencia.

La prueba del 25 de noviembre de 2026 recorrió login, selección, cambio de área y cierre de sesión con un administrador a 1280 px y un usuario de local a 375 px. También comprobó que cancelar el aviso de filtros mantiene la vista de análisis, y que cerrar sesión devuelve a login al volver a solicitar registros. Vitest aprobó 71 pruebas y ESLint dirigido pasó.

El chequeo de TypeScript sobre `src/` pasó. Después de compilar las rutas financieras en desarrollo, el chequeo con los tipos generados de Next señaló dos exportaciones preexistentes en rutas API, `fetchCierreCajaData` en `cierre-caja` y `agregarGastos` en `ventas`. Esas rutas quedan pendientes de corregir y verificar antes de publicar.

La persistencia y los permisos sobre los datos de los módulos quedan para el siguiente incremento. Las pruebas del selector verifican acceso a rutas, alcance mostrado y navegación.
