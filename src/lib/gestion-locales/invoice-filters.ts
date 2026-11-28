import { isCalendarDate } from './invoice-input';

export type InvoiceDateField = 'vencimiento' | 'ingreso';

export type InvoiceFilters = {
  dateField: InvoiceDateField;
  desde: string | null;
  hasta: string | null;
  numero: string | null;
  monto: number | null;
};

/** Los folios reales son alfanuméricos con separadores. Se dejan fuera los
 *  comodines (% _ *) y la coma, que PostgREST lee como sintaxis de consulta:
 *  acotar el juego de caracteres es más simple y más seguro que escaparlos. */
export const INVOICE_NUMERO_PATTERN = /^[A-Za-z0-9./-]{1,100}$/;
/** Mismo techo que el CHECK de total_factura. */
export const MAX_INVOICE_MONTO = 9007199254740991;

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

  const rawMonto = optional(params, 'monto');
  let monto: number | null = null;
  if (rawMonto !== null) {
    if (!/^[1-9][0-9]{0,15}$/.test(rawMonto)) return null;
    monto = Number(rawMonto);
    if (!Number.isSafeInteger(monto) || monto > MAX_INVOICE_MONTO) return null;
  }

  return { dateField: rawField, desde, hasta, numero, monto };
}
