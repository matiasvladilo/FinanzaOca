import 'server-only';

import type { RecordsBranch } from './invoice-contract';
import { MERMA_PAGE_SIZE, type MermaAction, type MermaDraft, type MermaFields, type MermaRecord } from './merma-contract';
import { openRecordsRelay, RecordsStoreError } from './records-staging';

export const MERMA_COLUMNS = [
  'id', 'sucursal:branch', 'producto', 'tipo', 'monto', 'fecha', 'mes', 'estado', 'solicitud', 'revision',
  'creadoPor:created_by', 'creadoEn:created_at', 'actualizadoEn:updated_at',
].join(',');

type ActionInput = {
  id: string;
  sucursal: RecordsBranch | null;
  revision: number;
  accion: MermaAction;
  motivo: string;
  cambios: MermaFields | null;
};

export async function openMermaStore(session: string | undefined) {
  const { call, readRows } = await openRecordsRelay(session, '/mermas');
  return {
    list(sucursal: RecordsBranch | null, month: string | null, page: number) {
      const query = new URLSearchParams({
        select: MERMA_COLUMNS,
        order: 'fecha.desc,id.desc',
        limit: String(MERMA_PAGE_SIZE + 1),
        offset: String((page - 1) * MERMA_PAGE_SIZE),
      });
      if (sucursal) query.set('branch', 'eq.' + sucursal);
      if (month) {
        const [year, number] = month.split('-').map(Number);
        const end = new Date(Date.UTC(year, number, 0)).getUTCDate();
        query.set('and', `(fecha.gte.${month}-01,fecha.lte.${month}-${end})`);
      }
      return readRows<MermaRecord>('', query);
    },
    async insert(draft: MermaDraft) {
      const id = await call('/crear', null, {
        p_request_id: draft.requestId, p_sucursal: draft.sucursal, p_producto: draft.producto,
        p_tipo: draft.tipo, p_monto: draft.monto, p_fecha: draft.fecha,
      });
      if (typeof id !== 'string') throw new RecordsStoreError('upstream');
      return id;
    },
    async applyAction({ id, sucursal, revision, accion, motivo, cambios }: ActionInput) {
      await call('/accion', null, {
        p_id: id, p_sucursal: sucursal, p_revision: revision, p_accion: accion, p_motivo: motivo, p_cambios: cambios,
      });
    },
  };
}
