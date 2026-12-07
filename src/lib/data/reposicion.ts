/**
 * reposicion.ts
 *
 * Cuántos días de stock quedan y cuánto hay que pedir, para el panel de
 * Distribuidora.
 *
 * El cálculo se apoya en la VELOCIDAD DE VENTA y no en `products.min_stock`:
 * solo 10 de los 387 productos de Distribuidora tienen mínimo cargado, contra
 * 342 de 379 que tuvieron venta en los últimos 30 días.
 *
 * Son funciones puras a propósito — nada de I/O — para poder testearlas sin
 * mockear Supabase ni Google Sheets.
 */

import { claveProveedor, type ProveedorPrecio } from '@/lib/data/proveedores';

/** Ventana hacia atrás con la que se mide la velocidad de venta, en días. */
export const VENTANA_VELOCIDAD_DIAS = 30;

/**
 * Días de stock que se busca tener cubiertos: el ciclo de pedidos es semanal,
 * más 3 de colchón. Es el valor por defecto del panel, editable en pantalla.
 */
export const DIAS_COBERTURA_DEFAULT = 10;

/**
 * Unidades que se venden por día, promediadas sobre la ventana.
 *
 * Devuelve 0 ante cualquier entrada con la que no se pueda proyectar (sin
 * ventas, ventana vacía, datos negativos) en vez de Infinity o NaN, que más
 * adelante romperían el orden por urgencia de la tabla.
 */
export function calcularVelocidadDiaria(unidadesVendidas: number, dias: number): number {
  if (!Number.isFinite(unidadesVendidas) || unidadesVendidas <= 0) return 0;
  if (!Number.isFinite(dias) || dias <= 0) return 0;
  return unidadesVendidas / dias;
}

export interface Reposicion {
  /**
   * Días de stock que quedan al ritmo actual. `null` cuando no hay velocidad
   * con qué proyectar — el producto va a la sección "sin movimiento".
   */
  diasRestantes: number | null;
  /** Unidades a pedir para llegar a la cobertura buscada. Nunca negativo. */
  sugerido: number;
}

export function calcularReposicion(
  stock: number,
  velocidadDiaria: number,
  diasCobertura: number,
): Reposicion {
  // Un stock negativo es dato corrupto, no una deuda de unidades: se trata
  // como cero para no inflar el sugerido con una cantidad inventada.
  const stockSano = Number.isFinite(stock) ? Math.max(0, stock) : 0;

  if (!Number.isFinite(velocidadDiaria) || velocidadDiaria <= 0) {
    return { diasRestantes: null, sugerido: 0 };
  }

  const cobertura = Number.isFinite(diasCobertura) && diasCobertura > 0 ? diasCobertura : 0;
  const objetivo = velocidadDiaria * cobertura;

  return {
    diasRestantes: stockSano / velocidadDiaria,
    sugerido: Math.max(0, Math.ceil(objetivo - stockSano)),
  };
}

/** Valores especiales de los filtros de la solapa Reposición. */
export const TODAS_LAS_CATEGORIAS = 'todas';
export const TODOS_LOS_PROVEEDORES = 'todos';
export const SIN_PROVEEDOR = 'sin-proveedor';

/**
 * Aplica los dos filtros de la solapa. Genérico para que lo usen por igual las
 * secciones "Qué pedir" y "Sin movimiento" sin perder el tipo de cada una.
 *
 * El proveedor se compara por `claveProveedor` y no por igualdad de texto: así
 * "Alvi" y "ALVI" son el mismo proveedor acá y en el combo, y elegir uno no
 * deja productos afuera del pedido en silencio.
 */
export function filtrarPorCategoriaYProveedor<
  T extends { categoria: string | null; proveedores: ProveedorPrecio[] },
>(filas: T[], categoria: string, proveedor: string): T[] {
  const clave = claveProveedor(proveedor);
  return filas.filter(f => {
    if (categoria !== TODAS_LAS_CATEGORIAS && f.categoria !== categoria) return false;
    if (proveedor === TODOS_LOS_PROVEEDORES) return true;
    if (proveedor === SIN_PROVEEDOR) return f.proveedores.length === 0;
    return f.proveedores.some(p => claveProveedor(p.proveedor) === clave);
  });
}

/**
 * Qué precio unitario corresponde mostrar — y con qué total costear el pedido —
 * según el filtro de proveedor que esté puesto.
 *
 *   proveedor elegido          → el precio de ESE proveedor
 *   sin filtro, con precios    → el más barato, y `etiqueta` dice de quién es
 *   sin filtro, sin precios    → `ultimoCosto`, lo que se pagó la última vez
 *
 * Devuelve `costo: null` cuando no hay un precio honesto que mostrar, en vez de
 * caer a otro número: si elegiste pedirle a Alvi y no cargaste cuánto te sale
 * en Alvi, el precio de otro proveedor no responde esa pregunta.
 *
 * `etiqueta` solo viene cuando el producto tiene MÁS DE UN proveedor cargado,
 * que es cuando la comparación "el más barato" existió de verdad. Con un solo
 * proveedor, anunciarlo como el más barato sería anunciar una comparación que
 * nunca se hizo.
 */
export function costoUnitarioMostrado(
  proveedores: ProveedorPrecio[],
  ultimoCosto: number | null,
  proveedorFiltro: string,
): { costo: number | null; etiqueta: string | null } {
  if (proveedorFiltro !== TODOS_LOS_PROVEEDORES && proveedorFiltro !== SIN_PROVEEDOR) {
    const clave = claveProveedor(proveedorFiltro);
    const elegido = proveedores.find(p => claveProveedor(p.proveedor) === clave);
    return { costo: elegido?.precio ?? null, etiqueta: null };
  }

  const conPrecio = proveedores.filter(p => p.precio !== null);
  if (conPrecio.length > 0) {
    // Encuentra el mínimo precio sin depender del orden de entrada.
    const barato = conPrecio.reduce((min, actual) =>
      (actual.precio ?? Infinity) < (min.precio ?? Infinity) ? actual : min
    );
    return { costo: barato.precio, etiqueta: proveedores.length > 1 ? barato.proveedor : null };
  }

  return { costo: ultimoCosto, etiqueta: null };
}
