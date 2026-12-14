import type { InvoiceRecord, RecordsBranch } from './invoice-contract';

export const TRANSFER_API_PATH = '/api/gestion-locales/traspasos';
export const TRANSFER_ACTIONS = ['confirmar', 'observar', 'reactivar', 'cancelar'] as const;
export const MAX_TRANSFER_REASON = 500;
export const MAX_TRANSFER_OBSERVATION = 500;
export const TRANSFER_PAGE_SIZE = 50;

export type TransferAction = (typeof TRANSFER_ACTIONS)[number];
export type TransferKind = 'factura' | 'interno';
export type TransferState = 'pendiente' | 'confirmado' | 'observado' | 'cancelado';

export type TransferDraft = {
  requestId: string;
  tipo: TransferKind;
  origen: RecordsBranch;
  destino: RecordsBranch;
  monto: number;
  fechaImputacion: string;
  facturaId: string | null;
  observacion: string | null;
};

export type TransferRecord = Omit<TransferDraft, 'requestId'> & {
  id: string;
  estado: TransferState;
  creadoPor: string;
  confirmadoPor: string | null;
  creadoEn: string;
  confirmadoEn: string | null;
  actualizadoEn: string;
  revision: number;
};

export type TransferSnapshot = Pick<TransferRecord, 'tipo' | 'origen' | 'destino' | 'facturaId' | 'monto' | 'fechaImputacion' | 'observacion' | 'estado' | 'revision'>;

export type TransferEvent = {
  id: string;
  tipo: 'created' | TransferAction;
  actor: string;
  motivo: string | null;
  anterior: TransferSnapshot | null;
  actual: TransferSnapshot;
  autorizacionPeriodo: boolean;
  creadoEn: string;
};

export type TransferAdjustment = { sucursal: RecordsBranch; recibidos: string; enviados: string; neto: string };

export type TransferInvoiceSummary = Pick<InvoiceRecord, 'numeroFactura' | 'proveedor' | 'fechaEmision' | 'totalFactura'>;
