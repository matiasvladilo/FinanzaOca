import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth-api';
import { SESSION_COOKIE } from '@/lib/session-cookies';
import { getRecordsAreaActor } from '@/lib/gestion-locales/authorization';
import { parseAdminQuery } from '@/lib/gestion-locales/admin-query';
import { listAdminRecords, listAdminReview } from '@/lib/gestion-locales/admin-store';
import { recordsReply as reply } from '@/lib/gestion-locales/records-api';
import { RecordsStoreError } from '@/lib/gestion-locales/records-staging';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  const auth = await requireAuth(req);
  if (auth instanceof NextResponse) return auth;
  if (getRecordsAreaActor(auth.user)?.role !== 'admin') {
    return reply({ message: 'Solo un administrador puede acceder al panel de registros.' }, 403);
  }
  const query = parseAdminQuery(req.nextUrl.searchParams);
  if (!query) return reply({ message: 'Revisa los filtros del panel.' }, 400);

  try {
    const session = req.cookies.get(SESSION_COOKIE)?.value;
    const result = query.vista === 'por-revisar'
      ? await listAdminReview(session, query)
      : await listAdminRecords(session, query);
    return reply(result);
  } catch (error) {
    if (error instanceof RecordsStoreError) {
      if (error.code === 'unauthorized') return reply({ message: 'Vuelve a iniciar sesión.' }, 401);
      if (error.code === 'forbidden') return reply({ message: 'No tienes acceso a estos registros.' }, 403);
      if (error.code === 'unavailable') {
        return reply({ message: 'El panel está disponible en la vista local conectada a staging.' }, 503);
      }
    }
    return reply({ message: 'No se pudo cargar el panel. Vuelve a intentar.' }, 502);
  }
}
