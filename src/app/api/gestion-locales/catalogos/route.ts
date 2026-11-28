import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth-api';
import { getRecordsActor } from '@/lib/gestion-locales/authorization';
import { validarCatalogoNombre, validarResolucion, validarValorCatalogo } from '@/lib/gestion-locales/catalogo-input';
import { CatalogoStoreError, openCatalogoStore } from '@/lib/gestion-locales/catalogo-store';
import { readRecordsFields, recordsReply as reply } from '@/lib/gestion-locales/records-api';
import { SESSION_COOKIE } from '@/lib/session-cookies';

export const runtime = 'nodejs';

function invalid() {
  return reply({ message: 'Revisa los datos del catálogo.' }, 400);
}

/** Distingue el duplicado real de cualquier otro fallo. Dar «ya existe» ante
 *  un relay caído manda a buscar al lugar equivocado. */
function failure(error: unknown, fallback: string) {
  const code = error instanceof CatalogoStoreError ? error.code : null;
  if (code === 'duplicate') return reply({ message: 'Esa entrada ya existe en el catálogo.' }, 409);
  if (code === 'unavailable') {
    return reply({ message: 'El catálogo está disponible en la vista local conectada a staging.' }, 503);
  }
  return reply({ message: fallback }, 503);
}

function store(req: NextRequest) {
  return openCatalogoStore(req.cookies.get(SESSION_COOKIE)?.value);
}

export async function GET(req: NextRequest) {
  const auth = await requireAuth(req);
  if (auth instanceof NextResponse) return auth;
  if (!getRecordsActor(auth.user)) return reply({ message: 'No tienes acceso al catálogo.' }, 403);

  const catalogo = validarCatalogoNombre(req.nextUrl.searchParams.get('catalogo'));
  if (!catalogo) return invalid();
  try {
    return reply({ entradas: await (await store(req)).list(catalogo) });
  } catch (error) {
    return failure(error, 'No se pudo cargar el catálogo.');
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAuth(req);
  if (auth instanceof NextResponse) return auth;
  if (!getRecordsActor(auth.user)) return reply({ message: 'No tienes acceso al catálogo.' }, 403);

  const body = await readRecordsFields(req, 'Revisa los datos del catálogo.');
  if (body instanceof NextResponse) return body;
  const catalogo = validarCatalogoNombre(body.catalogo);
  if (!catalogo) return invalid();
  const valor = validarValorCatalogo(catalogo, body.valor);
  if (!valor) return invalid();

  try {
    await (await store(req)).create(catalogo, valor);
    return reply({ ok: true }, 201);
  } catch (error) {
    return failure(error, 'No se pudo crear la entrada.');
  }
}

export async function PATCH(req: NextRequest) {
  const auth = await requireAuth(req);
  if (auth instanceof NextResponse) return auth;
  const actor = getRecordsActor(auth.user);
  if (!actor) return reply({ message: 'No tienes acceso al catálogo.' }, 403);
  if (actor.role !== 'admin') return reply({ message: 'Solo un administrador resuelve el catálogo.' }, 403);

  const body = await readRecordsFields(req, 'Revisa los datos del catálogo.');
  if (body instanceof NextResponse) return body;
  const resolucion = validarResolucion(body);
  if (!resolucion) return invalid();

  try {
    await (await store(req)).resolve(resolucion);
    return reply({ ok: true });
  } catch (error) {
    return failure(error, 'No se pudo resolver la entrada.');
  }
}
