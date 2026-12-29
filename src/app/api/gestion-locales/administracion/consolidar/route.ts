import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth-api';
import { getRecordsAreaActor, normalizeBranch } from '@/lib/gestion-locales/authorization';
import { consolidateInvoice } from '@/lib/gestion-locales/admin-store';
import { readRecordsFields, recordsReply as reply, recordsUuid } from '@/lib/gestion-locales/records-api';
import { RecordsStoreError } from '@/lib/gestion-locales/records-staging';
import { SESSION_COOKIE } from '@/lib/session-cookies';

export const runtime = 'nodejs';

/** Marca o desmarca la consolidación bancaria de una factura. */
export async function POST(req: NextRequest) {
  const auth = await requireAuth(req);
  if (auth instanceof NextResponse) return auth;
  if (getRecordsAreaActor(auth.user)?.role !== 'admin') {
    return reply({ message: 'Solo un administrador puede consolidar facturas.' }, 403);
  }
  const body = await readRecordsFields(req, 'Revisa la factura a consolidar.');
  if (body instanceof NextResponse) return body;
  const { id, sucursal, consolidada } = body;
  const branch = normalizeBranch(sucursal);
  if (typeof id !== 'string' || !recordsUuid.test(id) || !branch || typeof consolidada !== 'boolean') {
    return reply({ message: 'Revisa la factura a consolidar.' }, 400);
  }

  try {
    await consolidateInvoice(req.cookies.get(SESSION_COOKIE)?.value, id, branch, consolidada);
    return reply({ consolidada });
  } catch (error) {
    if (error instanceof RecordsStoreError) {
      if (error.code === 'unauthorized') return reply({ message: 'Vuelve a iniciar sesión.' }, 401);
      if (error.code === 'forbidden') return reply({ message: 'No tienes acceso a esta factura.' }, 403);
      if (error.code === 'not_found') return reply({ message: 'No se encontró la factura.' }, 404);
      if (error.code === 'unavailable') {
        return reply({ message: 'El panel está disponible en la vista local conectada a staging.' }, 503);
      }
    }
    return reply({ message: 'No se pudo guardar la consolidación. Vuelve a intentar.' }, 502);
  }
}
