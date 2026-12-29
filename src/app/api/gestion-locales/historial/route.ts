import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth-api';
import { getRecordsAreaActor, resolveRecordsBranch } from '@/lib/gestion-locales/authorization';
import { historyActions, historyModules, historyStates, HISTORY_PAGE_SIZE, type HistoryEvent } from '@/lib/gestion-locales/history-contract';
import { isCalendarDate } from '@/lib/gestion-locales/invoice-input';
import { recordsReply as reply, recordsUuid } from '@/lib/gestion-locales/records-api';
import { openRecordsRelay, RecordsStoreError } from '@/lib/gestion-locales/records-staging';
import { SESSION_COOKIE } from '@/lib/session-cookies';

export const runtime = 'nodejs';

const forbidden = () => reply({ message: 'Tu perfil no tiene acceso a este historial.' }, 403);
const invalid = () => reply({ message: 'Revisa los filtros del historial.' }, 400);
const columns = 'id,modulo,registroId:registro_id,sucursal:branch,destino,accion:event_type,actor,motivo:reason,estado,referencia,anterior,actual,fechaHora:created_at';

export async function GET(req: NextRequest) {
  const auth = await requireAuth(req);
  if (auth instanceof NextResponse) return auth;
  const user = getRecordsAreaActor(auth.user);
  if (!user) return forbidden();

  const params = req.nextUrl.searchParams;
  const scope = resolveRecordsBranch(user, params.get('sucursal') ?? undefined);
  if (!scope.ok) return scope.reason === 'outside-scope' ? forbidden() : invalid();

  const modulo = params.get('modulo');
  const registro = params.get('registro');
  const estado = params.get('estado');
  const accion = params.get('accion');
  const actor = params.get('actor')?.trim();
  const desde = params.get('desde');
  const hasta = params.get('hasta');
  const page = params.get('pagina') ?? '1';

  if ((modulo === 'periodos' || modulo === 'gastos-fijos') && user.role !== 'admin') return forbidden();
  if ((modulo !== null && !Object.hasOwn(historyModules, modulo))
    || (registro !== null && !recordsUuid.test(registro))
    || (estado !== null && !Object.hasOwn(historyStates, estado))
    || (accion !== null && !Object.hasOwn(historyActions, accion))
    || (actor && ([...actor].length > 100 || /[\p{Cc}]/u.test(actor)))
    || (desde !== null && !isCalendarDate(desde)) || (hasta !== null && !isCalendarDate(hasta))
    || (desde && hasta && desde > hasta) || !/^[1-9][0-9]{0,6}$/u.test(page)) return invalid();

  const query = new URLSearchParams({
    select: columns, order: 'created_at.desc,modulo.asc,id.desc',
    limit: String(HISTORY_PAGE_SIZE + 1), offset: String((Number(page) - 1) * HISTORY_PAGE_SIZE),
  });
  if (scope.branch) query.set('or', `(branch.eq.${scope.branch},destino.eq.${scope.branch})`);
  if (modulo) query.set('modulo', 'eq.' + modulo);
  if (registro) query.set('registro_id', 'eq.' + registro.toLowerCase());
  if (estado) query.set('estado', 'eq.' + estado);
  if (accion) query.set('event_type', 'eq.' + accion);
  if (actor) query.set('actor', 'eq.' + actor);
  if (desde && hasta) query.set('and', `(fecha.gte.${desde},fecha.lte.${hasta})`);
  else if (desde) query.set('fecha', 'gte.' + desde);
  else if (hasta) query.set('fecha', 'lte.' + hasta);

  try {
    const { readRows } = await openRecordsRelay(req.cookies.get(SESSION_COOKIE)?.value, '/historial');
    const rows = await readRows<HistoryEvent>('', query);
    return reply({ eventos: rows.slice(0, HISTORY_PAGE_SIZE), ...(rows.length > HISTORY_PAGE_SIZE ? { hayMas: true } : {}) });
  } catch (error) {
    if (error instanceof RecordsStoreError) {
      if (error.code === 'unauthorized') return reply({ message: 'Vuelve a iniciar sesión.' }, 401);
      if (error.code === 'forbidden') return forbidden();
      if (error.code === 'unavailable') return reply({ message: 'El historial está disponible en la vista local de staging.' }, 503);
    }
    return reply({ message: 'No se pudo cargar el historial. Vuelve a intentarlo.' }, 502);
  }
}
