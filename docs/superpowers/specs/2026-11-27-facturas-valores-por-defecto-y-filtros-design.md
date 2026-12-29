# Facturas: valores por defecto, aviso de mes y filtros del listado

**Fecha:** 27 de noviembre de 2026
**Rama:** `codex/gestion-locales`
**Alcance:** módulo Facturas de Gestión de Locales (`/registros/facturas`).

## Objetivo

Reducir el trabajo y los errores al cargar una factura, y permitir encontrar una factura concreta en el listado sin recorrer páginas.

Hoy quien carga una factura elige a mano el tipo y la fecha de ingreso en cada registro, aunque la respuesta sea siempre la misma. Y el listado solo se puede filtrar por sucursal, así que ubicar una factura por su número o su importe obliga a paginar.

## Contexto verificado

- La sucursal **ya** queda determinada por la sesión. Un perfil local no ve selector: el formulario muestra «Sucursal asignada · X» y el servidor deriva la sucursal con `resolveRecordsBranch`. Solo el administrador elige. **No se cambia nada de esto.**
- El campo `fecha_emision` contiene la **fecha de vencimiento** y determina el mes financiero. El campo `fecha` es la **fecha de ingreso**, cuándo llega el producto.
- El listado pagina contra el servidor, de a `INVOICE_PAGE_SIZE` (50), ordenado por `fecha_emision.desc,created_at.desc,id.desc`. Acepta `sucursal`, `pagina` y `pendientes`.
- El relay de staging permite consultas sobre `/facturas` (`allowQuery: true`), así que los filtros nuevos viajan por el camino que ya existe.
- El cierre de períodos **no se toca**. Los meses están abiertos salvo que un administrador cierre uno a mano; no hay cierre automático por el paso del tiempo.

## Decisiones

### 1. Valores por defecto del formulario

- **Fecha de ingreso**: se precarga con la fecha de hoy. Sigue siendo editable.
- **Tipo**: el campo desaparece del formulario. Toda factura se guarda como `GASTO`.
- **Sucursal**: sin cambios.

Toda factura es un gasto: el lado que se parecería a un ingreso se representa con un traspaso financiero. Un campo con una sola respuesta correcta solo agrega la oportunidad de equivocarse, y marcar `INGRESO` por error saca el importe del total de gastos sin ningún aviso.

El formulario de corrección también deja de mostrar Tipo. Una corrección sobre una factura existente **conserva el tipo que ya tenía**: no se reescriben las facturas `INGRESO` históricas, solo se deja de crear casos nuevos.

### 2. Aviso de fecha fuera del mes en curso

Al enviar, si la **fecha de vencimiento** no cae dentro del mes calendario actual, el formulario no envía todavía. Muestra un aviso junto al botón, con el mes detectado y el mes en curso, y el botón pasa a «Confirmar y guardar». El segundo envío guarda.

Se evalúa sobre el vencimiento porque es la fecha que define el mes financiero: equivocarse ahí manda el gasto a otro mes. La fecha de ingreso, al venir precargada con hoy, rara vez queda mal.

El aviso se resetea si se vuelve a cambiar cualquier campo del formulario, para que una confirmación no quede «pegada» de un intento anterior.

Esto es una ayuda contra el error de tipeo, no un control: cargar una factura de un mes anterior es una operación normal y legítima (por ejemplo, facturas que llegan el viernes 30 y se cargan el lunes siguiente).

### 3. Filtros del listado, resueltos en el servidor

Al panel actual se le agregan tres filtros, que se combinan entre sí y con el de sucursal existente.

| Filtro | Entrada | Comportamiento |
|---|---|---|
| Fecha | Selector vencimiento/ingreso + «desde» y «hasta» | Rango inclusivo; cualquiera de los dos extremos puede ir vacío |
| N.º de factura | Texto | Coincidencia parcial, sin distinguir mayúsculas |
| Monto | Número | Coincidencia exacta |

Se resuelven en el servidor y no en el navegador. Filtrar en el cliente solo alcanzaría a las 50 filas de la página visible, así que una factura en la página 3 no aparecería: un filtro que omite resultados es peor que no tenerlo.

Cambiar cualquier filtro vuelve el listado a la página 1. Los filtros vacíos no se envían.

Los filtros se combinan con `pendientes=1`: buscar por número o por monto dentro de las solicitudes pendientes es una necesidad igual de válida que sobre el listado completo. La ruta mantiene el rechazo actual de `pendientes` junto con la consulta de una factura puntual o del listado de períodos.

#### Parámetros y validación

La ruta valida cada parámetro con formato estricto **antes** de construir la consulta y responde `400` ante cualquier valor que no encaje. Nada llega crudo a PostgREST.

| Parámetro | Validación | Consulta resultante |
|---|---|---|
| `campoFecha` | `vencimiento` o `ingreso`; por defecto `vencimiento` | elige la columna `fecha_emision` o `fecha` |
| `desde` | fecha de calendario válida (`isCalendarDate`) | `<columna>=gte.<valor>` |
| `hasta` | fecha de calendario válida; si hay ambas, `desde <= hasta` | `<columna>=lte.<valor>` |
| `numero` | 1 a 100 caracteres de `A-Z a-z 0-9 . - /` | `numero_factura=ilike.*<valor>*` |
| `monto` | entero de 1 a 9007199254740991 | `total_factura=eq.<valor>` |

El juego de caracteres del número es deliberadamente conservador: deja pasar los folios reales y descarta de entrada los comodines (`%`, `_`, `*`) y las comas, que PostgREST interpreta como sintaxis de consulta. El límite de 100 y el rango del monto replican las restricciones de las columnas.

Las políticas RLS siguen operando como segunda barrera: aunque un filtro malformado llegara a la base, no puede devolver facturas de otra sucursal.

## Archivos afectados

- `src/app/registros/facturas/InvoiceFields.tsx` — sacar el campo Tipo; precargar la fecha de ingreso.
- `src/app/registros/facturas/InvoiceForm.tsx` — confirmación de mes fuera de rango.
- `src/app/registros/facturas/InvoiceHistory.tsx` — panel de filtros y reseteo de página.
- `src/app/api/gestion-locales/facturas/route.ts` — validación de los parámetros nuevos.
- `src/lib/gestion-locales/invoice-store.ts` — `list()` recibe los filtros y arma la consulta.
- `src/lib/gestion-locales/invoice-input.ts` — `tipo` pasa a `GASTO` cuando no viene en la creación.
- `src/lib/gestion-locales/invoice-contract.ts` — tipo de los filtros.

## Pruebas

- Validación de cada parámetro: valores correctos, límites y rechazos (comodines en el número, monto fuera de rango, fecha inválida, `desde` posterior a `hasta`).
- Armado de la consulta: que cada filtro produzca el operador y la columna esperados, y que el selector de fecha cambie de columna.
- Alcance: que un perfil local con filtros no pueda leer otra sucursal.
- Formulario: la fecha de ingreso arranca en hoy; no existe el campo Tipo; la factura se guarda como `GASTO`.
- Aviso de mes: con vencimiento fuera del mes en curso el primer envío no guarda y el segundo sí; con vencimiento del mes en curso guarda al primero.
- Corrección: una factura `INGRESO` existente conserva su tipo después de una corrección.

## Fuera de alcance

- El cierre de períodos, su interfaz y sus validaciones.
- El filtro por sucursal, que ya existe.
- Las facturas `INGRESO` ya registradas, que se siguen leyendo y sumando igual.
- Los otros módulos (Traspasos, Cierre de Caja, Merma, Historial).
