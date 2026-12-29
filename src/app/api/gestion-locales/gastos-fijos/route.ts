// src/app/api/gestion-locales/gastos-fijos/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth-api';
import { getRecordsAreaActor } from '@/lib/gestion-locales/authorization';
import {
  esDestinoGastoFijo, GASTO_FIJO_ACTIONS, GASTO_FIJO_MOTIVO_MAX, GASTO_FIJO_PAGE_SIZE, parsePeriodo,
  type GastoFijoCambios,
} from '@/lib/gestion-locales/gasto-fijo-contract';
import { validarCargaMes, validarCorreccion, validarFiltrosGastoFijo } from '@/lib/gestion-locales/gasto-fijo-input';
import { openGastoFijoStore } from '@/lib/gestion-locales/gasto-fijo-store';
import { readRecordsFields, recordsReply as reply, recordsUuid as uuid } from '@/lib/gestion-locales/records-api';
import { RecordsStoreError } from '@/lib/gestion-locales/records-staging';
import { SESSION_COOKIE } from '@/lib/session-cookies';

export const runtime = 'nodejs';

const forbidden = () => reply({ message: 'Solo un administrador puede gestionar los gastos fijos.' }, 403);
const invalid = (message = 'Revisa los filtros de la consulta.') => reply({ message }, 400);

function failure(error: unknown) {
  if (error instanceof RecordsStoreError) {
    if (error.code === 'unauthorized') return reply({ message: 'Vuelve a iniciar sesión.' }, 401);
    if (error.code === 'forbidden') return forbidden();
    if (error.code === 'not_found') return reply({ message: 'No se encontró el gasto.' }, 404);
    if (error.code === 'invalid_input') return reply({ message: 'Revisa los datos enviados.' }, 400);
    if (error.code === 'stale' || error.code === 'invalid_state') {
      return reply({ message: 'El gasto cambió. Actualiza la vista e intenta de nuevo.', code: error.code }, 409);
    }
    if (error.code === 'duplicate') {
      return reply({ message: 'Este envío ya se registró con otros datos. Revisa el listado.', code: 'duplicate' }, 409);
    }
    if (error.code === 'unavailable') {
      return reply({ message: 'Gastos fijos está disponible en la vista local conectada a staging.' }, 503);
    }
  }
  return reply({ message: 'No pudimos conectar con Gastos fijos. Intenta de nuevo.' }, 502);
}

async function admin(req: NextRequest) {
  const auth = await requireAuth(req);
  if (auth instanceof NextResponse) return auth;
  return getRecordsAreaActor(auth.user)?.role === 'admin' ? null : forbidden();
}

export async function GET(req: NextRequest) {
  const denied = await admin(req);
  if (denied) return denied;
  const params = req.nextUrl.searchParams;
  const session = req.cookies.get(SESSION_COOKIE)?.value;
  try {
    if (params.has('mes')) {
      const periodo = parsePeriodo(params.get('mes'));
      const destino = params.get('destino');
      if (!periodo || !esDestinoGastoFijo(destino) || [...params.keys()].length !== 2) return invalid();
      return reply({ gastos: await (await openGastoFijoStore(session)).mes(destino, periodo) });
    }
    if (params.has('registro')) {
      const registro = params.get('registro');
      if (!registro || !uuid.test(registro) || [...params.keys()].length !== 1) return invalid();
      return reply({ eventos: await (await openGastoFijoStore(session)).eventos(registro.toLowerCase()) });
    }
    const filtros = validarFiltrosGastoFijo(params);
    if (!filtros) return invalid();
    const store = await openGastoFijoStore(session);
    const [gastos, resumen] = await Promise.all([store.list(filtros), store.resumen(filtros)]);
    return reply({
      gastos: gastos.slice(0, GASTO_FIJO_PAGE_SIZE), resumen,
      ...(gastos.length > GASTO_FIJO_PAGE_SIZE ? { hayMas: true } : {}),
    });
  } catch (error) {
    return failure(error);
  }
}

export async function POST(req: NextRequest) {
  const denied = await admin(req);
  if (denied) return denied;
  const body = await readRecordsFields(req, 'Revisa los gastos del mes.');
  if (body instanceof NextResponse) return body;
  const validated = validarCargaMes(body);
  if (!validated.ok) return reply({ message: 'Revisa los gastos del mes.', errors: validated.errors }, 400);
  try {
    const guardados = await (await openGastoFijoStore(req.cookies.get(SESSION_COOKIE)?.value)).guardar(validated.carga);
    return reply({ guardados }, 201);
  } catch (error) {
    return failure(error);
  }
}

export async function PATCH(req: NextRequest) {
  const denied = await admin(req);
  if (denied) return denied;
  const body = await readRecordsFields(req, 'Revisa los datos de la acción.');
  if (body instanceof NextResponse) return body;
  const motivo = typeof body.motivo === 'string' ? body.motivo.trim() : '';
  if (!motivo || [...motivo].length > GASTO_FIJO_MOTIVO_MAX) {
    return invalid(`Ingresa un motivo de hasta ${GASTO_FIJO_MOTIVO_MAX} caracteres.`);
  }
  const accion = GASTO_FIJO_ACTIONS.find((a) => a === body.accion);
  const { id, revision } = body;
  if (!accion || typeof id !== 'string' || !uuid.test(id)
    || typeof revision !== 'number' || !Number.isInteger(revision) || revision < 1 || revision >= 2_147_483_647) {
    return invalid('Revisa los datos de la acción.');
  }
  let cambios: GastoFijoCambios | null = null;
  if (accion === 'corregir') {
    const v = validarCorreccion(body.cambios);
    if (!v.ok) return reply({ message: 'Revisa los datos de la corrección.', errors: v.errors }, 400);
    cambios = v.cambios;
  }
  try {
    await (await openGastoFijoStore(req.cookies.get(SESSION_COOKIE)?.value)).accion({ id, revision, accion, motivo, cambios });
    return reply({ ok: true });
  } catch (error) {
    return failure(error);
  }
}
