# Plan de conexión a producción de Gestión de Locales

**Objetivo** · Que el área de registros (Facturas, Traspasos, Cierre de Caja, Merma, Historial, Catálogos) escriba y lea de una base real desde Netlify, en vez de depender del worktree aislado y del relay local contra staging. Mientras eso no exista, el área está cerrada con llave: solo admin entra.

**Punto de partida al 22 de diciembre de 2026** · Rama `merge/gestion-locales-master`, con `master` ya mergeado (`e22179d`) y el candado puesto (`4e53401`). 529 pruebas Vitest pasando, cero errores de TypeScript. El código funciona de punta a punta — lo verificado en el entorno aislado sigue en pie —; lo que falta es a dónde hablarle.

## Lo que se verificó hoy, no lo que se recuerda

| Medida | Valor |
| --- | --- |
| Migraciones `gestion_locales%` en producción (`xxmiujtywnnlqmekakzq`) | **0** |
| Tablas `gestion_locales%` en producción | **0** de 28 |
| Última migración de producción | `20261208123529 products_paused_at` |
| Migraciones aplicadas en staging (`mjvauumikbzgensszcuj`) | **19** |
| De esas, que **no están en git** | **4** (las de catálogo del 14 de diciembre) |
| Estado de la rama Supabase `gestion-locales-staging` | **`MIGRATIONS_FAILED`** |

Dos cosas de esa tabla cambian el plan y conviene leerlas despacio.

**La rama de Supabase está en `MIGRATIONS_FAILED`.** El proyecto de preview responde (`ACTIVE_HEALTHY`) y por eso el entorno aislado funciona, pero la rama como tal quedó en estado fallido. Mientras siga así, "mergear la rama de Supabase" no es un camino disponible: hay que averiguar qué migración la dejó en ese estado antes de apoyarse en ese mecanismo.

**Hay esquema vivo que no está versionado.** Las cuatro migraciones de catálogo del 14 de diciembre están aplicadas en staging y existen en disco, sin commitear, en `.worktrees/gestion-locales` (junto a 34 archivos modificados y el área `administracion`). Si ese worktree se limpia, se pierde el SQL de algo que ya está corriendo. **Es lo primero del plan y no depende de ninguna decisión.**

## La decisión que bloquea todo lo demás

Producción (`xxmiujtywnnlqmekakzq`) es la base de **ConectOca**: productos, pedidos, lotes, reclamos, etiquetas. Las tablas de Gestión de Locales son de FinanzasOca y no tienen ninguna relación con ese esquema.

| Opción | A favor | En contra |
| --- | --- | --- |
| **A. Mismo proyecto que ConectOca** | Es donde ya apunta `SUPABASE_URL`; el preview de la rama ya está armado así; cero infraestructura nueva | Mezcla dos productos en una base; el blast radius de una migración crece; las políticas RLS conviven con las de ConectOca |
| **B. Proyecto propio de FinanzasOca** | Aislamiento real: una migración del módulo no puede romper los pedidos; permisos y claves separadas | Un proyecto más que pagar y mantener; hay que rehacer la rama de staging; `records-staging.ts` deja de poder reusar el `parent` que tiene hardcodeado |

**Recomendación: B.** El módulo escribe plata y audita acciones; que un error suyo no pueda tocar la base que despacha pedidos vale el proyecto extra. Pero es una decisión de infraestructura y de costo, no técnica, y nada de lo que sigue arranca sin que esté tomada.

## 1. Poner el esquema vivo en git

- [ ] Revisar las 34 modificaciones y los 10 archivos sin trackear de `.worktrees/gestion-locales`, separar lo que es trabajo terminado de lo que quedó a medias, y commitear al menos las 4 migraciones de catálogo. Son `20261214153000`, `20261214161000`, `20261214171000` y `20261214164000` en disco; en staging figuran con las marcas que asignó el servidor (`20261214205426`, `20261214210725`, `20261214211812`, `20261214212714`).
- [ ] Verificar que la lista de migraciones del repositorio y la de staging coincidan archivo por archivo. Hoy el repositorio tiene **15 commiteadas** y staging **19 aplicadas**: las 4 de diferencia son exactamente las de catálogo. Ojo que las marcas no coinciden ni en las que sí están versionadas — `20261212120000` en el repositorio es `20261212140338` en staging —, así que la comparación va por nombre, no por número.

**Terminado cuando** no queda SQL aplicado que no esté versionado, y `supabase/migrations` reproduce staging desde cero.

## 2. Decidir el destino y prepararlo

- [ ] Resolver A o B con quien paga la infraestructura.
- [ ] Averiguar qué dejó la rama `gestion-locales-staging` en `MIGRATIONS_FAILED`. Si se va por B, igual hace falta saberlo antes de rearmar staging contra el proyecto nuevo.
- [ ] Crear el proyecto (si B) y una rama de staging equivalente, para no perder el entorno donde hoy se prueba.

## 3. Aplicar las migraciones al destino

- [ ] Aplicar en orden las 22 migraciones del repositorio sobre una base vacía y comprobar que levantan limpias de punta a punta. Es la primera vez que se van a correr sin el historial incremental con el que nacieron.
- [ ] Las 22 son: las 19 del módulo al escribir este plan, `20261223120000` (consolidación de facturas, posterior) y las 2 de gastos fijos (`20261229120000` y `20261229121000`). La importación de gastos fijos (`scripts/importar-gastos-fijos.mjs`) va después de aplicarlas.
- [ ] Verificar las políticas RLS contra el modelo real de claims: cada política cruza `request.claims -> 'finanza_oca'`, con `scope` (`admin` o `local`) y `branch`. Las pruebas de `database-policy.test.ts` y `facturas-database-policy.test.ts` corren sobre PGlite; hay que confirmar que el comportamiento es el mismo en Postgres de verdad.
- [ ] Sembrar el catálogo de proveedores. Staging tiene 83 aprobados y 52 descartados; producción arrancaría vacía, y sin eso los selectores de Facturas y Merma salen en blanco.

