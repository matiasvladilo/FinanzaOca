import 'server-only';

import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { JWK } from 'jose';
import { createRecordsTokenIssuer } from './access-token';
import type { InvoiceRecord, RecordsBranch } from './invoice-contract';
import type { InvoiceDraft } from './invoice-input';

const projectRef = 'mjvauumikbzgensszcuj';
const parent = 'xxmiujtywnnlqmekakzq';
const relay = 'http://127.0.0.1:3191/facturas';
const columns = [
  'id', 'sucursal:branch', 'fecha', 'fechaEmision:fecha_emision', 'tipo', 'proveedor',
  'totalFactura:total_factura', 'mes', 'estado', 'subtipo', 'numeroCheque:numero_cheque',
  'medioPago:medio_pago', 'informacionPago:informacion_pago', 'numeroFactura:numero_factura',
  'creadoPor:created_by', 'creadoEn:created_at',
].join(',');

export class InvoiceStoreError extends Error {
  constructor(readonly code: 'unavailable' | 'upstream' | 'duplicate' | 'unauthorized' | 'forbidden') {
    super(code);
  }
}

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

  async function call(query: URLSearchParams, body?: object): Promise<InvoiceRecord[]> {
    let result: Response;
    try {
      result = await fetch(relay + '?' + query, {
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
    const data = await result.json().catch(() => null);
    if (result.status === 409 && data?.code === '23505') throw new InvoiceStoreError('duplicate');
    if (result.status === 401) throw new InvoiceStoreError('unauthorized');
    if (result.status === 403) throw new InvoiceStoreError('forbidden');
    if (!result.ok || !Array.isArray(data)) throw new InvoiceStoreError('upstream');
    return data;
  }

  return {
    list(branch: RecordsBranch | null) {
      const query = new URLSearchParams({ select: columns, order: 'fecha_emision.desc,created_at.desc,id.desc', limit: '50' });
      if (branch) query.set('branch', 'eq.' + branch);
      return call(query);
    },
    async insert(branch: RecordsBranch, requestId: string, invoice: InvoiceDraft) {
      const [saved] = await call(new URLSearchParams({ select: columns }), {
        branch, request_id: requestId, fecha: invoice.fecha, fecha_emision: invoice.fechaEmision,
        tipo: invoice.tipo, proveedor: invoice.proveedor, total_factura: invoice.totalFactura,
        subtipo: invoice.subtipo, numero_cheque: invoice.numeroCheque, medio_pago: invoice.medioPago,
        informacion_pago: invoice.informacionPago, numero_factura: invoice.numeroFactura,
      });
      if (!saved) throw new InvoiceStoreError('upstream');
      return saved;
    },
  };
}
