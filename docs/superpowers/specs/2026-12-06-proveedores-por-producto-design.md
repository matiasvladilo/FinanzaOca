# Proveedores por producto y filtros en Reposición

**Fecha:** 2026-12-06
**Estado:** diseño aprobado, pendiente de plan de implementación

## Problema

La solapa Reposición del panel de Distribuidora dice qué productos hay que
pedir y cuánto, pero no a quién. Falta lo que hace que la lista sea accionable:
poder decir "hoy le pido a Alvi" y quedarse solo con lo que Alvi vende.

Un mismo producto se consigue en varios proveedores a precios distintos, así que
el dato no es "el proveedor de este producto" sino una lista de opciones con su
precio. Hoy no existe en ninguna parte: hay que crearlo y mantenerlo a mano,
porque los precios cambian y aparecen proveedores nuevos.

El filtro por categoría, en cambio, solo necesita que un dato que ya existe
llegue hasta la pantalla.

### Por qué no sirve lo que ya hay en ConectOca

La tabla `precios_compra` parece el lugar natural y no lo es:

- La llena un **scraper de precios online**. Cada fila trae `url`, el proveedor
  viene como slug (`alvi`, `jumbo`, `santa-isabel`) y las fuentes son
  supermercados con web, no necesariamente a quién se le compra.
- **Cada corrida pisa lo anterior**: hay una fila por producto (145 filas, 145
  `product_id` distintos) y el 4 de diciembre reescribió 123 de las 145. Un dato
  cargado a mano ahí se pierde en la próxima corrida.
- Cubre 145 de 387 productos.

Por eso el panel dejó de leerla (commit `74a87fa`) y por eso el dato manual tiene
que vivir en otro lado.

## Decisiones tomadas

1. **La fuente de verdad es una pestaña nueva en la planilla de Distribuidora**,
   la misma de donde ya salen sus Facturas. Sin planilla nueva ni variable de
   entorno nueva: `getDistribuidoraConfig()` ya devuelve ese `id`.
2. **Un producto puede tener varios proveedores.** Una fila por combinación
   producto + proveedor.
3. **Cada fila lleva precio**, cargado a mano. Habilita que el panel diga dónde
   conviene comprar, y el usuario quiere controlarlo porque los precios cambian.
4. **Los proveedores no son una lista fija.** Lo que se escriba en la columna es
   un proveedor; uno nuevo aparece solo en el filtro.
5. **La unión con ConectOca es por el identificador interno del producto, no por
   nombre ni por SKU.** Ver abajo.
6. **La app sigue siendo de solo lectura.** No escribe en la planilla ni en
   ConectOca. Editar desde la pantalla queda como paso siguiente, con su propio
   spec; cuando llegue, escribirá en esta misma planilla —no en ConectOca—, así
   que no hay dos almacenes que puedan contradecirse y el "deshacer" ya viene
   dado por el historial de versiones de Google Sheets.

## La planilla

Pestaña **`Proveedores`** en la planilla de Distribuidora, con estas columnas:

| Producto | Código | Proveedor | Precio |
|---|---|---|---|
| Coca cola Zero 1.5lt desechable | 3f2a9c10-… | Alvi | 9000 |
| Coca cola Zero 1.5lt desechable | 3f2a9c10-… | Don Joaquín | 8700 |
| GALLETA VINO MCKAY 155G | 8b41d7e2-… | Alvi | 650 |

- **Producto** es solo para que el humano sepa qué está mirando. **El sistema lo
  ignora.**
- **Código** es `products.id` de ConectOca — el identificador interno — y es lo
  único que une las dos puntas.
- **Proveedor** es texto libre.
- **Precio** es el precio unitario de compra a ese proveedor.

Los encabezados se resuelven con `findHeader` (igual que las otras hojas), así
que no importa el orden de las columnas ni las mayúsculas.

### Por qué la unión va por el identificador interno

**Por nombre, no**: cualquier diferencia de tipeo rompería la unión **en
silencio**. "Coca Cola Zero 1.5" y "Coca cola Zero 1.5lt desechable" son dos
cosas distintas, y el producto no aparecería bajo su proveedor sin que nadie se
entere. Con 379 productos eso pasa seguro.

**Por SKU, tampoco**, aunque fue la primera elección. Dos motivos, los dos
medidos contra la base:

- **88 de los 379 productos elegibles no tienen SKU cargado** (291 sí, sin
  duplicados). El 23% del catálogo nunca habría podido tener proveedor, y cada
  producto nuevo que entre sin SKU volvería a quedar afuera en silencio.
- **Google Sheets devuelve los valores formateados.** `readSheet` llama a
  `values.get` sin `valueRenderOption`, así que si la columna del código queda
  como número, `7801610305560` llega como `"7.801.610.305.560"` y un código con
  cero a la izquierda lo pierde. Resultado: cero cruces, y el panel diciendo que
  ninguna fila coincide.

El identificador interno resuelve las dos cosas: existe para todos los productos
por definición, es único, y al no ser numérico no sufre el formateo de Sheets.
Lo que se pierde es legibilidad de esa columna, y como viene pre-cargada y nadie
la tipea ni la lee —al lado está el nombre— el costo es casi nulo.

