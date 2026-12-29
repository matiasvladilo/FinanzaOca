import 'server-only';

import { INVOICE_EVENT_PAGE_SIZE, type RecordsBranch } from './invoice-contract';
import type { InvoiceFilters } from './invoice-filters';
import { openInvoiceStore } from './invoice-store';
import { openRecordsRelay, RecordsStoreError } from './records-staging';
import {
  TRANSFER_PAGE_SIZE, type TransferAction, type TransferAdjustment, type TransferDraft, type TransferEvent,
  type TransferInvoiceSummary, type TransferRecord, type TransferSnapshot,
} from './transfer-contract';

export const TRANSFER_COLUMNS = [
  'id', 'tipo', 'origen', 'destino', 'monto', 'fechaImputacion:fecha_imputacion', 'facturaId:factura_id', 'observacion',
  'estado', 'creadoPor:created_by', 'confirmadoPor:confirmed_by', 'creadoEn:created_at', 'confirmadoEn:confirmed_at',
  'actualizadoEn:updated_at', 'revision',
].join(',');
type StoredSnapshot = Omit<TransferSnapshot, 'fechaImputacion' | 'facturaId'> & {
  fecha_imputacion: string; factura_id: string | null;
};
type StoredEvent = Omit<TransferEvent, 'anterior' | 'actual'> & { anterior: StoredSnapshot | null; actual: StoredSnapshot };
type StoredInvoiceSummary = {
  numero_factura: string | null; proveedor: string; fecha_emision: string; total_factura: number;
};

function readSnapshot(row: StoredSnapshot): TransferSnapshot {
  return {
    tipo: row.tipo, origen: row.origen, destino: row.destino, facturaId: row.factura_id,
    monto: row.monto, fechaImputacion: row.fecha_imputacion, observacion: row.observacion,
    estado: row.estado, revision: row.revision,
  };
}

function filterParticipant(query: URLSearchParams, branch: RecordsBranch | null) {
  if (branch) query.set('or', `(origen.eq.${branch},destino.eq.${branch})`);
  return query;
}

export async function openTransferStore(session: string | undefined) {
  const { call, readRows } = await openRecordsRelay(session, '/traspasos');
  return {
    list(branch: RecordsBranch | null, page: number, pendingIncoming = false) {
      const query = new URLSearchParams({
        select: TRANSFER_COLUMNS, order: pendingIncoming ? 'created_at.desc,id.desc' : 'fecha_imputacion.desc,created_at.desc,id.desc',
        limit: String(TRANSFER_PAGE_SIZE + 1), offset: String((page - 1) * TRANSFER_PAGE_SIZE),
      });
      if (pendingIncoming) {
        query.set('destino', 'eq.' + branch);
        query.set('estado', 'eq.pendiente');
        return readRows<TransferRecord>('', query);
      }
      return readRows<TransferRecord>('', filterParticipant(query, branch));
    },
    async get(id: string, branch: RecordsBranch | null) {
      const query = new URLSearchParams({ select: TRANSFER_COLUMNS, id: 'eq.' + id, limit: '1' });
      const [current] = await readRows<TransferRecord>('', filterParticipant(query, branch));
      return current ?? null;
    },
    async invoiceOptions(branch: RecordsBranch, page: number, filters: InvoiceFilters | null) {
      const invoices = await openInvoiceStore(session);
      return invoices.list(branch, page, false, true, filters);
    },
    async linkedInvoice(transferId: string): Promise<TransferInvoiceSummary | null> {
      const [invoice] = await readRows<StoredInvoiceSummary>('/factura', new URLSearchParams({ p_traspaso: transferId }));
      return invoice ? {
        numeroFactura: invoice.numero_factura, proveedor: invoice.proveedor,
        fechaEmision: invoice.fecha_emision, totalFactura: invoice.total_factura,
      } : null;
    },
    adjustments(month: string, branch: RecordsBranch | null) {
      const query = new URLSearchParams({ select: 'sucursal,recibidos,enviados', periodo: 'eq.' + month, order: 'sucursal.asc' });
      if (branch) query.set('sucursal', 'eq.' + branch);
      return readRows<Omit<TransferAdjustment, 'neto'>>('/ajustes', query);
    },
    async insert(transfer: TransferDraft) {
      const id = await call('/crear', null, {
        p_request_id: transfer.requestId, p_tipo: transfer.tipo, p_origen: transfer.origen, p_destino: transfer.destino,
        p_monto: transfer.monto, p_fecha_imputacion: transfer.fechaImputacion, p_factura_id: transfer.facturaId,
        p_observacion: transfer.observacion,
      });
      if (typeof id !== 'string') throw new RecordsStoreError('upstream');
      return id;
    },
    async applyAction(id: string, revision: number, action: TransferAction, reason: string, closedOverride: boolean) {
      await call('/accion', null, {
        p_id: id, p_revision: revision, p_accion: action, p_motivo: reason, p_autorizar_periodo: closedOverride,
      });
    },
    async events(id: string, branch: RecordsBranch | null, page: number): Promise<TransferEvent[]> {
      const query = new URLSearchParams({
        select: 'id,tipo:event_type,motivo:reason,actor,creadoEn:created_at,anterior:previous_snapshot,actual:snapshot,autorizacionPeriodo:period_override',
        traspaso_id: 'eq.' + id, order: 'created_at.desc,id.desc',
        limit: String(INVOICE_EVENT_PAGE_SIZE + 1), offset: String((page - 1) * INVOICE_EVENT_PAGE_SIZE),
      });
      const rows = await readRows<StoredEvent>('/historial', filterParticipant(query, branch));
      return rows.map((row) => ({
        ...row, anterior: row.anterior ? readSnapshot(row.anterior) : null, actual: readSnapshot(row.actual),
      }));
    },
  };
}
