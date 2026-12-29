# Catálogos de Gestión de Locales

**Fecha:** 28 de noviembre de 2026
**Rama:** `codex/gestion-locales`
**Alcance:** catálogos compartidos para Facturas y Merma.

## Objetivo

Que los campos que hoy se escriben a mano se elijan de una lista, para que el mismo proveedor, tipo, persona o producto sea una sola entrada en los informes.

## El problema, con evidencia

Hoy `facturas.proveedor` (240 caracteres), `mermas.tipo` (120) y `mermas.producto` (240) son texto libre, y no existe ninguna tabla de catálogo: las diez tablas del módulo son transaccionales.

La consecuencia ya está en el código, en forma de parches:

- `normalizeProveedorName` conoce dos alias y deja pasar crudo todo lo demás.
- `normalizeRetiroCorporativo` existe, según su propio comentario, porque *«cada local escribe a la misma persona distinto»*.
- `esRetiroCorporativoConocido` reclasifica filas enteras cuando un local tipeó mal el tipo.
- Un comentario en `merma-data/handler.ts` describe que cada local carga el TIPO a mano y escribe cosas distintas.

Cada parche corrige los casos ya conocidos y nada más. Un catálogo ataca la causa.

## Decisiones

### 1. Cuatro catálogos, una sola tabla

`proveedor`, `tipo_merma`, `persona_retiro` y `producto_merma`.

Tienen la misma forma y el mismo ciclo de vida, así que van en una tabla `gestion_locales_catalogos` con una columna `catalogo` que discrimina, restringida por `CHECK` a esos cuatro valores. Un solo juego de políticas RLS, una ruta y un panel; sumar un quinto catálogo es cambiar el `CHECK`.

### 2. El catálogo es consultivo

Las tablas de registros **no cambian**: `facturas.proveedor` y `mermas.tipo` / `mermas.producto` siguen guardando texto. El catálogo alimenta el selector y la revisión, nada más.

No se usan llaves foráneas. Apuntar los registros al catálogo por id obligaría a migrar columnas de dos tablas, rehacer los RPC y reaplicar las diez migraciones ya aplicadas en staging, a cambio de un beneficio práctico equivalente. Con el catálogo consultivo, si algo sale mal los registros se siguen guardando igual que hoy.

### 3. Compartidos entre todas las sucursales

Una sola lista para toda la empresa. Es la única forma de que un proveedor sea una entrada única en los informes consolidados.

Un perfil local ve los nombres del catálogo completo, incluidos proveedores con los que opera otra sucursal. No ve sus facturas, montos ni ningún registro: el alcance por sucursal de los datos transaccionales no se toca. Es una ampliación deliberada y acotada a nombres.

### 4. Un local puede crear, un administrador aprueba

Quien carga elige de la lista o escribe un valor nuevo y sigue trabajando. La entrada nueva nace en estado `pendiente` y queda visible para el administrador, que puede aprobarla o fusionarla con una existente.

Reusa el concepto de «solicitud pendiente» que el módulo ya aplica a correcciones y anulaciones, así que no introduce un modelo mental nuevo.

### 5. Fusionar no reescribe los registros

Al fusionar, la entrada descartada queda marcada y apunta a la que sobrevive. El selector deja de ofrecerla.

**Los registros ya guardados no se tocan.** Reescribir `proveedor` en facturas existentes saltearía el historial de auditoría del módulo, que registra cada corrección como un evento con su motivo y su actor. Una fusión no es una corrección aprobada de cada una de esas facturas.

La consecuencia hay que decirla con todas las letras: el beneficio es hacia adelante. Los registros cargados antes del catálogo conservan el texto con el que se guardaron, y los informes los siguen viendo como hoy. Resolver alias hacia atrás en los informes es un incremento aparte, y conviene decidirlo recién cuando se vea cuántos duplicados reales hay.

### 6. La siembra se revisa antes de cargarse

Un script lee las planillas, extrae los valores distintos de cada campo, los pasa por las normalizaciones existentes y escribe un archivo con el resultado y la cantidad de apariciones de cada uno.

Ese archivo **no se carga solo**. Es para leerlo: es la primera vez que se va a ver cuántas variantes del mismo nombre hay. Recién después se cargan las entradas elegidas, ya en estado `aprobado`.

**Restricción operativa:** la extracción necesita las credenciales de Google Sheets, que no existen en el worktree aislado y cuya red saliente está bloqueada. El script corre en el entorno que ya lee las planillas, no en la vista de staging.

