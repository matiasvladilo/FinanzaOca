import { RECORDS_BRANCHES } from './invoice-contract';

export const GASTO_FIJO_API_PATH = '/api/gestion-locales/gastos-fijos';
export const GASTO_FIJO_DESTINOS = [...RECORDS_BRANCHES, { id: 'indirecto', label: 'Gasto indirecto' }] as const;
export type GastoFijoDestino = (typeof GASTO_FIJO_DESTINOS)[number]['id'];

export const GASTO_FIJO_CATEGORIA_MAX = 120;
export const GASTO_FIJO_NOTA_MAX = 500;
export const GASTO_FIJO_MOTIVO_MAX = 500;
export const GASTO_FIJO_MAX_LINEAS = 60;
export const GASTO_FIJO_PAGE_SIZE = 50;
export const GASTO_FIJO_ANIO_MIN = 2020;
export const GASTO_FIJO_ANIO_MAX = 2100;

export const GASTO_FIJO_ACTIONS = ['corregir', 'anular', 'restaurar'] as const;
export type GastoFijoAction = (typeof GASTO_FIJO_ACTIONS)[number];
export type GastoFijoEstado = 'registrado' | 'anulado';

export type GastoFijoPeriodo = { anio: number; mes: number };
export type GastoFijoLinea = { categoria: string; monto: number; nota: string | null };
export type GastoFijoCarga = GastoFijoPeriodo & { destino: GastoFijoDestino; requestId: string; lineas: GastoFijoLinea[] };
export type GastoFijoCambios = GastoFijoLinea & GastoFijoPeriodo;

export type GastoFijoRecord = GastoFijoCambios & {
  id: string;
  destino: GastoFijoDestino;
  estado: GastoFijoEstado;
  revision: number;
  origen: 'modulo' | 'importacion';
  creadoPor: string;
  creadoEn: string;
  actualizadoEn: string;
};

export type GastoFijoEvento = {
  id: string;
  tipo: 'created' | GastoFijoAction | 'importado';
  motivo: string | null;
  actor: string;
  creadoEn: string;
};

export type GastoFijoResumen = { cantidad: number; total: number };

export const GASTO_FIJO_COLUMNS = [
  'id', 'destino', 'categoria', 'monto', 'anio', 'mes', 'nota', 'estado', 'revision', 'origen',
  'creadoPor:created_by', 'creadoEn:created_at', 'actualizadoEn:updated_at',
].join(',');

export function esDestinoGastoFijo(value: unknown): value is GastoFijoDestino {
  return typeof value === 'string' && GASTO_FIJO_DESTINOS.some(({ id }) => id === value);
}

export function destinoLabel(destino: GastoFijoDestino) {
  return GASTO_FIJO_DESTINOS.find(({ id }) => id === destino)?.label ?? destino;
}

export function periodoKey({ anio, mes }: GastoFijoPeriodo) {
  return `${anio}-${String(mes).padStart(2, '0')}`;
}

export function parsePeriodo(value: unknown): GastoFijoPeriodo | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}$/.test(value)) return null;
  const anio = Number(value.slice(0, 4));
  const mes = Number(value.slice(5, 7));
  if (anio < GASTO_FIJO_ANIO_MIN || anio > GASTO_FIJO_ANIO_MAX || mes < 1 || mes > 12) return null;
  return { anio, mes };
}

export function mesAnterior({ anio, mes }: GastoFijoPeriodo): GastoFijoPeriodo {
  return mes === 1 ? { anio: anio - 1, mes: 12 } : { anio, mes: mes - 1 };
}

/** Primer día del mes, en el formato de la columna generada `periodo`. */
export function periodoFecha(periodo: GastoFijoPeriodo) {
  return periodoKey(periodo) + '-01';
}
