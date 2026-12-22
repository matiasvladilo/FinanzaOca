import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth-api';
import { hoyISOChile } from '@/lib/date-utils';
import { getRecordsAreaActor, resolveRecordsBranch } from '@/lib/gestion-locales/authorization';
import {
  CASH_ACTIONS, CASH_FIRST_DATE, CASH_PAGE_SIZE, CASH_REASON_MAX, type CashFields, type CashInput,
} from '@/lib/gestion-locales/cash-contract';
import { openCashStore } from '@/lib/gestion-locales/cash-store';
import { isCalendarDate } from '@/lib/gestion-locales/invoice-input';
import { readRecordsFields, recordsReply as reply, recordsUuid } from '@/lib/gestion-locales/records-api';
import { RecordsStoreError } from '@/lib/gestion-locales/records-staging';
import { SESSION_COOKIE } from '@/lib/session-cookies';

export const runtime = 'nodejs';

const forbidden = () => reply({ message: 'Tu perfil no tiene acceso a esta acción o sucursal.' }, 403);
const invalid = (message = 'Revisa los datos del cierre.') => reply({ message }, 400);

function storeFailure(error: unknown) {
  const fallback = 'No se pudo confirmar la operación. Vuelve a intentarlo.';
  if (error instanceof RecordsStoreError) {
    if (error.code === 'forbidden') return forbidden();
    if (error.code === 'unauthorized') return reply({ message: 'Vuelve a iniciar sesión.' }, 401);
    if (error.code === 'invalid_input') return invalid();
    if (error.code === 'not_found') return reply({ message: 'No se encontró el cierre.' }, 404);
    if (error.code === 'stale' || error.code === 'invalid_state') return reply({
      code: error.code, message: 'El cierre cambió. Actualiza el listado e intenta de nuevo.',
    }, 409);
    if (error.code === 'duplicate') return reply({
      code: error.code, message: 'Ya existe un cierre para esa sucursal y fecha o este envío ya se usó. Revisa el listado.',
    }, 409);
    if (error.code === 'period_closed') return reply({
      code: error.code, message: 'El período está cerrado. Se requiere reabrirlo para guardar el cambio.',
    }, 409);
    if (error.code === 'unavailable') return reply({ message: 'El registro de Cierre de Caja está disponible en la vista local de staging.' }, 503);
  }
  return reply({ message: fallback }, 502);
}

function isPesoAmount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function validateFields(body: Record<string, unknown>) {
  const { fecha, efectivo, tarjetas, transferencias } = body;
  const errors: Record<string, string> = {};
  const validDate = isCalendarDate(fecha) && fecha >= CASH_FIRST_DATE && fecha <= hoyISOChile();
  if (!validDate) errors.fecha = 'Ingresa una fecha desde 2020 hasta hoy.';
  const amounts = { efectivo, tarjetas, transferencias };
  for (const [field, value] of Object.entries(amounts)) {
    if (!isPesoAmount(value)) errors[field] = 'Ingresa un importe entero de cero pesos o más.';
  }
  if (!validDate || !isPesoAmount(efectivo) || !isPesoAmount(tarjetas) || !isPesoAmount(transferencias)
    || Object.keys(errors).length > 0) {
    return { ok: false, error: { message: 'Revisa los campos indicados.', errors } } as const;
  }
  if (!Number.isSafeInteger(efectivo + tarjetas + transferencias)) {
    return { ok: false, error: { message: 'El total supera el monto permitido.' } } as const;
  }
  return { ok: true, fields: { fecha, efectivo, tarjetas, transferencias } } as const;
}

