import 'server-only';

import type { RecordsBranch } from './invoice-contract';
import { openRecordsRelay, RecordsStoreError } from './records-staging';

export type AnalysisInvoice = {
  id: string;
  branch: RecordsBranch;
  fecha_emision: string;
  tipo: 'GASTO' | 'INGRESO';
  proveedor: string;
  total_factura: number;
  medio_pago: string | null;
  subtipo: 'Factura';
};

export type AnalysisTransfer = {
  id: string;
  origen: RecordsBranch;
  destino: RecordsBranch;
  fecha_imputacion: string;
  monto: number;
  factura_id: string | null;
};

type AnalysisCash = {
  id: string;
  branch: RecordsBranch;
  fecha: string;
  efectivo: number;
  tarjetas: number;
  transferencias: number;
  total_ventas: number;
};

type AnalysisMerma = {
  id: string;
  branch: RecordsBranch;
  producto: string;
  tipo: string;
  monto: number;
  fecha: string;
};

const PAGE_SIZE = 500;
const MAX_PAGES = 100;

async function readAllRows<T extends { id: string }>(
  session: string | undefined,
  resource: '/facturas' | '/traspasos' | '/cierres' | '/mermas',
  filters: Record<string, string>,
  productionReader = false,
): Promise<T[]> {
  const { readRows } = await (productionReader
    ? openRecordsRelay(session, resource, 'production-analysis')
    : openRecordsRelay(session, resource));
  const rows: T[] = [];
  let cursor = '';

  // An upstream row limit can shorten a nonempty page. Keep reading until an empty page.
  for (let page = 0; page <= MAX_PAGES; page += 1) {
    const query = new URLSearchParams({ ...filters, order: 'id.asc', limit: String(PAGE_SIZE) });
    if (cursor) query.set('id', `gt.${cursor}`);

    const batch = await readRows<T>('', query);
    if (batch.length === 0) return rows;
    if (page === MAX_PAGES) break;

    for (const row of batch) {
      if (!row || typeof row.id !== 'string' || row.id <= cursor) throw new RecordsStoreError('upstream');
      rows.push(row);
      cursor = row.id;
    }
  }

  throw new RecordsStoreError('upstream');
}

export function loadCashAnalysisRows(session: string | undefined, branch: RecordsBranch | null, minDate: string) {
  return readAllRows<AnalysisCash>(session, '/cierres', {
    select: 'id,branch,fecha,efectivo,tarjetas,transferencias,total_ventas',
    estado: 'eq.registrada',
    fecha: `gte.${minDate}`,
    ...(branch ? { branch: `eq.${branch}` } : {}),
  });
}

export function loadMermaAnalysisRows(session: string | undefined, branch: RecordsBranch | null, minDate: string, productionReader = false) {
  return readAllRows<AnalysisMerma>(session, '/mermas', {
    select: 'id,branch,producto,tipo,monto,fecha',
    estado: 'eq.registrada',
    fecha: `gte.${minDate}`,
    ...(branch ? { branch: `eq.${branch}` } : {}),
  }, productionReader);
}

export async function loadAnalysisRows(
  session: string | undefined,
  branch: RecordsBranch | null,
  minDate: string,
  productionReader = false,
): Promise<{ invoices: AnalysisInvoice[]; transfers: AnalysisTransfer[] }> {
  const [invoices, transfers] = await Promise.all([
    readAllRows<AnalysisInvoice>(session, '/facturas', {
      select: 'id,branch,fecha_emision,tipo,proveedor,total_factura,medio_pago,subtipo',
      estado: 'eq.registrada',
      fecha_emision: `gte.${minDate}`,
      ...(branch ? { branch: `eq.${branch}` } : {}),
    }, productionReader),
    readAllRows<AnalysisTransfer>(session, '/traspasos', {
      select: 'id,origen,destino,fecha_imputacion,monto,factura_id',
      estado: 'eq.confirmado',
      fecha_imputacion: `gte.${minDate}`,
      ...(branch ? { or: `(origen.eq.${branch},destino.eq.${branch})` } : {}),
    }, productionReader),
  ]);

  return { invoices, transfers };
}
