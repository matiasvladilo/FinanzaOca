# Gastos Fijos en Ingreso de registros

**Fecha:** 29 de diciembre de 2026
**Rama:** `merge/gestion-locales-master`
**Alcance:** un módulo nuevo de Gestión de Locales para ingresar los gastos fijos que hoy se cargan en la planilla «Gastos.Fijos». También cubre la importación de su histórico y el cambio de fuente de lectura de Informes y del asistente.

## Objetivo

Ingresar los gastos fijos desde FinanzaOca, igual que las facturas, en lugar de escribirlos en la planilla. Lo que ya existe en la planilla pasa al módulo, y todos los que hoy leen gastos fijos siguen viendo las mismas cifras.

## Punto de partida

**La planilla.** `SHEET_GASTO_FIJO_ID` («Gastos.Fijos») tiene una pestaña por destino: `LAREINA`, `PT`, `PV`, `PRODUCCION`, `BILBAO` y `GASTOINDIRECTO`. Todas usan las columnas `LOCAL | CATEGORIA | MONTO | MES | AÑO`. El monto se escribe con formato (`$1.208.100`). La pestaña `CONFG` lista unas 50 categorías: algunas recurrentes (ARRIENDO, SUELDOS, ENEL, LEYES SOCIALES…) y otras de una sola vez (PC MATI, POZO PARCELA…). La misma categoría puede repetirse dentro de un mes (GASTOINDIRECTO tiene tres líneas ELECTRICO en abril).

**Los lectores.** `src/lib/gasto-fijo.ts` expone `fetchGastoFijoForReport` y `fetchGastoIndirectoForReport`. Los usan `/api/informes/generate` (detrás de `canAccessGastoFijo`), el envío de correo, el cron (que quita `gastoFijoData` a los destinatarios no admin) y el asistente (`src/lib/asistente/handlers.ts`). Los dos devuelven totales por categoría y por local para un rango de meses.

**El patrón a seguir.** Facturas en Gestión de Locales: una tabla en Supabase con RLS por claims `finanza_oca`, una tabla de eventos que se llena con un trigger, cambios a través de un RPC, la API en `/api/gestion-locales/facturas` y la página en `/registros/facturas`.

## Decisiones

### 1. Solo el administrador

Los gastos fijos incluyen sueldos, retiros y créditos, e Informes ya se los esconde a quien no es admin. El módulo mantiene esa regla en las tres capas:

- **Página.** `/registros/gastos-fijos` aparece en el índice de registros solo para `admin`, igual que Administración y Catálogos. Un perfil local que entra a la URL recibe la misma respuesta que en Catálogos.
- **API.** `getRecordsAreaActor(user)?.role !== 'admin'` → 403 en todos los métodos.
- **Base de datos.** Las políticas RLS solo aceptan `scope = 'admin'`. Si mañana se abre el área a los locales (`NEXT_PUBLIC_GESTION_LOCALES_ABIERTO=1`), esta tabla sigue cerrada para ellos.

### 2. Un destino por gasto, con Gasto Indirecto como destino propio

`destino` admite `pv`, `pt`, `la-reina`, `bilbao`, `produccion` e `indirecto`. Gasto Indirecto no es una sucursal, así que no se agrega a `RECORDS_BRANCHES`. El contrato del módulo define su propia lista: las cinco sucursales más `indirecto`.

### 3. Tabla

`public.gestion_locales_gastos_fijos`:

| Columna | Tipo | Regla |
| --- | --- | --- |
| `id` | uuid | PK |
| `destino` | text | `CHECK` contra los seis valores |
| `categoria` | text | sin espacios a los extremos, 1–120 caracteres |
| `monto` | bigint | 1 … 9007199254740991 (CLP, sin decimales) |
| `anio` | integer | 2020 … 2100 |
| `mes` | integer | 1 … 12 |
| `nota` | text | opcional, ≤ 500 |
| `estado` | text | `registrado` \| `anulado` |
| `revision` | integer | empieza en 1, sube con cada cambio |
| `origen` | text | `modulo` \| `importacion` |
| `created_by`, `created_at`, `updated_at` | | igual que Facturas |
| `request_id` | uuid | `UNIQUE (destino, request_id)` para que un reintento no duplique |