export async function GET(req: NextRequest) {
  const auth = await requireAuth(req);
  if (auth instanceof NextResponse) return auth;
  const actor = getRecordsAreaActor(auth.user);
  if (!actor) return forbidden();
  const params = req.nextUrl.searchParams;
  const scope = resolveRecordsBranch(actor, params.get('sucursal') ?? undefined);
  if (!scope.ok) return scope.reason === 'outside-scope' ? forbidden() : invalid('Selecciona una sucursal válida.');
  const month = params.get('mes');
  const page = params.get('pagina') ?? '1';
  // La bandeja recorre todas las sucursales y meses, así que acompañarla de
  // `mes` o `sucursal` describe una consulta que no existe: se rechaza en vez
  // de ignorar el filtro en silencio.
  const pending = params.get('porRevisar');
  if ((month !== null && !isCalendarDate(month + '-01')) || !/^[1-9][0-9]{0,6}$/.test(page)
    || (pending !== null && (pending !== '1' || month !== null || params.get('sucursal') !== null))) {
    return invalid('Revisa el mes o la página de la consulta.');
  }
  // Inverso a la bandeja de traspasos: ahí revisa el local y acá el admin,
  // porque un local solicita la corrección pero nunca la resuelve.
  if (pending && actor.role !== 'admin') return forbidden();
  try {
    const store = await openCashStore(req.cookies.get(SESSION_COOKIE)?.value);
    const rows = pending
      ? await store.list(null, null, Number(page), true)
      : await store.list(scope.branch, month, Number(page));
    return reply({ cierres: rows.slice(0, CASH_PAGE_SIZE), ...(rows.length > CASH_PAGE_SIZE ? { hayMas: true } : {}) });
  } catch (error) {
    return storeFailure(error);
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAuth(req);
  if (auth instanceof NextResponse) return auth;
  const actor = getRecordsAreaActor(auth.user);
  if (!actor) return forbidden();
  const body = await readRecordsFields(req, 'Revisa los datos del cierre.');
  if (body instanceof NextResponse) return body;
  const scope = resolveRecordsBranch(actor, body.sucursal);
  if (!scope.ok && scope.reason === 'outside-scope') return forbidden();
  if (!scope.ok || !scope.branch) return reply({ message: 'Elige una sucursal.', errors: { sucursal: 'Elige una sucursal.' } }, 400);
  const { requestId } = body;
  if (typeof requestId !== 'string' || !recordsUuid.test(requestId)) return invalid('El envío no tiene un identificador válido.');
  const validated = validateFields(body);
  if (!validated.ok) return reply(validated.error, 400);
  try {
    const store = await openCashStore(req.cookies.get(SESSION_COOKIE)?.value);
    // El formulario dejó de pedirlo: siempre lo escribe la misma persona. Se
    // toma de la sesión y no del cuerpo, para que nadie atribuya un cierre a
    // otra persona enviando el campo a mano.
    const id = await store.insert({
      ...validated.fields, responsable: actor.username, sucursal: scope.branch, requestId,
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
  const scope = resolveRecordsBranch(actor, body.sucursal);
  if (!scope.ok) return scope.reason === 'outside-scope' ? forbidden() : invalid('Selecciona una sucursal válida.');

  const { id, revision } = body;
  const accion = CASH_ACTIONS.find((option) => option === body.accion);
  if (!accion || typeof id !== 'string' || !recordsUuid.test(id)
    || typeof revision !== 'number' || !Number.isInteger(revision) || revision < 1 || revision >= 2_147_483_647) {
    return invalid('Revisa los datos de la acción.');
  }
  const requestAction = accion === 'solicitar_correccion' || accion === 'solicitar_anulacion';
  if ((actor.role === 'local') !== requestAction) return forbidden();
  const motivo = typeof body.motivo === 'string' ? body.motivo.trim() : '';
  if (!motivo || [...motivo].length > CASH_REASON_MAX) {
    const message = `Ingresa un motivo de hasta ${CASH_REASON_MAX} caracteres.`;
    return reply({ message, errors: { motivo: message } }, 400);
  }
  let input: CashInput | null = null;
  if (accion === 'corregir') {
    const validated = validateFields(body);
    if (!validated.ok) return reply(validated.error, 400);
    input = validated.fields;
  }

  try {
    const store = await openCashStore(req.cookies.get(SESSION_COOKIE)?.value);
    let cambios: CashFields | null = null;
    if (input) {
      // Una corrección cambia montos y fecha, no a quién se atribuye el cierre.
      // Corregir es acción de administración, así que poner su usuario borraría
      // el responsable del local que lo registró: se relee y se reenvía igual.
      const current = await store.find(id, scope.branch);
      if (!current) return reply({ message: 'No se encontró el cierre.' }, 404);
      cambios = { ...input, responsable: current.responsable };
    }
    await store.applyAction({ id, sucursal: scope.branch, revision, accion, motivo, cambios });
    return reply({ ok: true });
  } catch (error) {
    return storeFailure(error);
  }
}
