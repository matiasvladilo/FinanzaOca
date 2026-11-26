export type InvoiceDraft = {
  fecha: string;
  tipo: 'INGRESO' | 'GASTO';
  proveedor: string;
  totalFactura: number;
  mes: number;
  subtipo: string | null;
  numeroCheque: string | null;
  medioPago: string | null;
  fechaEmision: string;
  informacionPago: string | null;
  numeroFactura: string | null;
};

type OptionalTextField = 'subtipo' | 'numeroCheque' | 'medioPago' | 'informacionPago' | 'numeroFactura';
type InvoiceErrors = Partial<Record<Exclude<keyof InvoiceDraft, 'mes'> | 'formulario', string>>;
type InvoiceResult = { ok: true; invoice: InvoiceDraft } | { ok: false; errors: InvoiceErrors };
export const INVOICE_TEXT_LIMITS = {
  proveedor: 240, subtipo: 80, numeroCheque: 100, medioPago: 120, informacionPago: 1000, numeroFactura: 100,
} as const;

function isCalendarDate(value: unknown): value is string {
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
  const tipo = typeof fields.tipo === 'string' ? fields.tipo.trim().toUpperCase() : null;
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

  const optional = {
    subtipo: optionalText('subtipo'),
    numeroCheque: optionalText('numeroCheque'),
    medioPago: optionalText('medioPago'),
    informacionPago: optionalText('informacionPago'),
    numeroFactura: optionalText('numeroFactura'),
  };

  if (!fecha || !fechaEmision || !hasValidAmount || (tipo !== 'INGRESO' && tipo !== 'GASTO') || Object.keys(errors).length) {
    return { ok: false, errors };
  }
  const mes = Number(fechaEmision.slice(5, 7));
  return { ok: true, invoice: { fecha, fechaEmision, tipo, proveedor, totalFactura, mes, ...optional } };
}
