/**
 * unidades-referenciales.ts
 *
 * Unidades cuyo gasto se MUESTRA en los desgloses por sucursal pero NO suma a
 * ningún total del grupo, y cuyos ratios (Margen %, Índice 60) no tienen
 * significado.
 *
 * Hoy: Producción. Le vende pan a las 4 sucursales por ConectOca a precio de
 * costo. Esa venta es intercompañía — el local ya anota la misma plata como
 * costo propio (proveedor "Panadería y Pastelería") — así que ni su venta
 * interna suma como venta del grupo ni sus insumos suman como gasto del grupo.
 * Lo único real es su venta externa.
 *
 * Como el gasto corresponde a TODO lo producido y la venta que se muestra es
 * sólo la externa, el ratio gasto/venta de la fila da cientos de puntos
 * porcentuales y no significa nada: va en `—`.
 */
export const UNIDADES_GASTO_REFERENCIAL = ['Producción'] as const;

export function esGastoReferencial(nombre: string): boolean {
  return (UNIDADES_GASTO_REFERENCIAL as readonly string[]).includes(nombre);
}
