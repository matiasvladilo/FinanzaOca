# Entorno aislado de desarrollo para Gestión de Locales

**Fecha:** 25 de noviembre de 2026

**Estado:** aprobado para planificación

**Alcance:** preparar un entorno de código y datos que no lea ni escriba recursos de producción.

## Objetivo

Crear un espacio de trabajo aislado para implementar Gestión de Locales sin alterar la rama de trabajo actual, sus cambios sin confirmar, Google Sheets de producción ni el proyecto Supabase de producción.

El entorno debe permitir comenzar el desarrollo sin conexiones productivas. La navegación, los módulos y sus datos ficticios se implementarán en el plan de producto posterior. La persistencia real se conectará después a un proyecto Supabase de staging separado.

## Estado comprobado

- El repositorio está actualmente en la rama `rediseño` y contiene cambios locales que no pertenecen a Gestión de Locales.
- `.worktrees/` existe y Git confirma que está ignorado mediante `.gitignore`.
- El repositorio ya utiliza worktrees para otros trabajos.
- Node.js y npm están disponibles.
- Docker y Supabase CLI no están instalados.
- El archivo `.env.local` actual contiene conexiones y secretos de sistemas existentes y está ignorado por Git.
- El proyecto dispone de scripts `dev`, `build`, `lint` y `test`.

## Diseño aprobado

### 1. Aislamiento de Git

El desarrollo se realizará en:

```text
.worktrees/gestion-locales
```

La rama será:

```text
codex/gestion-locales
```

El worktree partirá del commit exacto que incluya la documentación aprobada. Antes de crearlo se verificará que la rama y la ruta destino no existan. Los cambios sin confirmar del árbol principal no se copiarán ni modificarán; la preparación no ejecutará `stash`, `checkout`, `add` ni `commit` sobre ellos.

### 2. Aislamiento de configuración

El `.env.local` del árbol principal no se copiará al worktree.

El worktree tendrá una configuración exclusivamente local y no versionada que contenga solo valores seguros, entre ellos:

- un `SESSION_SECRET` generado para desarrollo;
- una marca explícita de entorno no productivo;
- las variables mínimas necesarias para iniciar la aplicación sin conectarse a servicios productivos.

No se copiarán inicialmente:

- `SUPABASE_URL` de producción;
- `SUPABASE_SERVICE_ROLE_KEY` de producción;
- claves del proyecto de perfiles;
- credenciales de Google Service Account;
- identificadores de Google Sheets de producción;
- secretos de correo, informes o integraciones externas.

No basta con omitir el `.env.local` del árbol principal: los comandos podrían heredar variables del shell. Tests, linter y servidor se ejecutarán mediante un wrapper de desarrollo que construya un entorno de proceso desde una lista positiva mínima. No heredará variables `SUPABASE_*`, `USER_PROFILES_*`, `GOOGLE_*`, `SHEET_*`, `RESEND_*`, `ANTHROPIC_*`, `PREDICTHQ_*`, `CRON_*` ni otros secretos de integración.

El wrapper solo permitirá variables operativas no sensibles —por ejemplo `PATH`, `TMPDIR`, puerto, `NODE_ENV=development`— y los valores locales creados para este worktree. La aplicación debe fallar de forma visible y segura si una funcionalidad no disponible intenta usar una integración ausente. No debe recurrir silenciosamente a producción.

### 3. Datos ficticios del producto posterior

El plan funcional posterior utilizará un proveedor de datos ficticios, determinista y claramente identificado como demostración. Diseñar o implementar ese proveedor no forma parte de la preparación del worktree.

Los datos deben cubrir al menos:

- usuarios administrador y local ya representados por el modelo de sesión actual;
- sucursales La Reina y Bilbao;
- una factura de La Reina;
- un traspaso pendiente hacia Bilbao;
- confirmación del traspaso;
- gasto original, gasto ajustado e Índice 50;
- conservación del gasto consolidado.

