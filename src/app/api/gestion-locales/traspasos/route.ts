import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth-api';
import { getRecordsAreaActor, normalizeBranch, resolveRecordsBranch } from '@/lib/gestion-locales/authorization';
import { INVOICE_EVENT_PAGE_SIZE, INVOICE_PAGE_SIZE } from '@/lib/gestion-locales/invoice-contract';
import { parseInvoiceFilters } from '@/lib/gestion-locales/invoice-filters';
import { isCalendarDate } from '@/lib/gestion-locales/invoice-input';
import { readRecordsFields, recordsReply as reply, recordsUuid as uuid } from '@/lib/gestion-locales/records-api';
import { RecordsStoreError } from '@/lib/gestion-locales/records-staging';
import { MAX_TRANSFER_OBSERVATION, MAX_TRANSFER_REASON, TRANSFER_ACTIONS, TRANSFER_PAGE_SIZE } from '@/lib/gestion-locales/transfer-contract';
import { openTransferStore } from '@/lib/gestion-locales/transfer-store';
import { SESSION_COOKIE } from '@/lib/session-cookies';

export const runtime = 'nodejs';

const forbidden = () => reply({ message: 'Tu perfil no tiene acceso a esa acción o sucursal.' }, 403);
const missing = () => reply({ message: 'No se encontró el traspaso.' }, 404);
const invalid = (message = 'Revisa los datos del traspaso.') => reply({ message }, 400);

const storeMessages = {
  unavailable: [503, 'Traspasos está disponible en la vista local conectada a staging.'],
  upstream: [502, 'No pudimos conectar con Traspasos. Intenta de nuevo.'],
  duplicate: [409, 'El envío ya fue registrado. Revisa el listado.'],
  unauthorized: [401, 'Vuelve a iniciar sesión.'],
  forbidden: [403, 'Tu perfil no tiene acceso a esa acción o sucursal.'],
  not_found: [404, 'No se encontró el traspaso o la factura vinculada.'],
  stale: [409, 'El traspaso cambió. Actualiza el listado e intenta de nuevo.'],
  invalid_state: [409, 'El estado del traspaso cambió. Revisa las acciones disponibles.'],
  invoice_capacity: [409, 'El traspaso excede el saldo disponible o la factura dejó de estar disponible.'],
  period_closed: [409, 'La fecha de imputación está en un período cerrado. Se requiere autorización administrativa.'],
  invalid_input: [400, 'Revisa los datos enviados.'],
} as const;

function storeFailure(error: unknown) {
  if (error instanceof RecordsStoreError) {
    const [status, message] = storeMessages[error.code];
    return reply({ message, code: error.code }, status);
  }
  return reply({ message: storeMessages.upstream[1] }, 502);
}

function pageRows<T>(resource: string, rows: T[], size: number) {
  return reply({ [resource]: rows.slice(0, size), ...(rows.length > size ? { hayMas: true } : {}) });
}

