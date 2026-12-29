import { INVOICE_COLUMNS, INVOICE_PAGE_SIZE } from './invoice-contract';
import { INVOICE_TEXT_LIMITS, isCalendarDate } from './invoice-input';

export type InvoiceDateField = 'vencimiento' | 'ingreso';

export type InvoiceFilters = {
  dateField: InvoiceDateField;
  desde: string | null;
  hasta: string | null;
  numero: string | null;
  monto: number | null;
  proveedor: string | null;
};

/** Los folios reales son alfanuméricos con separadores. Se dejan fuera los
 *  comodines (% _ *) y la coma, que PostgREST lee como sintaxis de consulta:
 *  acotar el juego de caracteres es más simple y más seguro que escaparlos. */
export const INVOICE_NUMERO_PATTERN = /^[A-Za-z0-9./-]{1,100}$/;
/** Mismo techo que el CHECK de total_factura. */
export const MAX_INVOICE_MONTO = 9007199254740991;

/** imatch busca una subcadena sin distinguir mayúsculas. Los signos que
 *  tienen significado en una expresión regular se buscan literalmente. */
export function literalSubstringFilter(value: string) {
  return 'imatch.' + value.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&');
}

function optional(params: URLSearchParams, key: string) {
  const value = params.get(key);
  return value === null || value.trim() === '' ? null : value.trim();
}

/** Valida los filtros del listado. Devuelve null ante cualquier valor que no
 *  encaje, para que la ruta responda 400 sin construir ninguna consulta. */
export function parseInvoiceFilters(params: URLSearchParams): InvoiceFilters | null {
  const rawField = optional(params, 'campoFecha') ?? 'vencimiento';
  if (rawField !== 'vencimiento' && rawField !== 'ingreso') return null;

  const desde = optional(params, 'desde');
  const hasta = optional(params, 'hasta');
  if (desde !== null && !isCalendarDate(desde)) return null;
  if (hasta !== null && !isCalendarDate(hasta)) return null;
  if (desde !== null && hasta !== null && desde > hasta) return null;

  const numero = optional(params, 'numero');
  if (numero !== null && !INVOICE_NUMERO_PATTERN.test(numero)) return null;

  const proveedor = optional(params, 'proveedor');
  if (proveedor !== null && ([...proveedor].length > INVOICE_TEXT_LIMITS.proveedor || /\p{Cc}/u.test(proveedor))) return null;

  const rawMonto = optional(params, 'monto');
  let monto: number | null = null;
  if (rawMonto !== null) {
    if (!/^[1-9][0-9]{0,15}$/.test(rawMonto)) return null;
    monto = Number(rawMonto);
    if (!Number.isSafeInteger(monto) || monto > MAX_INVOICE_MONTO) return null;
  }

  return { dateField: rawField, desde, hasta, numero, monto, proveedor };
}

/** Arma la consulta del listado. Vive acá y no en invoice-store porque ese
 *  módulo importa 'server-only', que lanza excepción al importarse desde una
 *  prueba: separarla permite verificar la consulta sin levantar el relay. */
export function invoiceListQuery(
  branch: string | null, page: number, pending: boolean,
  expenseOptions: boolean, filters: InvoiceFilters | null,
): URLSearchParams {
  const query = new URLSearchParams({
    select: INVOICE_COLUMNS, order: 'fecha_emision.desc,created_at.desc,id.desc',
    limit: String(INVOICE_PAGE_SIZE + 1), offset: String((page - 1) * INVOICE_PAGE_SIZE),
  });
  if (branch) query.set('branch', 'eq.' + branch);
  if (pending) query.set('solicitud', 'not.is.null');
  if (expenseOptions) {
    query.set('tipo', 'eq.GASTO');
    query.set('estado', 'eq.registrada');
  }
  if (filters) {
    const columna = filters.dateField === 'ingreso' ? 'fecha' : 'fecha_emision';
    if (filters.desde) query.append(columna, 'gte.' + filters.desde);
    if (filters.hasta) query.append(columna, 'lte.' + filters.hasta);
    if (filters.numero) query.set('numero_factura', `ilike.*${filters.numero}*`);
    if (filters.monto !== null) query.set('total_factura', 'eq.' + filters.monto);
    if (filters.proveedor) query.set('proveedor', literalSubstringFilter(filters.proveedor));
  }
  return query;
}
