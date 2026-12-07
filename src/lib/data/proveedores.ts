/**
 * proveedores.ts
 *
 * A qué proveedores se le puede comprar cada producto de Distribuidora, y a
 * qué precio.
 *
 * El dato se carga A MANO en la pestaña `Proveedores` de la planilla de
 * Distribuidora, con una fila por combinación producto + proveedor. No sale de
 * ConectOca: la tabla `precios_compra` que existe allá la llena un scraper de
 * precios online y la pisa en cada corrida, así que cualquier cosa cargada a
 * mano ahí se perdería.
 *
 * El cruce es por el IDENTIFICADOR INTERNO del producto (`products.id`), nunca
 * por nombre ni por SKU. Los tres motivos, medidos contra la base:
 *
 *   - Por nombre rompería en silencio: "Coca Cola Zero 1.5" y "Coca cola Zero
 *     1.5lt desechable" son dos cosas distintas y el producto no aparecería
 *     bajo su proveedor sin que nadie se entere.
 *   - Por SKU dejaría afuera al 23% del catálogo: 88 de los 379 productos
 *     elegibles no tienen SKU cargado (291 sí, sin duplicados), y cada producto
 *     nuevo que entre sin SKU volvería a quedar afuera, también en silencio.
 *   - Google Sheets devuelve los valores FORMATEADOS (`readSheet` llama a
 *     `values.get` sin `valueRenderOption`). Un SKU numérico como
 *     7801610305560 llega como "7.801.610.305.560", y uno con cero a la
 *     izquierda lo pierde. `products.id` existe para todos los productos por
 *     definición, es único, y al no ser numérico no sufre ese formateo.
 *
 * La columna de la planilla se sigue llamando `Código`; lo que cambió es qué
 * contiene. El `sku` no se elimina del catálogo: la solapa Productos lo sigue
 * mostrando al lado del nombre.
 *
 * Funciones puras, sin I/O: la lectura de la planilla la hace quien llama.
 */

import { findHeader, parseMonto } from '@/lib/data/parsers';

export interface ProveedorPrecio {
  proveedor: string;
  /** null = el proveedor lo tiene pero no se cargó el precio. Nunca 0. */
  precio: number | null;
}

export interface ParProveedor {
  /** `products.id` de ConectOca, ya normalizado con `normalizarCodigo`. */
  productoId: string;
  /** Nombre del proveedor en su forma canónica para mostrar. */
  proveedor: string;
  precio: number | null;
}

/**
 * Forma en la que se comparan los identificadores de producto de las DOS
 * puntas: la planilla y ConectOca.
 *
 * Tiene que aplicarse a los dos lados con el mismo criterio. Si solo se
 * normalizara el de la planilla, un id con un espacio al borde del lado de
 * ConectOca no cruzaría nunca Y ADEMÁS se contaría como "fila que no
 * coincide", culpando a la planilla de un dato sucio del otro lado.
 *
 * Minúsculas porque `products.id` es un UUID y su parte hexadecimal es
 * indiferente a la caja: `3F2A` y `3f2a` son el mismo identificador.
 */
export function normalizarCodigo(valor: unknown): string {
  return String(valor ?? '').trim().toLowerCase();
}

/**
 * Clave con la que dos nombres de proveedor se consideran EL MISMO proveedor.
 *
 * Es tipeo humano en una planilla: "Alvi", "ALVI" y "Alvi  " van a convivir. Si
 * no se unificaran, el combo mostraría dos opciones y el filtro —que compara
 * por igualdad— dejaría la mitad de los productos afuera del pedido, en
 * silencio y con el combo viéndose prolijo.
 *
 * Se usa tanto para deduplicar al parsear como para comparar al filtrar, así
 * que el combo y el filtro no pueden desincronizarse.
 */
