import 'server-only';

import { openRecordsRelay, RecordsStoreError as InvoiceStoreError } from './records-staging';
import {
  INVOICE_EVENT_PAGE_SIZE, INVOICE_PAGE_SIZE,
  type InvoiceAction, type InvoiceEvent, type InvoicePeriod, type InvoiceRecord, type InvoiceSnapshot, type RecordsBranch,
} from './invoice-contract';
import type { InvoiceDraft } from './invoice-input';

export { RecordsStoreError as InvoiceStoreError } from './records-staging';

const columns = [
  'id', 'sucursal:branch', 'fecha', 'fechaEmision:fecha_emision', 'tipo', 'proveedor',
  'totalFactura:total_factura', 'mes', 'estado', 'subtipo', 'numeroCheque:numero_cheque',
  'medioPago:medio_pago', 'informacionPago:informacion_pago', 'numeroFactura:numero_factura',
  'creadoPor:created_by', 'creadoEn:created_at', 'solicitud', 'revision',
].join(',');

function draftColumns(invoice: InvoiceDraft) {
  return {
    fecha: invoice.fecha, fecha_emision: invoice.fechaEmision, tipo: invoice.tipo, proveedor: invoice.proveedor,
    total_factura: invoice.totalFactura, numero_cheque: invoice.numeroCheque, medio_pago: invoice.medioPago,
    informacion_pago: invoice.informacionPago, numero_factura: invoice.numeroFactura,
  };
}

type StoredSnapshot = {
  fecha: string;
  fecha_emision: string;
  tipo: InvoiceSnapshot['tipo'];
  proveedor: string;
  total_factura: number;
  mes: number;
  estado: InvoiceSnapshot['estado'];
  subtipo: 'Factura' | null;
  numero_cheque: string | null;
  medio_pago: InvoiceSnapshot['medioPago'];
  informacion_pago: string | null;
  numero_factura: string | null;
  solicitud?: InvoiceSnapshot['solicitud'];
  revision?: number;
};

function readSnapshot(row: StoredSnapshot): InvoiceSnapshot {
  return {
    fecha: row.fecha, fechaEmision: row.fecha_emision, tipo: row.tipo, proveedor: row.proveedor,
    totalFactura: row.total_factura, mes: row.mes, estado: row.estado, subtipo: row.subtipo,
    numeroCheque: row.numero_cheque, medioPago: row.medio_pago, informacionPago: row.informacion_pago,
    numeroFactura: row.numero_factura, solicitud: row.solicitud ?? null, revision: row.revision ?? 1,
  };
}

type StoredEvent = Omit<InvoiceEvent, 'anterior' | 'actual'> & { anterior: StoredSnapshot | null; actual: StoredSnapshot };

type ActionInput = {
  branch: RecordsBranch;
  invoiceId: string;
  revision: number;
  action: InvoiceAction;
  reason: string;
  overridePeriod: boolean;
  changes: InvoiceDraft | null;
};

export async function openInvoiceStore(session: string | undefined) {
  const { call, readRows } = await openRecordsRelay(session, '/facturas');

  return {
    list(branch: RecordsBranch | null, page: number, pending: boolean, expenseOptions = false) {
      const query = new URLSearchParams({
        select: columns, order: 'fecha_emision.desc,created_at.desc,id.desc',
        limit: String(INVOICE_PAGE_SIZE + 1), offset: String((page - 1) * INVOICE_PAGE_SIZE),
      });
      if (branch) query.set('branch', 'eq.' + branch);
      if (pending) query.set('solicitud', 'not.is.null');
      if (expenseOptions) {
        query.set('tipo', 'eq.GASTO');
        query.set('estado', 'eq.registrada');
      }
      return readRows<InvoiceRecord>('', query);
    },
    async insert(branch: RecordsBranch, requestId: string, invoice: InvoiceDraft) {
      const [saved] = await readRows<InvoiceRecord>('', new URLSearchParams({ select: columns }), {
        branch, request_id: requestId, subtipo: invoice.subtipo, ...draftColumns(invoice),
      });
      if (!saved) throw new InvoiceStoreError('upstream');
      return saved;
    },
    async events(branch: RecordsBranch | null, invoiceId: string, page: number): Promise<InvoiceEvent[]> {
      const query = new URLSearchParams({
        select: 'id,tipo:event_type,motivo:reason,actor,creadoEn:created_at,anterior:previous_snapshot,actual:snapshot,autorizacionPeriodo:period_override',
        factura_id: 'eq.' + invoiceId,
        order: 'created_at.desc,id.desc',
        limit: String(INVOICE_EVENT_PAGE_SIZE + 1), offset: String((page - 1) * INVOICE_EVENT_PAGE_SIZE),
      });
      if (branch) query.set('branch', 'eq.' + branch);
      const rows = await readRows<StoredEvent>('/historial', query);
      return rows.map((row) => ({
        ...row, anterior: row.anterior ? readSnapshot(row.anterior) : null, actual: readSnapshot(row.actual),
      }));
    },
    periods() {
      return readRows<InvoicePeriod>('/periodos', new URLSearchParams({
        select: 'periodo,cerrado,actualizadoEn:updated_at,actualizadoPor:updated_by', order: 'periodo.desc',
      }));
    },
    async changePeriod(period: string, closed: boolean, reason: string) {
      await call('/periodo', null, { p_periodo: period, p_cerrado: closed, p_motivo: reason });
    },
    async applyAction({ branch, invoiceId, revision, action, reason, overridePeriod, changes }: ActionInput) {
      await call('/accion', null, {
        p_id: invoiceId, p_sucursal: branch, p_revision: revision, p_accion: action, p_motivo: reason,
        p_autorizar_periodo: overridePeriod, p_cambios: changes ? draftColumns(changes) : null,
      });
    },
  };
}
