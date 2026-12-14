import type { RecordsBranch } from './invoice-contract';

export const CASH_API_PATH = '/api/gestion-locales/cierre-caja';
export const CASH_RESPONSIBLE_MAX = 160;
export const CASH_REASON_MAX = 500;
export const CASH_PAGE_SIZE = 50;
export const CASH_FIRST_DATE = '2020-01-01';

export const CASH_ACTIONS = [
  'solicitar_correccion', 'solicitar_anulacion', 'corregir', 'anular', 'restaurar', 'rechazar',
] as const;

export type CashAction = (typeof CASH_ACTIONS)[number];
export type CashEstado = 'registrada' | 'anulada';
export type CashSolicitud = 'correccion' | 'anulacion';

/** Lo que llega del navegador. El responsable no viaja: lo pone el servidor. */
export type CashInput = {
  fecha: string;
  efectivo: number;
  tarjetas: number;
  transferencias: number;
};

export type CashFields = CashInput & { responsable: string };

export type CashRecord = CashFields & {
  id: string;
  sucursal: RecordsBranch;
  totalVentas: number;
  mes: number;
  estado: CashEstado;
  solicitud: CashSolicitud | null;
  revision: number;
  creadoPor: string;
  creadoEn: string;
  actualizadoEn: string;
};

export type CashDraft = CashFields & { requestId: string; sucursal: RecordsBranch };
