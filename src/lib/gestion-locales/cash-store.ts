import 'server-only';

import { CASH_PAGE_SIZE, type CashDraft, type CashRecord } from './cash-contract';
import type { RecordsBranch } from './invoice-contract';
import { openRecordsRelay, RecordsStoreError } from './records-staging';

const columns = 'id,sucursal:branch,fecha,responsable,efectivo,tarjetas,transferencias,totalVentas:total_ventas,mes,creadoPor:created_by,creadoEn:created_at';

export async function openCashStore(session: string | undefined) {
  const { call, readRows } = await openRecordsRelay(session, '/cierres');
  return {
    list(sucursal: RecordsBranch | null, month: string | null, page: number) {
      const query = new URLSearchParams({
        select: columns, order: 'fecha.desc,id.desc',
        limit: String(CASH_PAGE_SIZE + 1), offset: String((page - 1) * CASH_PAGE_SIZE),
      });
      if (sucursal) query.set('branch', 'eq.' + sucursal);
      if (month) {
        const [year, number] = month.split('-').map(Number);
        const lastDay = new Date(Date.UTC(year, number, 0)).getUTCDate();
        query.set('and', `(fecha.gte.${month}-01,fecha.lte.${month}-${lastDay})`);
      }
      return readRows<CashRecord>('', query);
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
  };
}
