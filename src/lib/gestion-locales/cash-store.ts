import 'server-only';

import { CASH_PAGE_SIZE, type CashAction, type CashDraft, type CashFields, type CashRecord } from './cash-contract';
import type { RecordsBranch } from './invoice-contract';
import { openRecordsRelay, RecordsStoreError } from './records-staging';

export const CASH_COLUMNS = [
  'id', 'sucursal:branch', 'fecha', 'responsable', 'efectivo', 'tarjetas', 'transferencias', 'totalVentas:total_ventas',
  'mes', 'estado', 'solicitud', 'revision', 'creadoPor:created_by', 'creadoEn:created_at', 'actualizadoEn:updated_at',
].join(',');

type ActionInput = {
  id: string;
  sucursal: RecordsBranch | null;
  revision: number;
  accion: CashAction;
  motivo: string;
  cambios: CashFields | null;
};

export async function openCashStore(session: string | undefined) {
  const { call, readRows } = await openRecordsRelay(session, '/cierres');
  return {
    // `pendingOnly` arma la bandeja de revisión del admin: solo cierres con una
    // solicitud de corrección abierta y, a diferencia del historial, ordenados
    // del más antiguo al más nuevo — lo que lleva más tiempo esperando se
    // atiende primero.
    list(sucursal: RecordsBranch | null, month: string | null, page: number, pendingOnly = false) {
      const query = new URLSearchParams({
        select: CASH_COLUMNS, order: pendingOnly ? 'updated_at.asc,id.asc' : 'fecha.desc,id.desc',
        limit: String(CASH_PAGE_SIZE + 1), offset: String((page - 1) * CASH_PAGE_SIZE),
      });
      if (pendingOnly) query.set('solicitud', 'eq.correccion');
      if (sucursal) query.set('branch', 'eq.' + sucursal);
      if (month) {
        const [year, number] = month.split('-').map(Number);
        const lastDay = new Date(Date.UTC(year, number, 0)).getUTCDate();
        query.set('and', `(fecha.gte.${month}-01,fecha.lte.${month}-${lastDay})`);
      }
      return readRows<CashRecord>('', query);
    },
    // Relee un cierre para los datos que el navegador ya no envía. Pasa por el
    // relé con la sesión del usuario, así que las políticas de Supabase siguen
    // acotando lo que puede ver cada perfil.
    async find(id: string, sucursal: RecordsBranch | null) {
      const query = new URLSearchParams({ select: CASH_COLUMNS, id: 'eq.' + id, limit: '1' });
      if (sucursal) query.set('branch', 'eq.' + sucursal);
      const [row] = await readRows<CashRecord>('', query);
      return row ?? null;
    },
    async insert(draft: CashDraft) {
      const id = await call('/crear', null, {
        p_request_id: draft.requestId, p_sucursal: draft.sucursal, p_fecha: draft.fecha,
        p_responsable: draft.responsable, p_efectivo: draft.efectivo, p_tarjetas: draft.tarjetas,
        p_transferencias: draft.transferencias,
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
