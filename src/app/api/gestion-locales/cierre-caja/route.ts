import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth-api';
import { hoyISOChile } from '@/lib/date-utils';
import { getRecordsActor, resolveRecordsBranch } from '@/lib/gestion-locales/authorization';
import { CASH_FIRST_DATE, CASH_PAGE_SIZE, CASH_RESPONSIBLE_MAX } from '@/lib/gestion-locales/cash-contract';
import { openCashStore } from '@/lib/gestion-locales/cash-store';
import { isCalendarDate } from '@/lib/gestion-locales/invoice-input';
import { readRecordsFields, recordsReply as reply, recordsUuid } from '@/lib/gestion-locales/records-api';
import { RecordsStoreError } from '@/lib/gestion-locales/records-staging';
import { SESSION_COOKIE } from '@/lib/session-cookies';

export const runtime = 'nodejs';

const forbidden = () => reply({ message: 'Tu perfil no tiene acceso a esta sucursal.' }, 403);
const invalid = (message = 'Revisa los datos del cierre.') => reply({ message }, 400);

function storeFailure(error: unknown) {
  const fallback = 'No se pudo confirmar la operación. Vuelve a intentarlo.';
  if (error instanceof RecordsStoreError) {
    if (error.code === 'forbidden') return forbidden();
    if (error.code === 'unauthorized') return reply({ message: 'Vuelve a iniciar sesión.' }, 401);
    if (error.code === 'invalid_input') return invalid();
    if (error.code === 'duplicate') return reply({
      code: error.code, message: 'Ya existe un cierre para esa sucursal y fecha o este envío ya se usó. Revisa el listado.',
    }, 409);
    if (error.code === 'period_closed') return reply({
      code: error.code, message: 'El período está cerrado. Se requiere reabrirlo para registrar un cierre nuevo.',
    }, 409);
    if (error.code === 'unavailable') return reply({ message: 'El registro de Cierre de Caja está disponible en la vista local de staging.' }, 503);
  }
  return reply({ message: fallback }, 502);
}

function isPesoAmount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export async function GET(req: NextRequest) {
  const auth = await requireAuth(req);
  if (auth instanceof NextResponse) return auth;
  const actor = getRecordsActor(auth.user);
  if (!actor) return forbidden();
  const params = req.nextUrl.searchParams;
  const scope = resolveRecordsBranch(actor, params.get('sucursal') ?? undefined);
  if (!scope.ok) return scope.reason === 'outside-scope' ? forbidden() : invalid('Selecciona una sucursal válida.');
  const month = params.get('mes');
  const page = params.get('pagina') ?? '1';
  if ((month !== null && !isCalendarDate(month + '-01')) || !/^[1-9][0-9]{0,6}$/.test(page)) {
    return invalid('Revisa el mes o la página de la consulta.');
  }
  try {
    const store = await openCashStore(req.cookies.get(SESSION_COOKIE)?.value);
    const rows = await store.list(scope.branch, month, Number(page));
    return reply({ cierres: rows.slice(0, CASH_PAGE_SIZE), ...(rows.length > CASH_PAGE_SIZE ? { hayMas: true } : {}) });
  } catch (error) {
    return storeFailure(error);
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAuth(req);
  if (auth instanceof NextResponse) return auth;
  const actor = getRecordsActor(auth.user);
  if (!actor) return forbidden();
  const body = await readRecordsFields(req, 'Revisa los datos del cierre.');
  if (body instanceof NextResponse) return body;
  const scope = resolveRecordsBranch(actor, body.sucursal);
  if (!scope.ok && scope.reason === 'outside-scope') return forbidden();
  if (!scope.ok || !scope.branch) return reply({ message: 'Elige una sucursal.', errors: { sucursal: 'Elige una sucursal.' } }, 400);
  const { requestId, fecha, efectivo, tarjetas, transferencias } = body;
  if (typeof requestId !== 'string' || !recordsUuid.test(requestId)) return invalid('El envío no tiene un identificador válido.');
  const responsable = typeof body.responsable === 'string' ? body.responsable.trim() : '';
  const errors: Record<string, string> = {};
  const validDate = isCalendarDate(fecha) && fecha >= CASH_FIRST_DATE && fecha <= hoyISOChile();
  if (!validDate) errors.fecha = 'Ingresa una fecha desde 2020 hasta hoy.';
  if (!responsable || [...responsable].length > CASH_RESPONSIBLE_MAX) {
    errors.responsable = `Ingresa un responsable de hasta ${CASH_RESPONSIBLE_MAX} caracteres.`;
  }
  const amounts = { efectivo, tarjetas, transferencias };
  for (const [field, value] of Object.entries(amounts)) {
    if (!isPesoAmount(value)) errors[field] = 'Ingresa un importe entero de cero pesos o más.';
  }
  if (!validDate || !isPesoAmount(efectivo) || !isPesoAmount(tarjetas) || !isPesoAmount(transferencias)
    || Object.keys(errors).length > 0) {
    return reply({ message: 'Revisa los campos indicados.', errors }, 400);
  }
  if (!Number.isSafeInteger(efectivo + tarjetas + transferencias)) return invalid('El total supera el monto permitido.');
  try {
    const store = await openCashStore(req.cookies.get(SESSION_COOKIE)?.value);
    const id = await store.insert({ sucursal: scope.branch, requestId, fecha, responsable, efectivo, tarjetas, transferencias });
    return reply({ id }, 201);
  } catch (error) {
    return storeFailure(error);
  }
}
