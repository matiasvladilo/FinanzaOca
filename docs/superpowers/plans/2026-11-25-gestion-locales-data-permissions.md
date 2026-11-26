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
- [ ] Identificar un proyecto de pruebas separado y verificar que permite un JWT técnico de corta duración, firmado con una clave asimétrica exclusiva del entorno. Probar un JWT válido e inválido contra la Data API con una clave publicable y `role: authenticated`.
- [ ] Implementar la tabla y el historial de Facturas con migraciones revisables. Conservar monto completo, controles de duplicidad, identidad de la sesión y reglas de sucursal.
- [ ] Añadir API y pantalla de Facturas con la skill corporativa de La Oca. Probar el flujo como administrador y al menos dos locales con registros ficticios.

El proyecto de pruebas necesita una referencia propia. El 26 de noviembre de 2026, los proyectos existentes relacionados coincidían con integraciones ya configuradas. El proyecto nuevo debe empezar vacío y se aceptará únicamente su referencia explícita para la prueba remota.

La prueba local crea una clave efímera, firma con la sesión vigente y verifica el JWT antes de trasladar sus claims a PostgreSQL. En Supabase, PostgREST se encarga de esa verificación. Repetir allí los casos de token válido, vencido y firmado con otra clave, usando la clave publicable. Verificar también que el rol autenticado no obtenga acceso a tablas fuera del módulo. La documentación de [claves JWT de Supabase](https://supabase.com/docs/guides/auth/signing-keys) describe cómo importar una clave asimétrica y usar un JWT emitido fuera de Supabase Auth.

La tabla de prueba es efímera y se crea solo durante Vitest. Los datos de Facturas, su esquema definitivo y la importación de cualquier clave quedan fuera de esta prueba.

Resultado local del 25 de noviembre de 2026: 99 pruebas Vitest aprobadas, incluidas 28 de alcance, políticas y validación de facturas. Pasaron ESLint dirigido y el chequeo de TypeScript de `src/`.

Resultado local del 26 de noviembre de 2026: 106 pruebas Vitest aprobadas. El token se verificó con una clave efímera y se usaron sus claims para ejecutar la misma consulta SQL con un administrador y dos locales. La prueba rechazó sesiones sin acceso, tokens vencidos y firmas de otra clave.
