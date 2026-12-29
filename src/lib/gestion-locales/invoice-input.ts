import { INVOICE_PAYMENT_METHODS, INVOICE_SUBTYPE, type InvoicePaymentMethod } from './invoice-contract';

export type InvoiceDraft = {
  fecha: string;
  tipo: 'INGRESO' | 'GASTO';
  proveedor: string;
  totalFactura: number;
  mes: number;
  subtipo: typeof INVOICE_SUBTYPE;
  numeroCheque: string | null;
  medioPago: InvoicePaymentMethod | null;
  fechaEmision: string;
  informacionPago: string | null;
  numeroFactura: string | null;
};

type OptionalTextField = 'numeroCheque' | 'informacionPago' | 'numeroFactura';
type InvoiceErrors = Partial<Record<Exclude<keyof InvoiceDraft, 'mes' | 'subtipo'> | 'formulario', string>>;
type InvoiceResult = { ok: true; invoice: InvoiceDraft } | { ok: false; errors: InvoiceErrors };
export const INVOICE_TEXT_LIMITS = {
  proveedor: 240, numeroCheque: 100, informacionPago: 1000, numeroFactura: 100,
} as const;

export function isCalendarDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return false;
  const date = new Date(value + 'T00:00:00.000Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** Valida los datos del documento. El servidor determina identidad y sucursal por separado. */
export function validateInvoiceInput(input: unknown): InvoiceResult {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, errors: { formulario: 'Ingresa los datos de la factura.' } };
  }

  const fields = input as Record<string, unknown>;
  const errors: InvoiceErrors = {};
  const fecha = isCalendarDate(fields.fecha) ? fields.fecha : null;
  const fechaEmision = isCalendarDate(fields.fechaEmision) ? fields.fechaEmision : null;
  const proveedor = typeof fields.proveedor === 'string' ? fields.proveedor.trim() : '';
  const rawTipo = fields.tipo;
  // Toda factura es un gasto: el lado inverso se representa con un traspaso
  // financiero. Se acepta un tipo explícito para no reescribir las facturas
  // INGRESO históricas cuando se las corrige.
  const tipo = rawTipo === undefined || rawTipo === null || rawTipo === ''
    ? 'GASTO'
    : (typeof rawTipo === 'string' ? rawTipo.trim().toUpperCase() : null);
  const totalFactura = fields.totalFactura;
  const hasValidAmount = typeof totalFactura === 'number' && Number.isSafeInteger(totalFactura) && totalFactura > 0;

  if (!fecha) errors.fecha = 'Ingresa una fecha válida.';
  if (!fechaEmision) errors.fechaEmision = 'Ingresa una fecha de emisión válida.';
  if (!proveedor) errors.proveedor = 'Ingresa el proveedor o emisor.';
  else if ([...proveedor].length > INVOICE_TEXT_LIMITS.proveedor) {
    errors.proveedor = `Usa hasta ${INVOICE_TEXT_LIMITS.proveedor} caracteres.`;
  }
  if (tipo !== 'INGRESO' && tipo !== 'GASTO') errors.tipo = 'Elige ingreso o gasto.';
  if (!hasValidAmount) errors.totalFactura = 'Ingresa el monto completo en pesos, sin decimales.';

  function optionalText(key: OptionalTextField) {
    const value = fields[key];
    if (value === undefined || value === null) return null;
    if (typeof value !== 'string') {
      errors[key] = 'Ingresa el dato como texto.';
      return null;
    }
    const cleaned = value.trim();
    const limit = INVOICE_TEXT_LIMITS[key];
    if ([...cleaned].length > limit) errors[key] = `Usa hasta ${limit} caracteres.`;
    return cleaned || null;
  }

  const rawPayment = fields.medioPago;
  const payment = typeof rawPayment === 'string' ? rawPayment.trim().toLowerCase() : '';
  const medioPago = INVOICE_PAYMENT_METHODS.find((method) => method.toLowerCase() === payment) ?? null;
  if ((rawPayment != null && typeof rawPayment !== 'string') || (payment && !medioPago)) {
    errors.medioPago = 'Elige un medio de pago válido.';
  }
  const numeroCheque = medioPago === 'Cheque' ? optionalText('numeroCheque') : null;
  if (medioPago === 'Cheque' && !numeroCheque) errors.numeroCheque ??= 'Ingresa el número de cheque.';
  // Se guarda como texto para conservar los ceros iniciales, pero el contenido
  // es numérico: el filtro del formulario no alcanza como control.
  else if (numeroCheque && !/^\d+$/.test(numeroCheque)) {
    errors.numeroCheque ??= 'El número de cheque solo admite dígitos.';
  }

  const optional = {
    informacionPago: optionalText('informacionPago'),
    numeroFactura: optionalText('numeroFactura'),
  };

  if (!fecha || !fechaEmision || !hasValidAmount || (tipo !== 'INGRESO' && tipo !== 'GASTO') || Object.keys(errors).length) {
    return { ok: false, errors };
  }
  const mes = Number(fechaEmision.slice(5, 7));
  return {
    ok: true,
    invoice: { fecha, fechaEmision, tipo, proveedor, totalFactura, mes, subtipo: INVOICE_SUBTYPE, medioPago, numeroCheque, ...optional },
  };
}
