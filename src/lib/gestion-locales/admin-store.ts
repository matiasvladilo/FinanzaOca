import 'server-only';

import { ADMIN_PAGE_SIZE, type AdminInvoice, type AdminModule, type AdminResult, type AdminRow } from './admin-contract';
import { adminTableQuery, canonicalReviewTime, reviewListQuery, reviewModules, type ReviewModule, type ReviewQuery, type TableQuery } from './admin-query';
import type { CashRecord } from './cash-contract';
import { CASH_COLUMNS } from './cash-store';
import { INVOICE_COLUMNS, type RecordsBranch } from './invoice-contract';
import type { MermaRecord } from './merma-contract';
import { MERMA_COLUMNS } from './merma-store';
import { recordsUuid } from './records-api';
import { openRecordsRelay, RecordsStoreError } from './records-staging';
import type { TransferRecord } from './transfer-contract';
import { TRANSFER_COLUMNS } from './transfer-store';

const columns: Record<AdminModule, string> = {
  facturas: INVOICE_COLUMNS + ',actualizadoEn:updated_at,consolidadaEn:consolidada_en,consolidadaPor:consolidada_por',
  'cierre-caja': CASH_COLUMNS,
  merma: MERMA_COLUMNS,
  traspasos: TRANSFER_COLUMNS,
};

async function readModule(session: string | undefined, module: AdminModule, params: URLSearchParams): Promise<AdminRow[]> {
  switch (module) {
    case 'facturas': {
      const { readRows } = await openRecordsRelay(session, '/facturas');
      const rows = await readRows<AdminInvoice & { actualizadoEn: string }>('', params);
      return rows.map((registro) => ({ modulo: module, registro, solicitadoEn: registro.solicitud ? registro.actualizadoEn : undefined }));
    }
    case 'cierre-caja': {
      const { readRows } = await openRecordsRelay(session, '/cierres');
      const rows = await readRows<CashRecord>('', params);
      return rows.map((registro) => ({ modulo: module, registro, solicitadoEn: registro.solicitud ? registro.actualizadoEn : undefined }));
    }
    case 'merma': {
      const { readRows } = await openRecordsRelay(session, '/mermas');
      const rows = await readRows<MermaRecord>('', params);
      return rows.map((registro) => ({ modulo: module, registro, solicitadoEn: registro.solicitud ? registro.actualizadoEn : undefined }));
    }
    case 'traspasos': {
      const { readRows } = await openRecordsRelay(session, '/traspasos');
      const rows = await readRows<TransferRecord>('', params);
      return rows.map((registro) => ({ modulo: module, registro }));
    }
  }
}

export async function listAdminRecords(session: string | undefined, query: TableQuery): Promise<AdminResult> {
  const rows = await readModule(session, query.vista, adminTableQuery(query, columns[query.vista]));
  return { registros: rows.slice(0, ADMIN_PAGE_SIZE), hayMas: rows.length > ADMIN_PAGE_SIZE };
}

type RequestEvent = {
  modulo: ReviewModule;
  registroId: string;
  solicitadoEn: string;
  motivo: string | null;
  solicitadoPor: string | null;
};

function rowKey({ modulo, time, id }: { modulo: string; time: string; id: string }) {
  return time + '|' + modulo + '|' + id;
}

export async function listAdminReview(session: string | undefined, query: ReviewQuery): Promise<AdminResult> {
  const modules = query.modulo ? [query.modulo] : reviewModules;
  // El mismo límite por fuente alcanza para formar la página global. Se
  // conserva la marca del último registro al seguir a la página siguiente.
  const grouped = await Promise.all(modules.map(async (module) => {
    const rows = await readModule(session, module, reviewListQuery(query, module, columns[module]));
    return rows.map((row) => {
      const time = row.solicitadoEn && canonicalReviewTime(row.solicitadoEn);
      if (!time || !recordsUuid.test(row.registro.id)) throw new RecordsStoreError('upstream');
      const key = rowKey({ modulo: module, time, id: row.registro.id });
      return { row, time, key };
    });
  }));
  const sorted = grouped.flat().sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
  const page = sorted.slice(0, ADMIN_PAGE_SIZE);
  const hayMas = sorted.length > ADMIN_PAGE_SIZE;
  if (!page.length) return { registros: [], hayMas: false };

  // Las acciones guardan updated_at y la hora del evento con el mismo
  // timestamp. Así una solicitud anterior del mismo registro no aporta
  // por error su actor o motivo a la que está pendiente hoy.
  const eventMatch = page.map(({ row, time }) =>
    'and(modulo.eq.' + row.modulo + ',registro_id.eq.' + row.registro.id + ',created_at.eq.' + time + ')',
  );
  const eventQuery = new URLSearchParams({
    select: 'modulo,registroId:registro_id,solicitadoEn:created_at,motivo:reason,solicitadoPor:actor',
    event_type: 'in.(solicitar_correccion,solicitar_anulacion)',
    or: '(' + eventMatch.join(',') + ')',
    limit: String(page.length),
  });
  const { readRows } = await openRecordsRelay(session, '/historial');
  const events = await readRows<RequestEvent>('', eventQuery);
  const requests = new Map(events.map((event) => [
    rowKey({ modulo: event.modulo, time: canonicalReviewTime(event.solicitadoEn) ?? '', id: event.registroId }), event,
  ]));
  const registros = page.map(({ row, key }) => {
    const request = requests.get(key);
    return { ...row, motivo: request?.motivo ?? null, solicitadoPor: request?.solicitadoPor ?? null };
  });
  return { registros, hayMas, ...(hayMas ? { siguiente: page.at(-1)!.key } : {}) };
}

/** Marca (o desmarca) una factura como consolidada contra el banco. La base
 *  vuelve a exigir que el actor sea administrador. */
export async function consolidateInvoice(session: string | undefined, id: string, branch: RecordsBranch, consolidada: boolean) {
  const { call } = await openRecordsRelay(session, '/facturas');
  await call('/consolidar', null, { p_id: id, p_sucursal: branch, p_consolidada: consolidada });
}