Cuando se implemente, los datos ficticios no se mezclarán con los datos de ejemplo utilizados por el dashboard financiero actual salvo mediante una interfaz explícita de normalización.

### 4. Supabase de staging

La persistencia se incorporará en una segunda etapa mediante un proyecto Supabase separado de producción.

Condiciones:

- identidad de proyecto y claves proporcionadas específicamente para staging;
- tablas y migraciones exclusivas de Gestión de Locales;
- RLS habilitado desde la primera migración;
- usuarios de aplicación no duplicados;
- identidad derivada de la sesión firmada existente;
- pruebas de políticas sin `service_role`;
- datos ficticios o anonimizados;
- ninguna sincronización automática con producción.

La creación del proyecto remoto requiere una acción explícita posterior, porque Docker y Supabase CLI no están disponibles localmente y la creación cloud implica recursos externos. Su identidad pública de proyecto se registrará entonces en una lista positiva versionada para staging, obtenida directamente del nuevo proyecto y no desde la configuración productiva.

### 5. Barreras contra producción

La preparación incorporará un preflight bloqueante, ejecutado antes de tests, linter o servidor, que verifique que el entorno efectivo no contiene variables de integraciones productivas y que no existe un archivo de configuración copiado desde el árbol principal.

Antes de implementar persistencia se agregarán además verificaciones que impidan iniciar el módulo de escritura cuando:

- el entorno esté marcado como producción;
- falten variables de staging;
- la identidad del proyecto configurado no coincida con la identidad de staging incluida en la lista positiva versionada;
- el proveedor de datos no esté seleccionado explícitamente;
- una solicitud intente utilizar `service_role` en el flujo normal de usuario.

La validación positiva de staging no leerá ni copiará el `.env.local` productivo para realizar comparaciones. Las barreras deben estar cubiertas por pruebas automáticas. No dependerán únicamente de convenciones o advertencias en la documentación.

## Puesta en marcha del worktree

Una vez aprobado el plan de implementación:

1. crear el worktree y la rama;
2. registrar el commit de origen y comprobar que la ruta y rama sean las esperadas;
3. instalar dependencias con `npm ci` mediante el mismo entorno de proceso saneado, usando una caché temporal propia si fuera necesario;
4. crear la configuración local segura y no versionada;
5. ejecutar el preflight bloqueante con un entorno de proceso saneado;
6. ejecutar la suite de tests como línea base mediante el wrapper saneado;
7. ejecutar el linter mediante el mismo wrapper;
8. iniciar el servidor mediante el wrapper, en un puerto distinto si el árbol principal ya está activo;
9. solicitar únicamente una ruta segura que no active integraciones, como `/login`;
10. verificar de forma reproducible que el entorno efectivo no contiene URLs, claves o identificadores de integraciones y que el flujo ejercitado no intentó tráfico hacia ellas;
11. informar la ruta del worktree, commit de origen, resultados de línea base y URL local.

Si los tests o el linter fallan antes de implementar, se documentarán como fallos de línea base y no se continuará sin acordar si deben investigarse primero.

## Criterios de aceptación

- El árbol principal conserva todos sus cambios locales intactos.
- El nuevo trabajo ocurre únicamente en `codex/gestion-locales`.
- `.worktrees/gestion-locales` no aparece como contenido rastreable del repositorio principal.
- No se copia ningún secreto productivo.
- El preflight rechaza variables o archivos de integración no permitidos antes de ejecutar código de la aplicación.
- El servidor puede iniciar con configuración local saneada y servir `/login` sin intentar integraciones externas.
- Los tests y el linter tienen una línea base registrada.
- La posterior conexión a Supabase utiliza un proyecto de staging separado.

## Fuera de alcance de esta preparación

- Crear o modificar tablas de producción.
- Crear usuarios nuevos o reemplazar el login existente.
- Migrar datos históricos.
- Modificar Google Sheets.
- Desplegar la aplicación.
- Implementar el proveedor de datos ficticios y sus escenarios funcionales.
- Implementar todavía los módulos funcionales completos.
