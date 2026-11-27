import type { RecordsBranch } from './invoice-contract';

export const MERMA_API_PATH = '/api/gestion-locales/merma';
export const MERMA_FIRST_DATE = '2020-01-01';
export const MERMA_PRODUCT_MAX = 240;
export const MERMA_TYPE_MAX = 120;
export const MERMA_REASON_MAX = 500;
export const MERMA_PAGE_SIZE = 50;

export const MERMA_ACTIONS = [
  'solicitar_correccion', 'solicitar_anulacion', 'corregir', 'anular', 'restaurar', 'rechazar',
] as const;

export type MermaAction = (typeof MERMA_ACTIONS)[number];
export type MermaEstado = 'registrada' | 'anulada';
export type MermaSolicitud = 'correccion' | 'anulacion';
export type MermaFields = {
  producto: string;
  tipo: string;
  monto: number;
  fecha: string;
};

export type MermaRecord = MermaFields & {
  id: string;
  sucursal: RecordsBranch;
  mes: number;
  estado: MermaEstado;
  solicitud: MermaSolicitud | null;
  revision: number;
  creadoPor: string;
  creadoEn: string;
  actualizadoEn: string;
};

export type MermaDraft = MermaFields & { requestId: string; sucursal: RecordsBranch };
