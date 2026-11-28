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

export const INVOICE_REQUEST_ACTIONS = ['solicitar_correccion', 'solicitar_anulacion'] as const;
export const INVOICE_ADMIN_ACTIONS = ['corregir', 'anular', 'restaurar', 'rechazar'] as const;
export const MAX_INVOICE_REASON = 500;
export const INVOICE_PAGE_SIZE = 50;
export const INVOICE_EVENT_PAGE_SIZE = 100;

export type InvoiceAction = (typeof INVOICE_REQUEST_ACTIONS)[number] | (typeof INVOICE_ADMIN_ACTIONS)[number];

export type InvoiceRecord = {
  id: string;
  sucursal: RecordsBranch;
  fecha: string;
  fechaEmision: string;
  tipo: 'INGRESO' | 'GASTO';
  proveedor: string;
  totalFactura: number;
  mes: number;
  estado: 'registrada' | 'anulada';
  solicitud: 'correccion' | 'anulacion' | null;
  revision: number;
  subtipo: typeof INVOICE_SUBTYPE;
  numeroCheque: string | null;
  medioPago: InvoicePaymentMethod | null;
  informacionPago: string | null;
  numeroFactura: string | null;
  creadoPor: string;
  creadoEn: string;
};

export type InvoiceSnapshot = Omit<InvoiceRecord, 'id' | 'sucursal' | 'creadoPor' | 'creadoEn' | 'subtipo'> & {
  subtipo: InvoiceRecord['subtipo'] | null;
};

export type InvoiceEvent = {
  id: string;
  tipo: 'created' | InvoiceAction;
  motivo: string | null;
  actor: string;
  creadoEn: string;
  anterior: InvoiceSnapshot | null;
  actual: InvoiceSnapshot;
  autorizacionPeriodo: boolean;
};

export type InvoicePeriod = {
  periodo: string;
  cerrado: boolean;
  actualizadoEn: string;
  actualizadoPor: string;
};

/** Columnas que devuelve el listado, con el alias que usa la interfaz. */
export const INVOICE_COLUMNS = [
  'id', 'sucursal:branch', 'fecha', 'fechaEmision:fecha_emision', 'tipo', 'proveedor',
  'totalFactura:total_factura', 'mes', 'estado', 'subtipo', 'numeroCheque:numero_cheque',
  'medioPago:medio_pago', 'informacionPago:informacion_pago', 'numeroFactura:numero_factura',
  'creadoPor:created_by', 'creadoEn:created_at', 'solicitud', 'revision',
].join(',');