export async function GET(req: NextRequest) {
  const auth = await requireAuth(req);
  if (auth instanceof NextResponse) return auth;
  const actor = getRecordsAreaActor(auth.user);
  if (!actor) return forbidden();

  const params = req.nextUrl.searchParams;
  const pageParam = params.get('pagina') ?? '1';
  const invoiceBranch = params.get('facturasOrigen');
  const linkedInvoiceId = params.get('facturaDe');
  const pending = params.get('porAceptar');
  const id = params.get('traspaso');
  const month = params.get('ajustesMes');
  const monthDate = month === null ? null : month + '-01';
  if (!/^[1-9][0-9]{0,6}$/.test(pageParam) || (id !== null && (!uuid.test(id) || invoiceBranch !== null || month !== null))
    || (monthDate !== null && (!isCalendarDate(monthDate) || invoiceBranch !== null))
    || (linkedInvoiceId !== null && (!uuid.test(linkedInvoiceId) || id !== null || invoiceBranch !== null || month !== null))
    || (pending !== null && (pending !== '1' || id !== null || linkedInvoiceId !== null || invoiceBranch !== null || month !== null))) {
    return invalid('Revisa los filtros de la consulta.');
  }
  const page = Number(pageParam);
  const branch = resolveRecordsBranch(actor, invoiceBranch ?? params.get('sucursal') ?? undefined);
  if (!branch.ok) return branch.reason === 'outside-scope' ? forbidden() : invalid('Selecciona una sucursal válida.');
  if (pending && actor.role !== 'local') return forbidden();
  const number = invoiceBranch === null ? null : params.get('numero');
  const invoiceFilters = number === null ? null : parseInvoiceFilters(new URLSearchParams({ numero: number }));
  if (number !== null && !invoiceFilters) return invalid('Revisa el número de factura.');
  try {
    const store = await openTransferStore(req.cookies.get(SESSION_COOKIE)?.value);
    if (pending && actor.role === 'local') {
      return pageRows('traspasos', await store.list(actor.branch, page, true), TRANSFER_PAGE_SIZE);
    }
    if (linkedInvoiceId) {
      const factura = await store.linkedInvoice(linkedInvoiceId);
      return factura ? reply({ facturaVinculada: [factura] }) : missing();
    }
    if (monthDate) {
      const rows = await store.adjustments(monthDate, branch.branch);
      let neto = BigInt(0);
      const ajustes = rows.map((row) => {
        const net = BigInt(row.recibidos) - BigInt(row.enviados);
        neto += net;
        return { ...row, neto: String(net) };
      });
      return reply({ periodo: month, ajustes, neto: String(neto) });
    }
    if (invoiceBranch !== null && branch.branch) {
      return pageRows('facturas', await store.invoiceOptions(branch.branch, page, invoiceFilters), INVOICE_PAGE_SIZE);
    }
    if (id) {
      const events = await store.events(id, branch.branch, page);
      return !events.length && page === 1 ? missing() : pageRows('eventos', events, INVOICE_EVENT_PAGE_SIZE);
    }
    return pageRows('traspasos', await store.list(branch.branch, page), TRANSFER_PAGE_SIZE);
  } catch (error) {
    return storeFailure(error);
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAuth(req);
  if (auth instanceof NextResponse) return auth;
  const actor = getRecordsAreaActor(auth.user);
  if (!actor) return forbidden();
  const body = await readRecordsFields(req, 'Revisa los datos del traspaso.');
  if (body instanceof NextResponse) return body;
  const { origen, destino, requestId, tipo, monto, fechaImputacion, facturaId, observacion } = body;
  const source = resolveRecordsBranch(actor, origen);
  if (!source.ok && source.reason === 'outside-scope') return forbidden();
  const target = normalizeBranch(destino);
  if (!source.ok || !source.branch || !target || target === source.branch) return invalid('Elige sucursales distintas de origen y destino.');
  const note = typeof observacion === 'string' ? observacion.trim() : '';
  const validInvoice = typeof facturaId === 'string' && uuid.test(facturaId);
  if (tipo !== 'factura' && tipo !== 'interno') return invalid('Selecciona el tipo de traspaso.');
  if ((tipo === 'factura' && !validInvoice) || (tipo === 'interno' && facturaId != null)) {
    return invalid('Selecciona una factura de gasto del local de origen cuando corresponda.');
  }
  if ((observacion != null && typeof observacion !== 'string') || [...note].length > MAX_TRANSFER_OBSERVATION || (tipo === 'interno' && !note)) {
    return invalid(`Ingresa una observación de hasta ${MAX_TRANSFER_OBSERVATION} caracteres.`);
  }
  if (typeof requestId !== 'string' || !uuid.test(requestId) || !isCalendarDate(fechaImputacion)
    || typeof monto !== 'number' || !Number.isSafeInteger(monto) || monto <= 0) return invalid();
  try {
    const store = await openTransferStore(req.cookies.get(SESSION_COOKIE)?.value);
    const id = await store.insert({
      requestId, tipo, origen: source.branch, destino: target, monto, fechaImputacion,
      facturaId: validInvoice ? facturaId : null, observacion: note || null,
    });
    return reply({ id }, 201);
  } catch (error) {
    return storeFailure(error);
  }
}

export async function PATCH(req: NextRequest) {
  const auth = await requireAuth(req);
  if (auth instanceof NextResponse) return auth;
  const actor = getRecordsAreaActor(auth.user);
  if (!actor) return forbidden();
  const body = await readRecordsFields(req, 'Revisa los datos de la acción.');
  if (body instanceof NextResponse) return body;
  const { traspasoId, revision, autorizarPeriodo, motivo } = body;
  const action = TRANSFER_ACTIONS.find((option) => option === body.accion);
  const reason = typeof motivo === 'string' ? motivo.trim() : '';
  if (!reason || [...reason].length > MAX_TRANSFER_REASON) return invalid(`Ingresa un motivo de hasta ${MAX_TRANSFER_REASON} caracteres.`);
  if (!action || typeof traspasoId !== 'string' || !uuid.test(traspasoId)
    || typeof revision !== 'number' || !Number.isInteger(revision) || revision < 1 || revision >= 2_147_483_647
    || (autorizarPeriodo !== undefined && typeof autorizarPeriodo !== 'boolean')) return invalid();
  if ((action === 'confirmar' && actor.role !== 'local')
    || (actor.role === 'local' && (action === 'cancelar' || autorizarPeriodo))) return forbidden();
  try {
    const store = await openTransferStore(req.cookies.get(SESSION_COOKIE)?.value);
    const transfer = await store.get(traspasoId, actor.role === 'local' ? actor.branch : null);
    if (!transfer) return missing();
    if (actor.role === 'local') {
      const participant = actor.branch === transfer.origen || actor.branch === transfer.destino;
      if (!participant || (action === 'confirmar' && actor.branch !== transfer.destino)
        || (action === 'reactivar' && actor.branch !== transfer.origen)) return forbidden();
    }
    await store.applyAction(traspasoId, revision, action, reason, autorizarPeriodo === true);
    return reply({ ok: true });
  } catch (error) {
    if (action === 'confirmar' && error instanceof RecordsStoreError && error.code === 'period_closed') {
      return reply({ message: 'Pide a administración que reabra el período antes de confirmar el traspaso.', code: error.code }, 409);
    }
    return storeFailure(error);
  }
}
