import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth-api';
import { getRecordsAreaActor, resolveRecordsBranch } from '@/lib/gestion-locales/authorization';
import {
  INVOICE_ADMIN_ACTIONS, INVOICE_EVENT_PAGE_SIZE, INVOICE_PAGE_SIZE, INVOICE_REQUEST_ACTIONS, MAX_INVOICE_REASON,
} from '@/lib/gestion-locales/invoice-contract';
import { parseInvoiceFilters } from '@/lib/gestion-locales/invoice-filters';
import { isCalendarDate, validateInvoiceInput, type InvoiceDraft } from '@/lib/gestion-locales/invoice-input';
import { InvoiceStoreError, openInvoiceStore } from '@/lib/gestion-locales/invoice-store';
import { readRecordsFields, recordsReply as reply, recordsUuid as uuid } from '@/lib/gestion-locales/records-api';
import { SESSION_COOKIE } from '@/lib/session-cookies';

export const runtime = 'nodejs';
function forbidden() {
  return reply({ message: 'No tienes acceso a las facturas de esa sucursal.' }, 403);
}

function missingInvoice() {
  return reply({ message: 'No se encontró la factura.' }, 404);
}

function storeFailure(error: unknown) {
  if (error instanceof InvoiceStoreError) {
    if (error.code === 'unauthorized') return reply({ message: 'Vuelve a iniciar sesión.' }, 401);
    if (error.code === 'forbidden') return forbidden();
    if (error.code === 'not_found') return missingInvoice();
    if (error.code === 'invoice_capacity') return reply({
      message: 'Los traspasos vinculados reservan parte del importe de esta factura. Revisa su saldo y estado.',
      code: error.code,
    }, 409);
    if (error.code === 'invalid_input') return reply({ message: 'Revisa los datos enviados.' }, 400);
    if (error.code === 'period_closed') return reply({
      message: 'El período está cerrado. Verifica el mes de emisión y la autorización correspondiente.',
      code: error.code,
    }, 409);
    if (error.code === 'stale' || error.code === 'invalid_state') return reply({
      message: 'La factura o el período cambió. Actualiza la vista e intenta de nuevo.',
      code: error.code,
    }, 409);
    if (error.code === 'duplicate') return reply({
      message: 'Ya existe una factura con ese folio o el envío ya fue registrado. Revisa el listado.',
      code: 'duplicate',
    }, 409);
    if (error.code === 'unavailable') return reply({
      message: 'Facturas está disponible en la vista local conectada a staging.',
    }, 503);
  }
  return reply({ message: 'No pudimos conectar con Facturas. Intenta de nuevo.' }, 502);
}

