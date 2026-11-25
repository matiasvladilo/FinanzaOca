# Entorno aislado de desarrollo para Gestión de Locales

**Fecha:** 25 de noviembre de 2026

**Estado:** aprobado para planificación

**Alcance:** preparar un entorno de código y datos que no lea ni escriba recursos de producción.

## Objetivo

Crear un espacio de trabajo aislado para implementar Gestión de Locales sin alterar la rama de trabajo actual, sus cambios sin confirmar, Google Sheets de producción ni el proyecto Supabase de producción.

El entorno debe permitir desarrollar y demostrar inicialmente la navegación y los módulos con datos ficticios. La persistencia real se conectará después a un proyecto Supabase de staging separado.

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

El worktree partirá del último commit limpio que incluya la documentación aprobada. Los cambios sin confirmar del árbol principal no se copiarán ni modificarán.

### 2. Aislamiento de configuración

El `.env.local` del árbol principal no se copiará al worktree.

El worktree tendrá una configuración exclusivamente local y no versionada que contenga solo valores seguros, entre ellos:

- un `SESSION_SECRET` generado para desarrollo;
- `GESTION_LOCALES_DATA_SOURCE=mock`;
- una marca explícita de entorno no productivo;
- las variables mínimas necesarias para iniciar la aplicación sin conectarse a servicios productivos.

No se copiarán inicialmente:

- `SUPABASE_URL` de producción;
- `SUPABASE_SERVICE_ROLE_KEY` de producción;
- claves del proyecto de perfiles;
- credenciales de Google Service Account;
- identificadores de Google Sheets de producción;
- secretos de correo, informes o integraciones externas.

La aplicación debe fallar de forma visible y segura si una funcionalidad no disponible intenta usar una integración ausente. No debe recurrir silenciosamente a producción.

### 3. Datos del MVP

La primera etapa utilizará un proveedor de datos ficticios, determinista y claramente identificado como demostración.

Los datos deben cubrir al menos:

- usuarios administrador y local ya representados por el modelo de sesión actual;
- sucursales La Reina y Bilbao;
- una factura de La Reina;
- un traspaso pendiente hacia Bilbao;
- confirmación del traspaso;
- gasto original, gasto ajustado e Índice 50;
- conservación del gasto consolidado.

Los datos ficticios no se mezclarán con los datos de ejemplo utilizados por el dashboard financiero actual salvo mediante una interfaz explícita de normalización.

### 4. Supabase de staging

La persistencia se incorporará en una segunda etapa mediante un proyecto Supabase separado de producción.

Condiciones:

- URL y claves diferentes de producción;
- tablas y migraciones exclusivas de Gestión de Locales;
- RLS habilitado desde la primera migración;
- usuarios de aplicación no duplicados;
- identidad derivada de la sesión firmada existente;
- pruebas de políticas sin `service_role`;
- datos ficticios o anonimizados;
- ninguna sincronización automática con producción.

La creación del proyecto remoto requiere una acción explícita posterior, porque Docker y Supabase CLI no están disponibles localmente y la creación cloud implica recursos externos.

### 5. Barreras contra producción

Antes de implementar persistencia se agregarán verificaciones que impidan iniciar el módulo de escritura cuando:

- el entorno esté marcado como producción;
- falten variables de staging;
- la URL configurada coincida con la URL productiva conocida;
- el proveedor de datos no esté seleccionado explícitamente;
- una solicitud intente utilizar `service_role` en el flujo normal de usuario.

Las barreras deben estar cubiertas por pruebas automáticas. No dependerán únicamente de convenciones o advertencias en la documentación.

## Puesta en marcha del worktree

Una vez aprobado el plan de implementación:

1. crear el worktree y la rama;
2. instalar dependencias con `npm install`;
3. crear la configuración local segura y no versionada;
4. ejecutar la suite de tests como línea base;
5. ejecutar el linter;
6. iniciar el servidor local en un puerto distinto si el árbol principal ya está activo;
7. comprobar que no existen conexiones a Supabase, Sheets ni servicios productivos;
8. informar la ruta del worktree y la URL local.

Si los tests o el linter fallan antes de implementar, se documentarán como fallos de línea base y no se continuará sin acordar si deben investigarse primero.

## Criterios de aceptación

- El árbol principal conserva todos sus cambios locales intactos.
- El nuevo trabajo ocurre únicamente en `codex/gestion-locales`.
- `.worktrees/gestion-locales` no aparece como contenido rastreable del repositorio principal.
- No se copia ningún secreto productivo.
- La aplicación puede iniciar con una sesión local y datos ficticios.
- Ninguna acción del MVP realiza lecturas o escrituras sobre Supabase o Google Sheets de producción.
- Los tests y el linter tienen una línea base registrada.
- La posterior conexión a Supabase utiliza un proyecto de staging separado.

## Fuera de alcance de esta preparación

- Crear o modificar tablas de producción.
- Crear usuarios nuevos o reemplazar el login existente.
- Migrar datos históricos.
- Modificar Google Sheets.
- Desplegar la aplicación.
- Implementar todavía los módulos funcionales completos.
