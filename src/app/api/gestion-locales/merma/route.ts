import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth-api';
import { hoyISOChile } from '@/lib/date-utils';
import { getRecordsAreaActor, resolveRecordsBranch } from '@/lib/gestion-locales/authorization';
import { isCalendarDate } from '@/lib/gestion-locales/invoice-input';
import {
  MERMA_ACTIONS, MERMA_FIRST_DATE, MERMA_PAGE_SIZE, MERMA_PRODUCT_MAX, MERMA_REASON_MAX, MERMA_TYPE_MAX, type MermaFields,
} from '@/lib/gestion-locales/merma-contract';
import { openMermaStore } from '@/lib/gestion-locales/merma-store';
import { readRecordsFields, recordsReply as reply, recordsUuid } from '@/lib/gestion-locales/records-api';
import { RecordsStoreError } from '@/lib/gestion-locales/records-staging';
import { SESSION_COOKIE } from '@/lib/session-cookies';

export const runtime = 'nodejs';

const noAccess = 'Tu perfil no tiene acceso a esa acción o sucursal.';
const invalidData = 'Revisa los datos de la merma.';
const forbidden = () => reply({ message: noAccess }, 403);

const storeMessages = {
  unauthorized: [401, 'Vuelve a iniciar sesión.'],
  forbidden: [403, noAccess],
  invalid_input: [400, invalidData],
  not_found: [404, 'No se encontró la merma.'],
  duplicate: [409, 'Este envío ya se usó. Revisa el listado.'],
  stale: [409, 'La merma cambió. Actualiza el listado e intenta de nuevo.'],
  invalid_state: [409, 'El estado de la merma cambió. Revisa las acciones disponibles.'],
  period_closed: [409, 'El período está cerrado. Se requiere reabrirlo para guardar el cambio.'],
  unavailable: [503, 'Merma está disponible en la vista local conectada a staging.'],
  upstream: [502, 'No se pudo confirmar la operación. Vuelve a intentarlo.'],
} as const;

function storeFailure(error: unknown) {
  if (error instanceof RecordsStoreError && error.code !== 'invoice_capacity') {
    const [status, message] = storeMessages[error.code];
    return reply({ message, code: error.code }, status);
  }
  return reply({ message: storeMessages.upstream[1] }, 502);
}

function validateFields(body: Record<string, unknown>) {
  const { monto, fecha } = body;
  const producto = typeof body.producto === 'string' ? body.producto.trim() : '';
  const tipo = typeof body.tipo === 'string' ? body.tipo.trim() : '';
  const errors: Record<string, string> = {};
  const validDate = isCalendarDate(fecha) && fecha >= MERMA_FIRST_DATE && fecha <= hoyISOChile();
  const validAmount = typeof monto === 'number' && Number.isSafeInteger(monto) && monto > 0;

  if (!producto || [...producto].length > MERMA_PRODUCT_MAX) {
    errors.producto = `Ingresa un producto o descripción de hasta ${MERMA_PRODUCT_MAX} caracteres.`;
  }
  if (!tipo || [...tipo].length > MERMA_TYPE_MAX) errors.tipo = `Ingresa un tipo de hasta ${MERMA_TYPE_MAX} caracteres.`;
  if (!validDate) errors.fecha = 'Ingresa una fecha desde 2020 hasta hoy.';
  if (!validAmount) errors.monto = 'Ingresa un importe entero mayor a cero.';
  if (!validDate || !validAmount || Object.keys(errors).length > 0) return { ok: false, errors } as const;
  return { ok: true, fields: { producto, tipo, monto, fecha } } as const;
}

export async function GET(req: NextRequest) {
  const auth = await requireAuth(req);
  if (auth instanceof NextResponse) return auth;
  const actor = getRecordsAreaActor(auth.user);
  if (!actor) return forbidden();
  const params = req.nextUrl.searchParams;
  const scope = resolveRecordsBranch(actor, params.get('sucursal') ?? undefined);
  if (!scope.ok) {
    return scope.reason === 'outside-scope' ? forbidden() : reply({ message: 'Selecciona una sucursal válida.' }, 400);
  }
  const month = params.get('mes');
  const page = params.get('pagina') ?? '1';
  if ((month !== null && !isCalendarDate(month + '-01')) || !/^[1-9][0-9]{0,6}$/.test(page)) {
    return reply({ message: 'Revisa el mes o la página de la consulta.' }, 400);
  }
  try {
    const store = await openMermaStore(req.cookies.get(SESSION_COOKIE)?.value);
    const rows = await store.list(scope.branch, month, Number(page));
    return reply({ mermas: rows.slice(0, MERMA_PAGE_SIZE), ...(rows.length > MERMA_PAGE_SIZE ? { hayMas: true } : {}) });
  } catch (error) {
    return storeFailure(error);
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAuth(req);
  if (auth instanceof NextResponse) return auth;
  const actor = getRecordsAreaActor(auth.user);
  if (!actor) return forbidden();
  const body = await readRecordsFields(req, invalidData);
  if (body instanceof NextResponse) return body;
  const scope = resolveRecordsBranch(actor, body.sucursal);
  if (!scope.ok && scope.reason === 'outside-scope') return forbidden();
  if (!scope.ok || !scope.branch) {
    return reply({ message: 'Elige una sucursal.', errors: { sucursal: 'Elige una sucursal.' } }, 400);
  }
  const { requestId } = body;
  if (typeof requestId !== 'string' || !recordsUuid.test(requestId)) {
    return reply({ message: 'El envío no tiene un identificador válido.' }, 400);
  }
  const validated = validateFields(body);
  if (!validated.ok) return reply({ message: invalidData, errors: validated.errors }, 400);

  try {
    const store = await openMermaStore(req.cookies.get(SESSION_COOKIE)?.value);
    const id = await store.insert({ ...validated.fields, requestId, sucursal: scope.branch });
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
  const scope = resolveRecordsBranch(actor, body.sucursal);
  if (!scope.ok) {
    return scope.reason === 'outside-scope' ? forbidden() : reply({ message: 'Selecciona una sucursal válida.' }, 400);
  }
  const { id, revision } = body;
  const accion = MERMA_ACTIONS.find((option) => option === body.accion);
  if (!accion || typeof id !== 'string' || !recordsUuid.test(id)
    || typeof revision !== 'number' || !Number.isInteger(revision) || revision < 1 || revision >= 2_147_483_647) {
    return reply({ message: 'Revisa los datos de la acción.' }, 400);
  }
  const requestAction = accion === 'solicitar_correccion' || accion === 'solicitar_anulacion';
  if ((actor.role === 'local') !== requestAction) return forbidden();
  const motivo = typeof body.motivo === 'string' ? body.motivo.trim() : '';
  if (!motivo || [...motivo].length > MERMA_REASON_MAX) {
    const message = `Ingresa un motivo de hasta ${MERMA_REASON_MAX} caracteres.`;
    return reply({ message, errors: { motivo: message } }, 400);
  }
  let cambios: MermaFields | null = null;
  if (accion === 'corregir') {
    const validated = validateFields(body);
    if (!validated.ok) return reply({ message: 'Revisa los datos de la corrección.', errors: validated.errors }, 400);
    cambios = validated.fields;
  }

  try {
    const store = await openMermaStore(req.cookies.get(SESSION_COOKIE)?.value);
    await store.applyAction({ id, sucursal: scope.branch, revision, accion, motivo, cambios });
    return reply({ ok: true });
  } catch (error) {
    return storeFailure(error);
  }
}
