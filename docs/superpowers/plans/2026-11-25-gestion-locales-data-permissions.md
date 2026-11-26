# Plan de base de pruebas y permisos para Facturas

La primera etapa valida el alcance por sucursal de [Gestión de Locales](../../gestion-locales.md). La sesión firmada de FinanzaOca sigue siendo la fuente de identidad. Las pruebas usan PostgreSQL embebido en memoria y registros ficticios. La integración con Supabase se comprobará en un proyecto de pruebas con su propia configuración de claves.

## Base local

- [x] Añadir PGlite como dependencia de desarrollo y fijar su versión en el archivo de bloqueo.
- [x] Centralizar el alcance de registros en `src/lib/gestion-locales/authorization.ts`. Un administrador puede consultar todas las sucursales o elegir una explícita. Un local recibe su sucursal de la sesión y el servidor rechaza una solicitud para otra. Los demás roles y las asignaciones desconocidas quedan fuera.
- [x] Probar lectura, inserción, actualización, atribución del creador y prohibición de borrado con `anon` y `authenticated` sin `BYPASSRLS`. La tabla ficticia vive en `src/lib/gestion-locales/test-fixtures/branch-policy.sql` y se crea desde cero en las pruebas.
- [x] Ejecutar Vitest y lint dirigido. Documentar qué prueba cubre SQL y qué debe verificarse todavía en Supabase.

## Supabase de pruebas y Facturas

- [x] Preparar la validación de entrada de Facturas en `src/lib/gestion-locales/invoice-input.ts`. Validar ambas fechas, tipo, emisor y monto entero positivo en CLP, derivar el mes de la fecha de emisión y preservar los folios como texto.
- [x] Firmar en el servidor un JWT de alcance limitado usando la sesión existente. Comprobar firma ES256, emisor del proyecto, audiencia autenticada y vencimiento máximo de un minuto, acotado al vencimiento de la sesión.
- [x] Verificar en la rama Supabase `gestion-locales-staging` que su Data API acepta un JWT técnico de corta duración con una clave asimétrica exclusiva del entorno. Probar tokens válidos, vencidos y con firma incorrecta, usando una clave publicable y `role: authenticated`.
- [x] Implementar la tabla y la auditoría de creación de Facturas. Conservar monto completo, controles de duplicidad, identidad de la sesión y reglas de sucursal.
- [x] Añadir API y pantalla de Facturas con la skill corporativa de La Oca. Probar el flujo como administrador y dos locales con registros ficticios. [Plan de Facturas](2026-11-26-gestion-locales-facturas.md)

La rama persistente `gestion-locales-staging` tiene la referencia `mjvauumikbzgensszcuj` y se creó sin datos de producción. Supabase informó `ACTIVE_HEALTHY` para el proyecto de la rama y `MIGRATIONS_FAILED` para la importación automática de migraciones heredadas. El catálogo público estaba vacío antes de crear la tabla ficticia. La rama se usa para probar Gestión de Locales. Queda pendiente evaluar la importación del esquema heredado antes de una prueba integrada con el resto del sistema.

La prueba local crea una clave efímera, firma con la sesión vigente y verifica el JWT antes de trasladar sus claims a PostgreSQL. En la rama remota, se importó una clave ES256 distinta y se probó la verificación de PostgREST. La prueba usa la tabla ficticia `public.gestion_locales_access_probe`, dos filas de ejemplo y las mismas políticas de la prueba local. La verificación de permisos en otras tablas queda pendiente hasta disponer del esquema heredado en una rama de prueba. [Claves JWT de Supabase](https://supabase.com/docs/guides/auth/signing-keys)

La suite de integración remota se ejecuta solo al habilitarla explícitamente. El emisor lee la configuración privada de la rama desde `~/.supabase/finanzaoca-staging-mjvauumikbzgensszcuj.json`. Mantener ese archivo fuera del repositorio y del servidor Next local.

```sh
/usr/bin/env -i PATH=/usr/local/bin:/usr/bin:/bin GESTION_LOCALES_STAGING_PROBE=1 \
  /usr/local/bin/node node_modules/vitest/vitest.mjs run src/lib/gestion-locales/supabase-staging.test.ts
```

Resultado local del 25 de noviembre de 2026: 99 pruebas Vitest aprobadas, incluidas 28 de alcance, políticas y validación de facturas. Pasaron ESLint dirigido y el chequeo de TypeScript de `src/`.

Resultado local del 26 de noviembre de 2026: 106 pruebas Vitest aprobadas. El token se verificó con una clave efímera y se usaron sus claims para ejecutar la misma consulta SQL con un administrador y dos locales. La prueba rechazó sesiones sin acceso, tokens vencidos y firmas de otra clave.

Resultado remoto del 26 de noviembre de 2026: cinco pruebas aprobaron. La Data API aplicó el alcance de administrador, Bilbao y La Reina, permitió una actualización propia, bloqueó escrituras ajenas y denegó solicitudes anónimas y JWT inválidos.
