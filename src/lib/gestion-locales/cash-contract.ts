import type { RecordsBranch } from './invoice-contract';

export const CASH_API_PATH = '/api/gestion-locales/cierre-caja';
export const CASH_RESPONSIBLE_MAX = 160;
export const CASH_PAGE_SIZE = 50;
export const CASH_FIRST_DATE = '2020-01-01';

export type CashRecord = {
  id: string;
  sucursal: RecordsBranch;
  fecha: string;
  responsable: string;
  efectivo: number;
  tarjetas: number;
  transferencias: number;
  totalVentas: number;
  mes: number;
  creadoPor: string;
  creadoEn: string;
};

export type CashDraft = Pick<CashRecord, 'sucursal' | 'fecha' | 'responsable' | 'efectivo' | 'tarjetas' | 'transferencias'> & { requestId: string };