**La planilla se entrega pre-cargada** con los 379 productos elegibles — nombre e
identificador exactos, tal como están en ConectOca — para que el usuario nunca tenga que
tipear ni un nombre ni un código: solo completa Proveedor y Precio, y duplica la
fila cuando un producto se consigue en dos lados.

Generar ese contenido inicial es una tarea de una sola vez y no es código de la
app: sale de una consulta a ConectOca y se entrega listo para pegar.

### Qué pasa con los datos que no calzan

Dos casos, los dos visibles en pantalla en vez de silenciosos:

- **Fila de la planilla cuyo código no existe en ConectOca** (un código borrado
  sin querer, un producto archivado): la solapa Reposición muestra el conteo
  junto a los filtros — "3 filas de la planilla no coinciden con ningún
  producto" —, para que se note al toque en vez de perderse.
- **Producto de ConectOca sin ninguna fila en la planilla**: aparece en la tabla
  como "sin proveedor asignado". No se esconde — es justamente la lista de lo que
  falta cargar.

## Qué cambia en la solapa Reposición

Dos controles nuevos junto a "Días de cobertura":

- **Categoría** — Abarrotes (101), Bebidas y Aguas (83), Galletas y cereales
  (73), Dulces y Chocolates (40), Limpieza (26), Hogar (23), Lácteos (18),
  Snacks (13), Congelados (2). Sale de `products.category_id`, que ya está en
  ConectOca: solo hay que llevar el nombre de la categoría hasta la pantalla.
- **Proveedor** — armado con los proveedores que aparezcan en la planilla, más
  una opción "sin proveedor asignado".

Se combinan: "Abarrotes de Alvi".

Los dos filtros aplican a las **dos** secciones de la solapa, "Qué pedir" y "Sin
movimiento" — mismo criterio que ya se corrigió una vez para el filtro anterior.

### El costo del pedido con el filtro de proveedor puesto

Hoy el costo se estima con `ultimoCosto` (lo que se pagó la última vez, de
`product_lots`). Con un proveedor seleccionado, **se usa el precio de ese
proveedor** en la planilla: si vas a pedirle a Alvi, el pedido tiene que costar
lo que cuesta en Alvi.

Sin filtro de proveedor se sigue usando `ultimoCosto`, porque no hay un precio
único que corresponda.

Un producto sin precio para el proveedor elegido queda fuera del costo estimado y
se cuenta aparte, igual que hoy con los que no tienen lote.

### Dónde conviene comprar

Con varios precios por producto, la tabla marca cuál es el más barato cuando el
producto tiene más de un proveedor cargado. Es información, no una acción: no
cambia el filtro ni arma el pedido solo.

**Qué muestra la columna "Costo unit." según el filtro**, para que no quede
ambiguo:

| Filtro de proveedor | Costo unitario que se muestra |
|---|---|
| Un proveedor elegido | El precio de ESE proveedor en la planilla |
| Sin filtro, producto con proveedores cargados | El precio más barato, marcado con el nombre de quién lo da |
| Sin filtro, producto sin proveedores | `ultimoCosto` — lo que se pagó la última vez |

El costo total del pedido suma esas mismas celdas, así que la cifra de arriba
siempre corresponde a lo que muestra la tabla.

## Arquitectura

Una función nueva que lee la pestaña y devuelve la lista de pares, siguiendo el
patrón de `fetchGastosFacturas`: `readSheet` + `findHeader` + parseo tolerante.

Se suma a lo que `/api/distribuidora-data` ya devuelve bajo `incluirConectOca=1`,
que es el parámetro que manda solo el panel. El dashboard no lo pide y por lo
tanto no paga esta lectura.

El catálogo gana dos campos: `categoria` (de ConectOca) y `proveedores`, la lista
de `{ proveedor, precio }` de ese producto.

**Si la pestaña no existe todavía**, la lectura devuelve vacío sin romper: el
panel funciona como hoy, con el filtro de proveedor mostrando solo "sin proveedor
asignado". Eso permite implementar y desplegar antes de que la planilla esté
cargada.

## Funciones puras y testing

El parseo y el cruce salen a funciones puras en `src/lib/data/`, testeadas con
Vitest sin mocks (mismo criterio que `src/lib/data/reposicion.ts`):

- `parsearProveedoresSheet(filas)` → `{ pares, filasInvalidas }`
- `cruzarProveedores(catalogo, pares)` → catálogo con `proveedores`, más el
  conteo de códigos de la planilla que no existen en el catálogo

Bordes a cubrir: pestaña vacía, encabezados en otro orden, código con espacios o
con el nombre en mayúsculas distintas, precio con separador de miles o vacío,
fila sin proveedor, código repetido con el mismo proveedor dos veces, y un código
que no existe en ConectOca.

El filtrado combinado de la solapa también sale a una función pura, para poder
testear que categoría y proveedor se componen y que aplican a las dos secciones.

## Lo que NO cambia

El dashboard, el resto del panel, y el criterio de que la venta y el gasto de
Distribuidora no suman a los totales del grupo. `precios_compra` sigue sin
leerse. La app sigue sin escribir en ninguna parte.
