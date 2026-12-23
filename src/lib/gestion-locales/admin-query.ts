import { ADMIN_MODULES, ADMIN_PAGE_SIZE, type AdminModule } from './admin-contract';
import { normalizeBranch } from './authorization';
import type { RecordsBranch } from './invoice-contract';
import { invoiceListQuery, literalSubstringFilter, parseInvoiceFilters, type InvoiceFilters } from './invoice-filters';
import { INVOICE_TEXT_LIMITS } from './invoice-input';
import { MERMA_PRODUCT_MAX, MERMA_TYPE_MAX } from './merma-contract';
import { recordsUuid } from './records-api';

export const reviewModules = ['cierre-caja', 'facturas', 'merma'] as const;
export type ReviewModule = typeof reviewModules[number];
export type ReviewCursor = { time: string; modulo: ReviewModule; id: string };
export type ReviewQuery = {
  vista: 'por-revisar';
  modulo?: ReviewModule;
  branch: RecordsBranch | null;
  desde: string | null;
  hasta: string | null;
  cursor: ReviewCursor | null;
};
export type TableQuery = {
  vista: AdminModule;
  page: number;
  branch: RecordsBranch | null;
  estado: string | null;
  invoice: InvoiceFilters;
  tipo: string | null;
  producto: string | null;
  origen: RecordsBranch | null;
  destino: RecordsBranch | null;
  /** Solo facturas: 'si' = consolidadas contra el banco, 'no' = pendientes. */
  consolidacion: 'si' | 'no' | null;
  cheque: string | null;
};

const plainStates = ['registrada', 'anulada'];
const transferStates = ['pendiente', 'confirmado', 'observado', 'cancelado'];
const moduleFields = {
  facturas: ['campoFecha', 'proveedor', 'numero', 'monto', 'consolidacion', 'cheque'],
  'cierre-caja': [],
  merma: ['tipo', 'producto'],
  traspasos: ['origen', 'destino'],
} satisfies Record<AdminModule, string[]>;

export function canonicalReviewTime(value: string) {
  const match = value.match(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?(Z|[+-]\d{2}:\d{2})$/u);
  if (!match || !Number.isFinite(Date.parse(value))) return null;
  // Date conserva el huso y el segundo, pero descarta los microsegundos.
  const second = new Date(value).toISOString().slice(0, 19);
  if (second.startsWith('0000') || second.startsWith('+') || second.startsWith('-')) return null;
  return second + '.' + (match[2] ?? '').padEnd(6, '0') + 'Z';
}

function parseCursor(raw: string) {
  const [time, requestedModule, id, ...extra] = raw.split('|');
  const modulo = reviewModules.find((item) => item === requestedModule);
  if (extra.length || !modulo || !recordsUuid.test(id) || canonicalReviewTime(time) !== time) return null;
  return { time, modulo, id };
}

function validText(value: string | null, limit: number) {
  return value === null || ([...value].length <= limit && !/\p{Cc}/u.test(value));
}

export function parseAdminQuery(params: URLSearchParams): ReviewQuery | TableQuery | null {
  const requestedView = params.get('vista') ?? 'por-revisar';
  const vista = requestedView === 'por-revisar' ? requestedView : ADMIN_MODULES.find((item) => item === requestedView);
  if (!vista) return null;
  const fields = ['vista', 'sucursal', 'desde', 'hasta', ...(vista === 'por-revisar'
    ? ['modulo', 'cursor'] : ['pagina', 'estado', ...moduleFields[vista]])];
  for (const [key] of params) if (!fields.includes(key) || params.getAll(key).length > 1) return null;

  const readBranch = (field: string) => params.has(field) ? normalizeBranch(params.get(field)) : null;
  const branch = readBranch('sucursal');
  if (branch === undefined) return null;
  // El panel puede buscar también folios históricos con espacios y signos.
  const sharedFilters = new URLSearchParams(params);
  sharedFilters.delete('numero');
  const invoice = parseInvoiceFilters(sharedFilters);
  if (!invoice) return null;
  const numero = params.get('numero')?.trim() || null;
  if (!validText(numero, INVOICE_TEXT_LIMITS.numeroFactura)) return null;
  if (vista === 'por-revisar') {
    const requestedModule = params.get('modulo');
    const modulo = reviewModules.find((item) => item === requestedModule);
    if (requestedModule !== null && !modulo) return null;
    const rawCursor = params.get('cursor');
    const cursor = rawCursor === null ? null : parseCursor(rawCursor);
    if (rawCursor !== null && (!cursor || (modulo && cursor.modulo !== modulo))) return null;
    const { desde, hasta } = invoice;
    // Los límites horarios exclusivos necesitan que sus días vecinos
    // también tengan un año válido de cuatro cifras.
    if ([desde, hasta].some((date) => date === '0001-01-01' || date === '9999-12-31')) return null;
    return { vista, modulo, branch, desde, hasta, cursor };
  }

  const rawPage = params.get('pagina') ?? '1';
  const estado = params.get('estado');
  const states = vista === 'traspasos' ? transferStates : plainStates;
  if (!/^[1-9][0-9]{0,6}$/u.test(rawPage) || (estado !== null && !states.includes(estado))) return null;
  const tipo = params.get('tipo')?.trim() || null;
  const producto = params.get('producto')?.trim() || null;
  const consolidacion = params.get('consolidacion');
  if (consolidacion !== null && consolidacion !== 'si' && consolidacion !== 'no') return null;
  const cheque = params.get('cheque')?.trim() || null;
  if (!validText(cheque, INVOICE_TEXT_LIMITS.numeroCheque)) return null;
  const origen = readBranch('origen');
  const destino = readBranch('destino');
  if (!validText(tipo, MERMA_TYPE_MAX) || !validText(producto, MERMA_PRODUCT_MAX)
    || origen === undefined || destino === undefined) return null;
  return { vista, branch, page: Number(rawPage), estado, invoice: { ...invoice, numero }, tipo, producto, origen, destino, consolidacion, cheque };
}

const dayFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Santiago', year: 'numeric', month: '2-digit', day: '2-digit',
});
const dayLength = 86_400_000;

/** Primer instante del día civil (o del siguiente). La medianoche chilena
 *  puede saltar una hora y un límite exclusivo incluye los microsegundos. */
function dayBoundary(date: string, after: boolean) {
  const midnight = Date.parse(date + 'T00:00:00Z');
  const target = Number(date.replaceAll('-', ''));
  let low = midnight - dayLength;
  let high = midnight + dayLength * 2;
  while (high > low) {
    const middle = Math.floor((low + high) / 2);
    const parts = dayFormatter.formatToParts(middle).filter((part) => part.type !== 'literal');
    const value = (name: string) => Number(parts.find((part) => part.type === name)?.value);
    const day = value('year') * 10000 + value('month') * 100 + value('day');
    if (day < target || (after && day === target)) low = middle + 1;
    else high = middle;
  }
  return new Date(low).toISOString();
}

export function reviewListQuery(query: ReviewQuery, module: ReviewModule, select: string) {
  const params = new URLSearchParams({
    select, order: 'updated_at.asc,id.asc', limit: String(ADMIN_PAGE_SIZE + 1), solicitud: 'not.is.null',
  });
  if (query.branch) params.set('branch', 'eq.' + query.branch);
  if (query.desde) params.append('updated_at', 'gte.' + dayBoundary(query.desde, false));
  if (query.hasta) params.append('updated_at', 'lt.' + dayBoundary(query.hasta, true));
  const { cursor } = query;
  if (cursor?.modulo === module) {
    params.set('or', '(updated_at.gt.' + cursor.time + ',and(updated_at.eq.' + cursor.time + ',id.gt.' + cursor.id + '))');
  } else if (cursor) {
    params.append('updated_at', (module < cursor.modulo ? 'gt.' : 'gte.') + cursor.time);
  }
  return params;
}

export function adminTableQuery(query: TableQuery, select: string) {
  const { vista, branch, page, invoice, estado } = query;
  const dateColumn = vista === 'traspasos' ? 'fecha_imputacion' : 'fecha';
  const params = vista === 'facturas'
    ? invoiceListQuery(branch, 1, false, false, { ...invoice, numero: null })
    : new URLSearchParams({ order: dateColumn + '.desc,id.desc' });
  params.set('select', select);
  params.set('limit', String(ADMIN_PAGE_SIZE + 1));
  params.set('offset', String((page - 1) * ADMIN_PAGE_SIZE));
  if (estado) params.set('estado', 'eq.' + estado);
  if (vista === 'facturas') {
    if (invoice.numero) params.set('numero_factura', literalSubstringFilter(invoice.numero));
    if (query.cheque) params.set('numero_cheque', literalSubstringFilter(query.cheque));
    if (query.consolidacion) params.set('consolidada_en', query.consolidacion === 'si' ? 'not.is.null' : 'is.null');
  }
  if (vista !== 'facturas') {
    if (invoice.desde) params.append(dateColumn, 'gte.' + invoice.desde);
    if (invoice.hasta) params.append(dateColumn, 'lte.' + invoice.hasta);
    if (vista !== 'traspasos' && branch) params.set('branch', 'eq.' + branch);
  }
  if (vista === 'traspasos') {
    if (branch) params.set('or', '(origen.eq.' + branch + ',destino.eq.' + branch + ')');
    if (query.origen) params.set('origen', 'eq.' + query.origen);
    if (query.destino) params.set('destino', 'eq.' + query.destino);
  }
  if (vista === 'merma') {
    if (query.tipo) params.set('tipo', literalSubstringFilter(query.tipo));
    if (query.producto) params.set('producto', literalSubstringFilter(query.producto));
  }
  return params;
}