## Estructura de datos

```sql
CREATE TABLE public.gestion_locales_catalogos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  catalogo text NOT NULL CHECK (catalogo IN
    ('proveedor', 'tipo_merma', 'persona_retiro', 'producto_merma')),
  valor text NOT NULL CHECK (
    valor ~ '[^[:space:]]'
    -- El valor tiene que caber en la columna de destino: mermas.tipo admite
    -- 120 caracteres y el resto 240. Si no, se podría crear una entrada que
    -- después no se puede guardar en ningún registro.
    AND char_length(valor) <= CASE WHEN catalogo = 'tipo_merma' THEN 120 ELSE 240 END
  ),
  estado text NOT NULL DEFAULT 'pendiente'
    CHECK (estado IN ('pendiente', 'aprobado', 'descartado')),
  fusionado_en uuid REFERENCES public.gestion_locales_catalogos (id),
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  -- Una fusión implica descarte, pero se puede descartar sin fusionar: una
  -- entrada mal escrita que no corresponde a ninguna existente.
  CONSTRAINT catalogos_fusion_coherente
    CHECK (fusionado_en IS NULL OR estado = 'descartado'),
  CONSTRAINT catalogos_sin_autofusion CHECK (fusionado_en IS DISTINCT FROM id)
);
```

Índice único sobre `(catalogo, lower(btrim(regexp_replace(valor, '[[:space:]]+', ' ', 'g'))))`, la misma normalización que ya usa el índice de folios de facturas: impide crear «Coca Cola» cuando ya existe «coca  cola».

Tabla de eventos `gestion_locales_catalogo_events` con el estado previo, el nuevo, el actor y el motivo, siguiendo el patrón de los otros módulos.

### Permisos

- Lectura: cualquier sesión con acceso al módulo, los cuatro catálogos completos.
- Alta en estado `pendiente`: cualquier sesión con acceso. `created_by` se toma del claim del token y la columna queda fuera del `GRANT INSERT`, igual que en facturas, para que no se pueda falsificar el autor.
- Aprobar, descartar y fusionar: solo `scope = 'admin'`, verificado dentro de la función como en `gestion_locales_periodo_cambiar`.
- `REVOKE` a `PUBLIC`, `anon` y `service_role`; `GRANT` por columna.

## Superficie de API

Una ruta `/api/gestion-locales/catalogos`:

- `GET` con `catalogo` obligatorio y `estado` opcional. Devuelve las entradas ordenadas por valor.
- `POST` crea una entrada `pendiente`.
- `PATCH` aprueba, descarta o fusiona. Exige rol admin y motivo.

Se agregan las rutas correspondientes a la tabla del relay de staging, con `allowQuery` solo en la lectura.

## Interfaz

- Facturas: el campo Proveedor pasa a selector con búsqueda, con la opción de agregar uno nuevo.
- Merma: Tipo, Producto y la persona de retiro corporativo, igual.
- Un panel de administración para revisar pendientes, aprobar, descartar y fusionar. Visible solo para administradores.

Los selectores permiten escribir para filtrar: un catálogo de proveedores de varios cientos de entradas no se navega con un desplegable común.

## Pruebas

- Validación del alta: valor vacío, solo espacios, más de 240 caracteres, catálogo desconocido.
- Unicidad insensible a mayúsculas y espacios repetidos.
- Permisos: un perfil local crea en `pendiente` pero no puede aprobar, descartar ni fusionar.
- `created_by` no se puede falsificar desde el cliente.
- Fusión: la entrada descartada apunta a la que sobrevive, deja de ofrecerse en el selector y **los registros existentes quedan intactos**.
- Coherencia: se puede descartar sin fusionar, pero no fusionar quedando aprobado ni fusionar una entrada consigo misma.
- Longitud: un valor de 200 caracteres se acepta como proveedor y se rechaza como tipo de merma, porque la columna de destino admite 120.
- El selector ofrece solo entradas aprobadas y pendientes, nunca descartadas.
- Extracción: el script agrupa variantes que difieren en mayúsculas o espacios y cuenta apariciones.

## Fuera de alcance

- Migrar los registros históricos de las planillas, que depende de las fechas de corte.
- Reescribir el texto de registros ya guardados al fusionar.
- Resolver alias hacia atrás en los informes.
- Llaves foráneas desde facturas o mermas al catálogo.
- Cualquier cambio al cierre de períodos.
