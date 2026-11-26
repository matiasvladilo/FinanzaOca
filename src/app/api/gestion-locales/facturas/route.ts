import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth-api';
import { getRecordsActor, resolveRecordsBranch } from '@/lib/gestion-locales/authorization';
import { validateInvoiceInput } from '@/lib/gestion-locales/invoice-input';
import { InvoiceStoreError, openInvoiceStore } from '@/lib/gestion-locales/invoice-store';
import { SESSION_COOKIE } from '@/lib/session-cookies';

export const runtime = 'nodejs';
const MAX_BODY_BYTES = 24 * 1024;

function reply(body: object, status = 200) {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
}

function forbidden() {
  return reply({ message: 'No tienes acceso a las facturas de esa sucursal.' }, 403);
}

function storeFailure(error: unknown) {
  if (error instanceof InvoiceStoreError) {
    if (error.code === 'unauthorized') return reply({ message: 'Vuelve a iniciar sesión.' }, 401);
    if (error.code === 'forbidden') return forbidden();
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

async function readInvoiceBody(req: NextRequest): Promise<{ value: unknown; tooLarge?: false } | { tooLarge: true }> {
  if (Number(req.headers.get('content-length')) > MAX_BODY_BYTES) return { tooLarge: true };
  if (!req.body) return { value: null };

  const reader = req.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0;
  let text = '';
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > MAX_BODY_BYTES) {
        void reader.cancel().catch(() => {});
        return { tooLarge: true };
      }
      text += decoder.decode(chunk.value, { stream: true });
    }
    return { value: JSON.parse(text + decoder.decode()) };
  } catch {
    return { value: null };
  } finally {
    reader.releaseLock();
  }
}

export async function GET(req: NextRequest) {
  const auth = await requireAuth(req);
  if (auth instanceof NextResponse) return auth;
  const actor = getRecordsActor(auth.user);
  if (!actor) return forbidden();

  const branch = resolveRecordsBranch(actor, req.nextUrl.searchParams.get('sucursal') ?? undefined);
  if (!branch.ok) return branch.reason === 'outside-scope'
    ? forbidden() : reply({ message: 'Selecciona una sucursal válida.' }, 400);

  try {
    const store = await openInvoiceStore(req.cookies.get(SESSION_COOKIE)?.value);
    return reply({ facturas: await store.list(branch.branch) });
  } catch (error) {
    return storeFailure(error);
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAuth(req);
  if (auth instanceof NextResponse) return auth;
  const actor = getRecordsActor(auth.user);
  if (!actor) return forbidden();

  if (req.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') {
    return reply({ message: 'Envía los datos en formato JSON.' }, 415);
  }
  const decoded = await readInvoiceBody(req);
  if (decoded.tooLarge) {
    return reply({ message: 'Los datos de la factura exceden el tamaño permitido.' }, 413);
  }
  const body = decoded.value;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return reply({ message: 'Revisa los datos de la factura.' }, 400);
  }
  const { sucursal, requestId } = body as Record<string, unknown>;
  const branch = resolveRecordsBranch(actor, sucursal);
  if (!branch.ok && branch.reason === 'outside-scope') return forbidden();
  if (!branch.ok || !branch.branch) {
    return reply({ message: 'Selecciona la sucursal de la factura.', errors: { sucursal: 'Selecciona una sucursal válida.' } }, 400);
  }
  const draft = validateInvoiceInput(body);
  if (!draft.ok) return reply({ message: 'Revisa los datos de la factura.', errors: draft.errors }, 400);
  if (typeof requestId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)) {
    return reply({ message: 'El envío no tiene un identificador válido. Vuelve a intentarlo.' }, 400);
  }

  try {
    const store = await openInvoiceStore(req.cookies.get(SESSION_COOKIE)?.value);
    return reply({ factura: await store.insert(branch.branch, requestId, draft.invoice) }, 201);
  } catch (error) {
    return storeFailure(error);
  }
}
