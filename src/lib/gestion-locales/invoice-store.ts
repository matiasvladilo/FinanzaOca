import 'server-only';

import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { JWK } from 'jose';
import { createRecordsTokenIssuer } from './access-token';
import {
  INVOICE_EVENT_PAGE_SIZE, INVOICE_PAGE_SIZE,
  type InvoiceAction, type InvoiceEvent, type InvoicePeriod, type InvoiceRecord, type InvoiceSnapshot, type RecordsBranch,
} from './invoice-contract';
import type { InvoiceDraft } from './invoice-input';

const projectRef = 'mjvauumikbzgensszcuj';
const parent = 'xxmiujtywnnlqmekakzq';
const relay = 'http://127.0.0.1:3191/facturas';
const columns = [
  'id', 'sucursal:branch', 'fecha', 'fechaEmision:fecha_emision', 'tipo', 'proveedor',
  'totalFactura:total_factura', 'mes', 'estado', 'subtipo', 'numeroCheque:numero_cheque',
  'medioPago:medio_pago', 'informacionPago:informacion_pago', 'numeroFactura:numero_factura',
  'creadoPor:created_by', 'creadoEn:created_at', 'solicitud', 'revision',
].join(',');

type StoreErrorCode = 'unavailable' | 'upstream' | 'duplicate' | 'unauthorized' | 'forbidden'
  | 'not_found' | 'stale' | 'invalid_state' | 'period_closed' | 'invalid_input';

export class InvoiceStoreError extends Error {
  constructor(readonly code: StoreErrorCode) {
    super(code);
  }
}

const databaseErrors = new Map<string, StoreErrorCode>([
  ['23505', 'duplicate'], ['22023', 'invalid_input'], ['P0002', 'not_found'], ['P0003', 'period_closed'],
  ['stale', 'stale'], ['invalid_state', 'invalid_state'],
]);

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

async function loadStagingAccess() {
  const filename = join(homedir(), '.supabase', `finanzaoca-staging-${projectRef}.json`);
  const file = await open(filename, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const info = await file.stat();
    if (!info.isFile() || (info.mode & 0o077) !== 0 || info.uid !== process.getuid?.() || info.size > 8192) {
      throw new InvoiceStoreError('unavailable');
    }
    const config = JSON.parse(await file.readFile('utf8')) as {
      projectRef: string; parent: string; publishable: string; signingKey: JWK;
    };
    if (config.projectRef !== projectRef || config.parent !== parent
      || typeof config.publishable !== 'string' || !/^sb_publishable_[A-Za-z0-9_-]+$/.test(config.publishable)) {
      throw new InvoiceStoreError('unavailable');
    }
    return { publishable: config.publishable, issue: await createRecordsTokenIssuer({
      projectRef, signingKey: config.signingKey,
    }) };
  } finally {
    await file.close();
  }
}

let stagingAccess: ReturnType<typeof loadStagingAccess> | undefined;

export async function openInvoiceStore(session: string | undefined) {
  if (process.env.NODE_ENV !== 'development' || process.env.GESTION_LOCALES_ENV !== 'local-isolated'
    || process.env.GESTION_LOCALES_STAGING_RELAY !== '1') {
    throw new InvoiceStoreError('unavailable');
  }
  stagingAccess ??= loadStagingAccess().catch(() => {
    stagingAccess = undefined;
    throw new InvoiceStoreError('unavailable');
  });
  const { publishable, issue } = await stagingAccess;
  const jwt = await issue(session);
  if (!jwt) throw new InvoiceStoreError('unauthorized');

  async function call(path: string, query: URLSearchParams | null, body?: object) {
    let result: Response;
    try {
      result = await fetch(relay + path + (query ? '?' + query : ''), {
        method: body ? 'POST' : 'GET', cache: 'no-store', redirect: 'error',
        signal: AbortSignal.timeout(9000),
        headers: {
          apikey: publishable, Authorization: 'Bearer ' + jwt,
          ...(body ? { 'Content-Type': 'application/json', Prefer: 'return=representation' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch {
      throw new InvoiceStoreError('upstream');
    }
    if (result.status === 204) return null;
    const data: unknown = await result.json().catch(() => null);
    if (result.status === 401) throw new InvoiceStoreError('unauthorized');
    if (result.status === 403) throw new InvoiceStoreError('forbidden');
    if (!result.ok) {
      const errorCode = data && typeof data === 'object' && 'code' in data && typeof data.code === 'string'
        ? databaseErrors.get(data.code)
        : undefined;
      throw new InvoiceStoreError(errorCode ?? 'upstream');
    }
    return data;
  }

  async function readRows<T>(path: string, query: URLSearchParams, body?: object) {
    const data = await call(path, query, body);
    if (!Array.isArray(data)) throw new InvoiceStoreError('upstream');
    return data as T[];
  }

  return {
    list(branch: RecordsBranch | null, page: number, pending: boolean) {
      const query = new URLSearchParams({
        select: columns, order: 'fecha_emision.desc,created_at.desc,id.desc',
        limit: String(INVOICE_PAGE_SIZE + 1), offset: String((page - 1) * INVOICE_PAGE_SIZE),
      });
      if (branch) query.set('branch', 'eq.' + branch);
      if (pending) query.set('solicitud', 'not.is.null');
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
