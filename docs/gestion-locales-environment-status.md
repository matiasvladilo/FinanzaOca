# Estado del entorno de Gestión de Locales

Para retomar el trabajo desde otra sesión, consulta [CLAUDE.md](../CLAUDE.md).

La rama `codex/gestion-locales` tiene un entorno local verificado en macOS. La prueba del 25 de noviembre de 2026 obtuvo HTTP 200 en `/login` con las conexiones salientes bloqueadas.

- [x] Worktree `<FinanzaOca>/.worktrees/gestion-locales`, creado desde `26e57a2`.
- [x] `.env.local` con configuración local, ignorado y fuera del control de versiones.
- [x] Instalación con `npm ci` mediante el guard de entorno. Los manifiestos de dependencias conservaron sus hashes.
- [x] Preflight con lista de variables permitidas, sin exponer sus valores.
- [x] Pruebas del guard (13/13), Vitest (45/45) y ESLint de ambos scripts del guard.
- [x] ESLint global registrado como línea base. Tiene 76 errores y 27 advertencias heredados. Con la excepción aprobada se exige lint dirigido de los archivos de código modificados.
- [x] `/login` devolvió HTTP 200 y mostró «Iniciar sesión». El único socket TCP de Next escuchaba en `127.0.0.1:3100`. El servidor se detuvo al finalizar.

## Repetir la comprobación

Desde el worktree aislado, ejecutar en una terminal:

```sh
/usr/bin/sandbox-exec -p '(version 1) (allow default) (deny network-outbound)' \
  /usr/local/bin/node scripts/run-gestion-locales-isolated.mjs \
  /usr/local/bin/npm run dev -- --webpack --hostname 127.0.0.1 --port 3100
```

Con el servidor listo, ejecutar desde otra terminal:

```sh
/usr/bin/curl --noproxy '*' --max-time 25 --fail --silent --show-error \
  --output /dev/null --write-out '%{http_code}\n' http://127.0.0.1:3100/login
```

Detener el servidor con Ctrl+C. Si Next actualiza `next-env.d.ts`, revisar el diff y restaurar solo la importación generada para que apunte a `./.next/types/routes.d.ts`.

## Resultados de la comprobación

- Webpack permitió compilar y servir el login con el bloqueo de red activo. Con Turbopack, el proceso auxiliar de PostCSS falló y el login devolvió HTTP 500.
- En la primera prueba con Webpack, la resolución de Google Fonts falló y Next usó una fuente de respaldo. El sandbox mantuvo bloqueado el tráfico saliente del servidor durante ambas pruebas.
- La comprobación cubrió la pantalla de login. La sesión iniciada y los permisos por rol corresponden a las pruebas del primer incremento funcional.

## Facturas: valores por defecto y filtros, 28 de noviembre de 2026

El formulario ya no pregunta el tipo —toda factura se guarda como `GASTO`— y precarga la fecha de ingreso con hoy. Si el vencimiento no cae en el mes en curso, el primer envío se frena y pide confirmación, sin impedir la carga: registrar una factura del mes anterior es una operación normal.

El listado se filtra por rango de fecha (a elección sobre el vencimiento o el ingreso), número de factura parcial y monto exacto. Los filtros se validan en la ruta y bajan a la consulta; filtrar en el navegador habría alcanzado solo a las 50 filas de la página visible.

Línea base tras el cambio: 315 pruebas Vitest pasando y 5 omitidas, 47 de scripts, cero errores de TypeScript y lint limpio en los archivos modificados.

## Catálogos compartidos, 28 de noviembre de 2026

Proveedor, tipo de merma, producto y persona de retiro corporativo se eligen de un catálogo compartido en vez de escribirse a mano. Quien carga puede agregar un valor nuevo y seguir trabajando: nace en estado pendiente y un administrador lo aprueba o lo fusiona desde `/registros/catalogos`. Con tipo Corporativo el segundo campo de Merma pasa a pedir la persona que retiró.

El catálogo es consultivo: los registros siguen guardando texto y no se tocó ninguna tabla existente. **Fusionar no reescribe registros ya guardados**, porque saltearía el historial de auditoría; el beneficio es hacia adelante.

La migración `20261128120000_gestion_locales_catalogos.sql` está aplicada en la rama `gestion-locales-staging` (allí figura con la marca `20261128194439`, que asigna el servidor). Producción no la tiene: es otra instancia y su última migración sigue siendo la del 16 de noviembre.

`scripts/extraer-catalogos.mjs` agrupa los valores de las planillas con sus variantes para revisarlos antes de sembrarlos. Necesita credenciales de Google Sheets, así que recibe las filas ya exportadas y no corre en el worktree aislado.

Línea base tras el cambio: 358 pruebas Vitest pasando y 5 omitidas, 52 de scripts, cero errores de TypeScript y lint limpio en los archivos del módulo.

## Revisión de código del 27 de noviembre de 2026