## 4. Reemplazar el relay por un camino de producción

Es el único cambio de código grande que queda, y hay que entender bien qué hace hoy el relay para no perder nada en el camino.

`scripts/run-gestion-locales-preview.mjs` **no es un túnel**: es un proxy con lista blanca. Traduce 22 rutas limpias (`/facturas`, `/facturas/accion`, `/traspasos/crear`…) a recursos concretos de PostgREST (`gestion_locales_facturas`, `rpc/gestion_locales_factura_accion`), limita los métodos permitidos por ruta, prohíbe el query string donde no corresponde y corta el cuerpo en 24 KB. Esa lista blanca es una capa de seguridad real: sin ella, un bug en la construcción de una URL expone toda la API de PostgREST.

En Netlify no hay dónde correr un proceso aparte, así que:

- [ ] Mover la tabla de rutas del relay adentro de `src/lib/gestion-locales/records-staging.ts`, que hoy arma `relay + resource + path`. Pasa a resolver el recurso de PostgREST con la misma lista blanca y a pegarle a `https://<ref>.supabase.co/rest/v1/...`. Los límites de método, query y tamaño se mantienen: son parte del contrato, no del transporte.
- [ ] Conservar la regla de que el propósito `gasto-fijo-lectura` solo llega a `/gastos-fijos` con GET `''` (sin subruta ni cuerpo). Hoy la imponen `openRecordsRelay` y la lista blanca del relay.
- [ ] Sacar las tres condiciones del guard de `openRecordsRelay` (`NODE_ENV === 'development'`, `GESTION_LOCALES_ENV === 'local-isolated'`, `GESTION_LOCALES_STAGING_RELAY === '1'`), que hoy hacen que cualquier llamada fuera del entorno aislado termine en `unavailable` → 503.
- [ ] Reemplazar `loadStagingAccess`, que lee `~/.supabase/finanzaoca-staging-<ref>.json` del disco con chequeo de permisos. En Netlify eso no existe: la clave publishable y la JWK de firma tienen que venir de variables de entorno. Mantener el chequeo de forma de la JWK (EC P-256, con `kid`, privada) que ya hace hoy.
- [ ] El nombre del archivo deja de describir lo que hace. Renombrarlo a `records-store.ts` o similar.

**Nada de esto toca `access-token.ts`**, que es la parte delicada y ya está bien: firma un JWT ES256 de 60 segundos por request, con los claims `finanza_oca` derivados de la sesión, y nunca firma para una sesión vencida. Lo único que cambia es de dónde sale la clave.

## 5. Claves y variables

- [ ] Generar en el proyecto destino una clave de firma ES256 (P-256) y publicar su JWK privada a la app como variable de entorno, junto con la publishable key.
- [ ] Confirmar que el `issuer` que arma `access-token.ts` (`https://<ref>.supabase.co/auth/v1`) coincide con el proyecto destino. Hoy el ref de staging está hardcodeado en `records-staging.ts`.
- [ ] Repasar que ninguna de las claves nuevas termine en un bundle del navegador. La única variable `NEXT_PUBLIC_` del módulo es el candado, y es un booleano.

## 6. Verificar con el candado puesto

El candado permite probar en producción sin exponer a las sucursales: admin entra, los locales no. Es la red de seguridad de todo este plan, y conviene usarla.

- [ ] Con un usuario admin, recorrer el ciclo completo en producción: cargar una factura, pedir una corrección, aprobarla, registrar un traspaso y aceptarlo del otro lado, cerrar una caja, cargar una merma y mirar el historial.
- [ ] Verificar que el alcance por sucursal funciona en Postgres real y no solo en PGlite: una sesión `local` no debe poder leer ni escribir fuera de su sucursal. Se prueba abriendo el candado para **una** sucursal piloto, no para las cuatro.
- [ ] Conciliar un corte contra la planilla antes de pedirle a nadie que cargue en serio.

## 7. Destrabar

- [ ] `NEXT_PUBLIC_GESTION_LOCALES_ABIERTO=1` y deploy. No hay código que tocar: de ahí cuelgan `canChooseArea` (navegación: middleware, layout, sidebar, redirect del login, guard de páginas) y `getRecordsAreaActor` (las seis rutas de `/api/gestion-locales`).
- [ ] Los 35 tests que hoy corren con el candado abierto desde `src/test/setup.ts` pasan a describir el estado real; los 8 de `area-navigation.test.ts` que describen el candado cerrado se borran junto con el candado.

## Lo que este plan no cubre

- El maestro de proveedores. Al 11 de diciembre quedaban **133 nombres por decidir, por 197.656.683 CLP**, con el catálogo cubriendo el 85,9 % de las filas y el 85,0 % del monto. Eso sigue en el plan de cierre del 29 de noviembre y es trabajo de Finanzas, no de infraestructura. Se puede avanzar en paralelo.
- El piloto por sucursal y la validación de informes programados, que también viven en aquel plan.
- Las 34 modificaciones sin commitear de `.worktrees/gestion-locales` más allá de las migraciones: hay un área `administracion` entera sin trackear que no entró en el merge y que nadie revisó todavía.
