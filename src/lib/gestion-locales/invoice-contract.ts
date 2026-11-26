export const INVOICE_API_PATH = '/api/gestion-locales/facturas';
export const INVOICE_SUBTYPE = 'Factura';
export const INVOICE_PAYMENT_METHODS = ['Cheque', 'Transferencia', 'Tarjeta'] as const;

export type InvoicePaymentMethod = (typeof INVOICE_PAYMENT_METHODS)[number];

export const RECORDS_BRANCHES = [
  { id: 'pv', label: 'Providencia (PV)' },
  { id: 'la-reina', label: 'La Reina' },
  { id: 'pt', label: 'Puente (PT)' },
  { id: 'bilbao', label: 'Bilbao' },
  { id: 'produccion', label: 'Producción' },
] as const;

export type RecordsBranch = (typeof RECORDS_BRANCHES)[number]['id'];

export type InvoiceRecord = {
  id: string;
  sucursal: RecordsBranch;
  fecha: string;
  fechaEmision: string;
  tipo: 'INGRESO' | 'GASTO';
  proveedor: string;
  totalFactura: number;
  mes: number;
  estado: 'registrada';
  subtipo: typeof INVOICE_SUBTYPE;
  numeroCheque: string | null;
  medioPago: InvoicePaymentMethod | null;
  informacionPago: string | null;
  numeroFactura: string | null;
  creadoPor: string;
  creadoEn: string;
};