Se revisaron los veinte commits de la rama. Las políticas RLS, la derivación del alcance por rol y sucursal, la emisión de tokens y el manejo de credenciales fuera del repositorio se verificaron correctos. No hay secretos versionados. Se corrigieron tres puntos:

- El disparador del cron ya no acepta el secreto por query string. Solo se admite la cabecera `x-cron-secret`, porque los parámetros de URL quedan en logs de acceso, CDN y cabeceras `Referer`.
- La comparación del secreto del cron pasó a tiempo constante sobre digests SHA-256.
- `isIsolatedWorkspace()` exige además `NODE_ENV=development`. Si el marcador se filtrara al entorno de un despliegue, la vista de pruebas quedaría activa en producción y los informes programados dejarían de entregarse en silencio. El lanzador aislado ya fuerza ese valor, así que el flujo local no cambia.

## Qué sigue

- [x] Construir la selección de áreas y el selector permanente con la autenticación existente.
- [x] Probar el login, el acceso a las nuevas rutas y la navegación con administrador y usuario de local en el entorno aislado. [Plan de navegación](superpowers/plans/2026-11-25-gestion-locales-area-navigation.md)
- [x] Preparar PostgreSQL en memoria para replicar y probar permisos por sucursal. [Plan de datos y permisos](superpowers/plans/2026-11-25-gestion-locales-data-permissions.md)
- [x] Validar los campos y el importe original de las facturas en el servidor.
- [x] Emitir y verificar localmente el token de acceso del módulo a partir de la sesión firmada.
- [x] Crear la rama Supabase `gestion-locales-staging` sin copiar datos productivos y verificar el token técnico en su Data API.
- [x] Implementar creación, consulta y trazabilidad de Facturas en staging. [Plan y verificación de Facturas](superpowers/plans/2026-11-26-gestion-locales-facturas.md)
- [x] Validar en formulario, servidor y Supabase staging el subtipo fijo Factura y el número obligatorio para pagos por cheque.
- [x] Implementar correcciones, anulaciones, restauración, historial y reglas por período en Facturas. [Plan y verificación](superpowers/plans/2026-11-26-gestion-locales-facturas-acciones.md)
- [x] Implementar Traspasos Financieros, reservas de Facturas y ajustes por mes y sucursal en staging. [Plan y verificación](superpowers/plans/2026-11-26-gestion-locales-traspasos.md)
- [x] Integrar los ajustes confirmados en el tablero, Ventas y Factor Índice de localhost con corte por sucursal. [Plan y verificación](superpowers/plans/2026-11-26-gestion-locales-indicadores.md)
- [x] Implementar Cierre de Caja en staging e integrar sus ventas a los indicadores de prueba. [Plan y verificación](superpowers/plans/2026-11-27-gestion-locales-cierre-caja.md)
- [x] Implementar Merma y las acciones auditadas de Merma y Cierre de Caja.
- [x] Implementar Historial general con alcance por rol, sucursal y participación.
- [x] Integrar Producción y los informes en la vista aislada de transición. [Datos y verificación](superpowers/plans/2026-11-27-gestion-locales-cierre-mvp.md)
- [x] Probar los flujos en localhost con las cuentas existentes y verificar permisos y cálculos en Supabase staging.
- [x] Resolver la validación global de tipos y verificar `npm run build` en una copia aislada. También pasó la compilación con Webpack.
- [x] Verificar el destino aislado y las diez migraciones, identificar las fuentes por configuración y probar los disparadores de informes con servicios simulados. [Validación antes de habilitar datos reales](gestion-locales.md#17-validación-antes-de-habilitar-datos-reales)
- [x] Endurecer el disparador del cron y el marcador de aislamiento tras la revisión de código.
- [x] Precargar los valores fijos de Facturas, avisar cuando el vencimiento cae fuera del mes en curso y filtrar el listado por fecha, número y monto.
- [x] Catálogos compartidos de proveedores, tipos de merma, productos y personas de retiro, con alta pendiente y revisión del administrador. [Especificación](superpowers/specs/2026-11-28-catalogos-gestion-locales-design.md) · [Plan](superpowers/plans/2026-11-28-catalogos-gestion-locales.md) [Especificación](superpowers/specs/2026-11-27-facturas-valores-por-defecto-y-filtros-design.md) · [Plan](superpowers/plans/2026-11-28-facturas-valores-por-defecto-y-filtros.md)
- [ ] **Bloqueo antes de habilitar envíos:** rotar `CRON_SECRET` en Netlify. Las funciones programadas anteriores a `4ea9bd3` construían la URL con `?secret=` y la registraban completa con `console.log`, por lo que el valor vigente quedó en los logs de funciones de cualquier despliegue que haya corrido esa versión. La rotación es independiente del arreglo de código.
- [ ] Confirmar la rama de destino, las conexiones de Producción y las fechas de corte reales por sucursal.
- [ ] Verificar los interruptores, el remitente y la entrega a un destinatario autorizado antes de habilitar envíos.

El lanzador de pruebas sirve la aplicación en el puerto 3100 y conecta solamente con `gestion-locales-staging`. El entorno quedó disponible para revisión local.
