import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth-api';
import { getRecordsAreaActor } from '@/lib/gestion-locales/authorization';
import { validarAsignacionTipo, validarCatalogoNombre, validarResolucion, validarValorCatalogo } from '@/lib/gestion-locales/catalogo-input';
import { buscarEquivalente } from '@/lib/gestion-locales/catalogo-equivalencia';
import { productosDelTipo } from '@/lib/gestion-locales/catalogo-pertenencia';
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
  if (!getRecordsAreaActor(auth.user)) return reply({ message: 'No tienes acceso al catálogo.' }, 403);

  const catalogo = validarCatalogoNombre(req.nextUrl.searchParams.get('catalogo'));
  if (!catalogo) return invalid();
  try {
    const abierto = await store(req);
    const entradas = await abierto.list(catalogo);
    // Al cargar una merma de Verdura no tiene sentido ofrecer QUEQUE. El
    // filtro vive acá y no en el cliente para que el selector no tenga que
    // conocer el catálogo de tipos.
    const tipo = req.nextUrl.searchParams.get('tipo');
    if (catalogo === 'producto_merma' && tipo) {
      return reply({ entradas: productosDelTipo(entradas, await abierto.list('tipo_merma'), tipo) });
    }
    return reply({ entradas });
  } catch (error) {
    return failure(error, 'No se pudo cargar el catálogo.');
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAuth(req);
  if (auth instanceof NextResponse) return auth;
  if (!getRecordsAreaActor(auth.user)) return reply({ message: 'No tienes acceso al catálogo.' }, 403);

  const body = await readRecordsFields(req, 'Revisa los datos del catálogo.');
  if (body instanceof NextResponse) return body;
  const catalogo = validarCatalogoNombre(body.catalogo);
  if (!catalogo) return invalid();
  const valor = validarValorCatalogo(catalogo, body.valor);
  if (!valor) return invalid();

  try {
    const abierto = await store(req);
    // El índice único solo protege contra mayúsculas y espacios. Acá se frena
    // además la tilde y el plural, que es como nacieron los duplicados que
    // hubo que fusionar después. No puede ser una restricción de la tabla:
    // las variantes ya fusionadas conviven con su canónica a propósito.
    const equivalente = buscarEquivalente(await abierto.list(catalogo), valor);
    if (equivalente) {
      return reply({ message: `Ya existe como «${equivalente.valor}». Elegí esa opción de la lista.` }, 409);
    }
    await abierto.create(catalogo, valor);
    return reply({ ok: true }, 201);
  } catch (error) {
    return failure(error, 'No se pudo crear la entrada.');
  }
}

export async function PATCH(req: NextRequest) {
  const auth = await requireAuth(req);
  if (auth instanceof NextResponse) return auth;
  const actor = getRecordsAreaActor(auth.user);
  if (!actor) return reply({ message: 'No tienes acceso al catálogo.' }, 403);
  if (actor.role !== 'admin') return reply({ message: 'Solo un administrador resuelve el catálogo.' }, 403);

  const body = await readRecordsFields(req, 'Revisa los datos del catálogo.');
  if (body instanceof NextResponse) return body;

  // Dos operaciones distintas sobre la misma entrada: resolver su estado o
  // asignarle el tipo al que pertenece. Se distinguen por los campos.
  if ('perteneceA' in (body as Record<string, unknown>)) {
    const asignacion = validarAsignacionTipo(body);
    if (!asignacion) return invalid();
    try {
      await (await store(req)).assignType(asignacion);
      return reply({ ok: true });
    } catch (error) {
      return failure(error, 'No se pudo asignar el tipo.');
    }
  }

  const resolucion = validarResolucion(body);
  if (!resolucion) return invalid();

  try {
    await (await store(req)).resolve(resolucion);
    return reply({ ok: true });
  } catch (error) {
    return failure(error, 'No se pudo resolver la entrada.');
  }
}
