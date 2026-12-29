import type { RecordsBranch } from './invoice-contract';

export const HISTORY_API_PATH = '/api/gestion-locales/historial';
export const HISTORY_PAGE_SIZE = 50;

export const historyModules = {
  facturas: 'Facturas',
  traspasos: 'Traspasos financieros',
  'cierre-caja': 'Cierre de caja',
  merma: 'Merma',
  periodos: 'Períodos',
  'gastos-fijos': 'Gastos fijos',
};

export const historyActions = {
  created: 'Registro creado',
  solicitar_correccion: 'Corrección solicitada',
  solicitar_anulacion: 'Anulación solicitada',
  corregir: 'Registro corregido',
  anular: 'Registro anulado',
  restaurar: 'Registro restaurado',
  rechazar: 'Solicitud rechazada',
  confirmar: 'Traspaso confirmado',
  observar: 'Traspaso observado',
  reactivar: 'Traspaso reactivado',
  cancelar: 'Traspaso cancelado',
  cerrar: 'Período cerrado',
  reabrir: 'Período reabierto',
};

export const historyStates = {
  registrada: 'Registrado',
  anulada: 'Anulado',
  pendiente: 'Pendiente',
  confirmado: 'Confirmado',
  observado: 'Observado',
  cancelado: 'Cancelado',
  cerrado: 'Cerrado',
  abierto: 'Abierto',
};

export type HistoryEvent = {
  id: string;
  modulo: keyof typeof historyModules;
  registroId: string;
  sucursal: RecordsBranch | 'indirecto' | null;
  destino: RecordsBranch | null;
  accion: keyof typeof historyActions;
  actor: string;
  motivo: string | null;
  estado: keyof typeof historyStates | null;
  referencia: string | null;
  anterior: Record<string, unknown> | null;
  actual: Record<string, unknown>;
  fechaHora: string;
};