export function claveProveedor(valor: unknown): string {
  return String(valor ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

/** Encabezados por los que se reconoce la fila de títulos. */
const HEADERS_CONOCIDOS = ['producto', 'código', 'codigo', 'sku', 'proveedor', 'precio'];

export interface ProveedoresParseados {
  pares: ParProveedor[];
  /**
   * Filas con proveedor pero SIN código: dato roto, hay que avisarlo. Un
   * proveedor cargado contra ningún producto no se puede usar para nada.
   */
  filasSinCodigo: number;
  /**
   * Filas con código pero SIN proveedor todavía: NO es un error. La planilla se
   * entrega pre-cargada con los 379 productos para que el usuario solo complete
   * Proveedor y Precio, así que el primer día estas son las 379 y van bajando
   * de a una. Contarlas como "fila inválida" mostraba "379 filas sin código o
   * sin proveedor" el día 1 — el estado normal de la transición presentado como
   * error de datos, que es justo el cartel que entrena a la gente a ignorar los
   * carteles.
   */
  filasSinProveedor: number;
}

/**
 * Convierte las filas crudas de la pestaña en pares producto+proveedor.
 *
 * Las filas en blanco no se cuentan en ninguno de los dos conteos: toda
 * planilla real las tiene al final y avisarlas sería ruido.
 */
export function parsearProveedoresSheet(filas: string[][]): ProveedoresParseados {
  const vacio: ProveedoresParseados = { pares: [], filasSinCodigo: 0, filasSinProveedor: 0 };
  if (filas.length < 2) return vacio;

  const headerIdx = filas.findIndex(r =>
    r.some(c => HEADERS_CONOCIDOS.includes((c ?? '').toLowerCase().trim())),
  );
  if (headerIdx === -1 || headerIdx >= filas.length - 1) return vacio;

  // `findHeader` ya normaliza (trim + minúsculas) cada candidato antes de
  // comparar, así que no hace falta pasarle variantes de mayúsculas.
  const headers = filas[headerIdx];
  const idx = {
    codigo:    findHeader(headers, 'Código', 'Codigo', 'ID', 'SKU'),
    proveedor: findHeader(headers, 'Proveedor'),
    precio:    findHeader(headers, 'Precio', 'Precio compra', 'Precio de compra'),
  };
  if (idx.codigo === -1 || idx.proveedor === -1) return vacio;

  // Clave proveedor canónico → cómo se muestra. Gana la primera forma que
  // aparece en la planilla; las siguientes se escriben igual que ella, así el
  // combo tiene una sola entrada por proveedor.
  const comoSeMuestra = new Map<string, string>();

  // Clave codigo|proveedorCanónico → par. Un Map conserva el orden de inserción
  // y deja que la última fila repetida pise a la anterior, que es lo que pasa
  // cuando alguien corrige un precio sin borrar la fila vieja.
  const porClave = new Map<string, ParProveedor>();
  let filasSinCodigo = 0;
  let filasSinProveedor = 0;

  for (const fila of filas.slice(headerIdx + 1)) {
    const codigo       = normalizarCodigo(fila[idx.codigo]);
    const proveedorRaw = String(fila[idx.proveedor] ?? '').trim().replace(/\s+/g, ' ');
    const precioRaw    = idx.precio === -1 ? '' : String(fila[idx.precio] ?? '').trim();

    const filaVacia = fila.every(c => !String(c ?? '').trim());
    if (filaVacia) continue;

    // Los dos casos son distintos y se informan distinto. Ver ProveedoresParseados.
    if (!codigo) {
      filasSinCodigo++;
      continue;
    }
    if (!proveedorRaw) {
      filasSinProveedor++;
      continue;
    }

    const clave = claveProveedor(proveedorRaw);
    if (!comoSeMuestra.has(clave)) comoSeMuestra.set(clave, proveedorRaw);
    const proveedor = comoSeMuestra.get(clave)!;

    // parseMonto devuelve 0 tanto para "0" como para lo que no sabe parsear.
    // Acá 0 no es un precio válido — nadie compra gratis —, así que se guarda
    // como null y la columna de costo lo muestra como desconocido.
    const parseado = parseMonto(precioRaw);
    const precio = precioRaw && parseado > 0 ? parseado : null;

    porClave.set(`${codigo}|${clave}`, { productoId: codigo, proveedor, precio });
  }

  // Las filas que se insertaron antes de que apareciera la forma canónica
  // quedaron con ella igual (gana la primera), así que no hace falta un
  // segundo pase.
  return { pares: [...porClave.values()], filasSinCodigo, filasSinProveedor };
}

/**
 * Le cuelga a cada producto del catálogo la lista de proveedores que lo tienen.
 *
 * El identificador del catálogo se normaliza con la MISMA función que el de la
 * planilla: un id con espacios del lado de ConectOca no puede hacer que la fila
 * de la planilla se reporte como "no coincide".
 *
 * `sinMatch` cuenta los pares de la planilla cuyo código no corresponde a
 * ningún producto — un código mal pegado, o un producto archivado. Se informa
 * en pantalla en vez de descartarse en silencio.
 */
export function cruzarProveedores<T extends { id: string }>(
  catalogo: T[],
  pares: ParProveedor[],
): { catalogo: (T & { proveedores: ProveedorPrecio[] })[]; sinMatch: number } {
  const porProducto = new Map<string, ProveedorPrecio[]>();
  for (const p of pares) {
    if (!p.productoId) continue;
    const lista = porProducto.get(p.productoId);
    if (lista) lista.push({ proveedor: p.proveedor, precio: p.precio });
    else porProducto.set(p.productoId, [{ proveedor: p.proveedor, precio: p.precio }]);
  }

  // Del más barato al más caro. Los que no tienen precio van al final: tratar
  // null como 0 los pondría primeros y parecerían la opción más conveniente.
  for (const lista of porProducto.values()) {
    lista.sort((a, b) => {
      if (a.precio === null && b.precio === null) return 0;
      if (a.precio === null) return 1;
      if (b.precio === null) return -1;
      return a.precio - b.precio;
    });
  }

  const idsDelCatalogo = new Set(catalogo.map(p => normalizarCodigo(p.id)).filter(Boolean));
  const sinMatch = pares.filter(p => p.productoId && !idsDelCatalogo.has(p.productoId)).length;

  return {
    catalogo: catalogo.map(p => ({
      ...p,
      proveedores: porProducto.get(normalizarCodigo(p.id)) ?? [],
    })),
    sinMatch,
  };
}