No hay unicidad por (destino, categoría, mes), porque la planilla tiene categorías repetidas dentro de un mes, y eso es correcto. La duplicación se previene desde la interfaz (decisión 6).

`public.gestion_locales_gasto_fijo_events` registra `created`, `corregir`, `anular` y `restaurar`, con la foto anterior y la actual, el actor y el motivo, igual que `gestion_locales_factura_events`. Las altas se registran con un trigger. Las correcciones, anulaciones y restauraciones pasan por un RPC `gestion_locales_gasto_fijo_accion`, que valida la `revision` esperada (control optimista) y escribe el evento en la misma transacción.

### 4. Guardar un mes completo es una sola operación

RPC `gestion_locales_gastos_fijos_guardar_mes(destino, anio, mes, lineas jsonb, request_id)`. Inserta todas las líneas o ninguna. Si falla una validación, no queda una carga a medias. El límite es de 60 líneas por llamada, que alcanza con holgura: el mes más largo de la planilla tiene unas 40. El cuerpo sigue sujeto al tope de 24 KB de `readRecordsFields`.

El gasto suelto usa el mismo RPC con una sola línea. Hay un solo camino de escritura.

### 5. Categorías: un catálogo nuevo, creado sobre la marcha

Se agrega `categoria_gasto_fijo` al `CHECK` de `gestion_locales_catalogos` y a `CATALOGOS`, con el rótulo «Categorías de gasto fijo» y un límite de 120 caracteres. Admite desactivación, como `proveedor`.

- La migración siembra el catálogo con las categorías de `CONFG`, todas como `aprobado`. Las que solo difieren en mayúsculas o espacios se unifican con `catalogo-equivalencia.ts`.
- En el formulario se usa el `CatalogoSelect` existente. Como el único usuario es admin, una categoría nueva queda `aprobado` al guardarse. Es el mismo camino que ya sigue un admin en Catálogos.
- Igual que los demás catálogos, este es **consultivo**: `gastos_fijos.categoria` guarda el texto, sin llave foránea.

### 6. La pantalla

`/registros/gastos-fijos`, con el estilo La Oca (header navy, contenido claro). Tiene tres partes:

1. **Cargar mes.** Elegir el destino y el mes (`MesPicker`).
   - **«Traer mes anterior»** copia las líneas *registradas* del mes previo de ese destino como borrador: categoría y monto, sin nota. Si el mes previo está vacío, avisa y no hace nada.
   - En el borrador se edita el monto, se cambia la categoría, se quita una línea o se agrega otra. Se muestra el total en vivo.
   - **«Guardar mes»** llama al RPC de la decisión 4.
   - **Aviso de duplicado.** Si el destino y mes elegidos ya tienen líneas registradas, se muestra un aviso arriba del borrador («Este mes ya tiene N gastos por $X») y cada categoría que ya existe se marca. No se bloquea, porque una segunda línea de la misma categoría puede ser legítima, pero hay que confirmar antes de guardar.
2. **Agregar un gasto suelto.** Destino, mes, categoría, monto y nota opcional.
3. **Historial del módulo.** Tabla filtrable por destino, rango de meses y categoría, con el total del filtro y paginación de 50. Cada fila permite **corregir** (monto, categoría, mes, nota), **anular** y **restaurar**, y las tres exigen un motivo (≤ 500 caracteres). No hay flujo de «solicitar y aprobar», porque solicitante y aprobador serían la misma persona.

Los eventos también aparecen en el **Historial** general, con el módulo `gastos-fijos` agregado a `historyModules`. La RLS de la tabla de eventos ya los limita a admin.

### 7. Importar el histórico una vez

`scripts/importar-gastos-fijos.mjs`:

1. Lee las seis pestañas con la service account (solo lectura).
2. Normaliza: el monto `$1.208.100` pasa a `1208100`; el destino sale de la pestaña y no de la columna LOCAL, que trae «GASTO INDIRECTO» con espacios; la categoría se recorta y pasa por la equivalencia del catálogo. Una fila sin mes, año o monto válido se reporta y se excluye.
3. Calcula el total por (destino, año, mes) en la planilla y en lo que va a insertar. **Si algún total no cuadra, o si hay filas excluidas sin confirmar, no inserta nada.**
4. Inserta en una sola transacción con `origen = 'importacion'` y un `request_id` determinista por fila, así que correrlo dos veces no duplica.
5. Imprime la tabla de cuadre.