export async function GET(req: NextRequest) {
  const auth = await requireAuth(req);
  if (auth instanceof NextResponse) return auth;
  const actor = getRecordsAreaActor(auth.user);
  if (!actor) return forbidden();

  const params = req.nextUrl.searchParams;
  const invoiceId = params.get('factura');
  const periodList = params.get('periodos');
  const pending = params.get('pendientes');
  const page = params.get('pagina') ?? '1';
  if ((invoiceId !== null && !uuid.test(invoiceId)) || (periodList !== null && (periodList !== '1' || invoiceId !== null))
    || !/^[1-9][0-9]{0,6}$/.test(page) || (pending !== null && (pending !== '1' || invoiceId !== null || periodList !== null))) {
    return reply({ message: 'Revisa los filtros de la consulta.' }, 400);
  }
  if (periodList && actor.role !== 'admin') return reply({ message: 'Solo un administrador puede consultar los períodos.' }, 403);
  const branch = resolveRecordsBranch(actor, params.get('sucursal') ?? undefined);
  if (!branch.ok) return branch.reason === 'outside-scope'
    ? forbidden() : reply({ message: 'Selecciona una sucursal válida.' }, 400);
  const filters = parseInvoiceFilters(params);
  if (!filters) return reply({ message: 'Revisa los filtros de la consulta.' }, 400);

  try {
    const store = await openInvoiceStore(req.cookies.get(SESSION_COOKIE)?.value);
    if (periodList) return reply({ periodos: await store.periods() });
    if (invoiceId) {
      const eventos = await store.events(branch.branch, invoiceId, Number(page));
      if (!eventos.length && page === '1') return missingInvoice();
      return reply({ eventos: eventos.slice(0, INVOICE_EVENT_PAGE_SIZE), ...(eventos.length > INVOICE_EVENT_PAGE_SIZE ? { hayMas: true } : {}) });
    }
    const facturas = await store.list(branch.branch, Number(page), pending === '1', false, filters);
    return reply({ facturas: facturas.slice(0, INVOICE_PAGE_SIZE), ...(facturas.length > INVOICE_PAGE_SIZE ? { hayMas: true } : {}) });
  } catch (error) {
    return storeFailure(error);
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAuth(req);
  if (auth instanceof NextResponse) return auth;
  const actor = getRecordsAreaActor(auth.user);
  if (!actor) return forbidden();

  const body = await readRecordsFields(req, 'Revisa los datos de la factura.');
  if (body instanceof NextResponse) return body;
  const { sucursal, requestId } = body;
  const branch = resolveRecordsBranch(actor, sucursal);
  if (!branch.ok && branch.reason === 'outside-scope') return forbidden();
  if (!branch.ok || !branch.branch) {
    return reply({ message: 'Selecciona la sucursal de la factura.', errors: { sucursal: 'Selecciona una sucursal válida.' } }, 400);
  }
  const draft = validateInvoiceInput(body);
  if (!draft.ok) return reply({ message: 'Revisa los datos de la factura.', errors: draft.errors }, 400);
  if (typeof requestId !== 'string' || !uuid.test(requestId)) {
    return reply({ message: 'El envío no tiene un identificador válido. Vuelve a intentarlo.' }, 400);
  }

  try {
    const store = await openInvoiceStore(req.cookies.get(SESSION_COOKIE)?.value);
    return reply({ factura: await store.insert(branch.branch, requestId, draft.invoice) }, 201);
  } catch (error) {
    return storeFailure(error);
  }
}

export async function PATCH(req: NextRequest) {
  const auth = await requireAuth(req);
  if (auth instanceof NextResponse) return auth;
  const actor = getRecordsAreaActor(auth.user);
  if (!actor) return forbidden();
  const body = await readRecordsFields(req, 'Revisa los datos de la factura.');
  if (body instanceof NextResponse) return body;
  const reason = typeof body.motivo === 'string' ? body.motivo.trim() : '';
  if (!reason || [...reason].length > MAX_INVOICE_REASON) {
    return reply({ message: `Ingresa un motivo de hasta ${MAX_INVOICE_REASON} caracteres.` }, 400);
  }
  const session = req.cookies.get(SESSION_COOKIE)?.value;

  try {
    if ('periodo' in body) {
      if (actor.role !== 'admin') return reply({ message: 'Solo un administrador puede cambiar los períodos.' }, 403);
      const { periodo, cerrado } = body;
      if (!isCalendarDate(periodo) || !periodo.endsWith('-01') || typeof cerrado !== 'boolean') {
        return reply({ message: 'Selecciona un mes y el estado del período.' }, 400);
      }
      const store = await openInvoiceStore(session);
      await store.changePeriod(periodo, cerrado, reason);
      return reply({ ok: true });
    }

    const { facturaId, sucursal, revision, autorizarPeriodo, cambios } = body;
    const action = [...INVOICE_REQUEST_ACTIONS, ...INVOICE_ADMIN_ACTIONS].find((option) => option === body.accion);
    if (!action || typeof facturaId !== 'string' || !uuid.test(facturaId)
      || typeof revision !== 'number' || !Number.isInteger(revision) || revision < 1 || revision >= 2_147_483_647
      || (autorizarPeriodo !== undefined && typeof autorizarPeriodo !== 'boolean')) {
      return reply({ message: 'Revisa los datos de la acción solicitada.' }, 400);
    }
    const requestAction = action === 'solicitar_correccion' || action === 'solicitar_anulacion';
    if ((actor.role === 'local') !== requestAction || (actor.role === 'local' && autorizarPeriodo)) {
      return reply({ message: 'Tu perfil no tiene permiso para realizar esta acción.' }, 403);
    }
    const branch = resolveRecordsBranch(actor, sucursal);
    if (!branch.ok && branch.reason === 'outside-scope') return forbidden();
    if (!branch.ok || !branch.branch) return reply({ message: 'Selecciona la sucursal de la factura.' }, 400);
    let changes: InvoiceDraft | null = null;
    if (action === 'corregir') {
      const validated = validateInvoiceInput(cambios);
      if (!validated.ok) return reply({ message: 'Revisa los datos de la corrección.', errors: validated.errors }, 400);
      changes = validated.invoice;
    }
    const store = await openInvoiceStore(session);
    await store.applyAction({
      branch: branch.branch, invoiceId: facturaId, revision, action, reason, overridePeriod: autorizarPeriodo === true, changes,
    });
    return reply({ ok: true });
  } catch (error) {
    return storeFailure(error);
  }
}
