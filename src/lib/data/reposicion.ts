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