Recordar el aprendizaje de las planillas: si la planilla suma menos que FinanzaOca, casi siempre son filas ocultas por el filtro de una columna. El script lee los valores directamente con la API, así que el filtro no lo afecta. Aun así, el cuadre se revisa con el responsable antes de dar la planilla por retirada.

Después de importar, la planilla queda como respaldo y nadie vuelve a escribir en ella.

### 8. Lectura: misma forma, otra fuente

`fetchGastoFijoForReport` y `fetchGastoIndirectoForReport` mantienen su firma y su tipo de respuesta (`GastoFijoData`, `GastoIndirectoData`). Por dentro eligen la fuente con `GASTO_FIJO_FUENTE`:

- `sheets` (por defecto mientras el módulo no esté en producción): el código actual, sin cambios.
- `supabase`: consulta las filas `registrado` del rango con un token de alcance admin, que se emite en el servidor. Las agrupa por categoría y destino con la misma lógica que hoy. `indirecto` alimenta `fetchGastoIndirectoForReport` y el resto, `porLocal`, con los mismos nombres de local (`La Reina`, `PV`, `PT`, `Bilbao`, `Producción`).

Informes, el correo, el cron y el asistente no cambian. El interruptor permite volver a la planilla con una variable de entorno si algo falla en producción.

El token de lectura se emite aunque quien pida el informe sea el cron. Hoy el cron ya genera el reporte con rol admin y después filtra, así que se conserva ese comportamiento.

### 9. Fuera de alcance

- La columna «fijo/variable» de `CONFG`: hoy nada la usa.
- Presupuestos o metas de gasto fijo por local.
- Gastos recurrentes automáticos, que se generan solos cada mes. «Traer mes anterior» cubre la necesidad sin crear registros que nadie revisó.
- Abrir el módulo a los locales.

## Dependencia de producción

Gestión de Locales **todavía no está conectado a producción**. Según `docs/superpowers/plans/2026-12-22-gestion-locales-conexion-a-produccion.md`, falta decidir el proyecto de Supabase y reemplazar el relay local por un transporte de producción. Este módulo:

- se construye y se prueba completo en el entorno aislado contra staging;
- suma su ruta a la lista blanca del relay (`/gastos-fijos`, `/gastos-fijos/guardar-mes`, `/gastos-fijos/accion`), para que pase a producción con el mismo mecanismo que el resto del módulo;
- deja `GASTO_FIJO_FUENTE=sheets` en producción hasta que esa conexión exista, la importación esté hecha y el cuadre esté aprobado.

## Pruebas

Siguen el patrón de Facturas:

- **Entrada** (`gasto-fijo-input.test.ts`): monto, mes, año, destino, categoría, nota, líneas vacías o repetidas en el borrador, y el límite de 60 líneas.
- **API** (`/api/gestion-locales/gastos-fijos/route.test.ts`): un perfil local recibe 403 en GET, POST y acción; un admin crea, corrige, anula y restaura; una `revision` desactualizada devuelve 409; un reintento con el mismo `request_id` no duplica.
- **RLS sobre PGlite** (`gastos-fijos-database-policy.test.ts`): `scope = 'local'` no lee ni escribe ninguna fila, incluso con un `branch` igual al destino; los eventos tampoco son visibles para local; guardar el mes es todo o nada.
- **Pantalla** (`GastosFijosWorkspace.test.tsx`): traer el mes anterior, editar el borrador, el aviso de duplicado y el guardado.
- **Lectura** (`gasto-fijo.test.ts`): con la misma muestra de filas, la fuente `sheets` y la fuente `supabase` devuelven el mismo `GastoFijoData` y el mismo `GastoIndirectoData`.
- **Importador** (`importar-gastos-fijos.test.mjs`): parseo de montos, mapeo de pestañas, que no inserte nada si falta cuadre, e idempotencia.

## Terminado cuando

- El admin carga un mes completo trayendo el mes anterior, corrige y anula líneas, y ve todo en el Historial. Un perfil local no puede ver ni tocar nada del módulo en ninguna capa.
- La importación cuadra al peso contra la planilla en cada destino y mes.
- Con `GASTO_FIJO_FUENTE=supabase`, el informe de marzo y abril de 2026 muestra las mismas cifras de gasto fijo e indirecto que con `sheets`.
