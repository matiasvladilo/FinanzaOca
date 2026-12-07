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
 * El cruce es por SKU y nunca por nombre: una diferencia de tipeo entre
 * "Coca Cola Zero 1.5" y "Coca cola Zero 1.5lt desechable" rompería la unión en
 * silencio y el producto no aparecería bajo su proveedor sin que nadie se
 * entere.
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
  sku: string;
  proveedor: string;
  precio: number | null;
}

/** Encabezados por los que se reconoce la fila de títulos. */
const HEADERS_CONOCIDOS = ['producto', 'código', 'codigo', 'sku', 'proveedor', 'precio'];

/**
 * Convierte las filas crudas de la pestaña en pares producto+proveedor.
 *
 * `filasInvalidas` cuenta las filas que tenían algo escrito pero no se pudieron
 * usar (sin código o sin proveedor), para poder avisarlo en pantalla. Las filas
 * en blanco no cuentan: toda planilla real las tiene al final y avisarlas sería
 * ruido.
 */
export function parsearProveedoresSheet(
  filas: string[][],
): { pares: ParProveedor[]; filasInvalidas: number } {
  const vacio = { pares: [] as ParProveedor[], filasInvalidas: 0 };
  if (filas.length < 2) return vacio;

  const headerIdx = filas.findIndex(r =>
    r.some(c => HEADERS_CONOCIDOS.includes((c ?? '').toLowerCase().trim())),
  );
  if (headerIdx === -1 || headerIdx >= filas.length - 1) return vacio;

  const headers = filas[headerIdx];
  const idx = {
    sku:       findHeader(headers, 'Código', 'Codigo', 'CÓDIGO', 'CODIGO', 'código', 'codigo', 'SKU', 'sku'),
    proveedor: findHeader(headers, 'Proveedor', 'PROVEEDOR', 'proveedor'),
    precio:    findHeader(headers, 'Precio', 'PRECIO', 'precio', 'Precio compra', 'Precio de compra'),
  };
  if (idx.sku === -1 || idx.proveedor === -1) return vacio;

  // Clave sku|proveedor → par. Un Map conserva el orden de inserción y deja
  // que la última fila repetida pise a la anterior, que es lo que pasa cuando
  // alguien corrige un precio sin borrar la fila vieja.
  const porClave = new Map<string, ParProveedor>();
  let filasInvalidas = 0;

  for (const fila of filas.slice(headerIdx + 1)) {
    const sku       = String(fila[idx.sku]       ?? '').trim();
    const proveedor = String(fila[idx.proveedor] ?? '').trim();
    const precioRaw = idx.precio === -1 ? '' : String(fila[idx.precio] ?? '').trim();

    const filaVacia = fila.every(c => !String(c ?? '').trim());
    if (filaVacia) continue;

    if (!sku || !proveedor) {
      filasInvalidas++;
      continue;
    }

    // parseMonto devuelve 0 tanto para "0" como para lo que no sabe parsear.
    // Acá 0 no es un precio válido — nadie compra gratis —, así que se guarda
    // como null y la columna de costo lo muestra como desconocido.
    const parseado = parseMonto(precioRaw);
    const precio = precioRaw && parseado > 0 ? parseado : null;

    porClave.set(`${sku}|${proveedor.toLowerCase()}`, { sku, proveedor, precio });
  }

  return { pares: [...porClave.values()], filasInvalidas };
}

/**
 * Le cuelga a cada producto del catálogo la lista de proveedores que lo tienen.
 *
 * `sinMatch` cuenta los pares de la planilla cuyo código no corresponde a
 * ningún producto — un código mal pegado, o un producto archivado. Se informa
 * en pantalla en vez de descartarse en silencio.
 */
export function cruzarProveedores<T extends { sku: string | null }>(
  catalogo: T[],
  pares: ParProveedor[],
): { catalogo: (T & { proveedores: ProveedorPrecio[] })[]; sinMatch: number } {
  const porSku = new Map<string, ProveedorPrecio[]>();
  for (const p of pares) {
    if (!p.sku) continue;
    const lista = porSku.get(p.sku);
    if (lista) lista.push({ proveedor: p.proveedor, precio: p.precio });
    else porSku.set(p.sku, [{ proveedor: p.proveedor, precio: p.precio }]);
  }

  // Del más barato al más caro. Los que no tienen precio van al final: tratar
  // null como 0 los pondría primeros y parecerían la opción más conveniente.
  for (const lista of porSku.values()) {
    lista.sort((a, b) => {
      if (a.precio === null && b.precio === null) return 0;
      if (a.precio === null) return 1;
      if (b.precio === null) return -1;
      return a.precio - b.precio;
    });
  }

  const skusDelCatalogo = new Set(catalogo.map(p => p.sku).filter((s): s is string => !!s));
  const sinMatch = pares.filter(p => p.sku && !skusDelCatalogo.has(p.sku)).length;

  return {
    catalogo: catalogo.map(p => ({
      ...p,
      proveedores: (p.sku && porSku.get(p.sku)) || [],
    })),
    sinMatch,
  };
}
