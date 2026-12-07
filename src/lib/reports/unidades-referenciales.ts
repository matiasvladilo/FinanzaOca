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

/**
 * Proveedores de las Facturas de un local que en realidad son otra unidad del
 * grupo: lo que el local les paga no sale del grupo, solo cambia de bolsillo.
 *
 * El nombre llega ya unificado por `normalizeProveedorName`
 * (src/lib/data/parsers.ts), que colapsa "PANADERIA", "Panadería" y
 * "panaderia y pasteleria" en una sola clave — por eso acá alcanza con
 * comparar por igualdad y no hace falta volver a normalizar.
 *
 * "Distribuidora Oca" NO está en esta lista a propósito: ella le traspasa a
 * los locales mercadería que compró a terceros al mismo precio, así que lo que
 * el local paga SÍ representa plata que salió del grupo. Producción, en
 * cambio, transforma insumos que ya se contaron cuando los compró.
 */
export const PROVEEDORES_INTERCOMPANIA = ['Panadería y Pastelería'] as const;

export function esCompraInterna(proveedor: string): boolean {
  return (PROVEEDORES_INTERCOMPANIA as readonly string[]).includes(proveedor);
}
