import { NextRequest, NextResponse } from 'next/server';
import { SESSION_COOKIE, SESSION_UI_COOKIE } from '@/lib/session-cookies';
import { verifySession } from '@/lib/session';
import { INVOICE_API_PATH } from '@/lib/gestion-locales/invoice-contract';
import { TRANSFER_API_PATH } from '@/lib/gestion-locales/transfer-contract';
import { CASH_API_PATH } from '@/lib/gestion-locales/cash-contract';
import { HISTORY_API_PATH } from '@/lib/gestion-locales/history-contract';
import { CATALOGO_API_PATH } from '@/lib/gestion-locales/catalogo-contract';
import { MERMA_API_PATH } from '@/lib/gestion-locales/merma-contract';
import { ADMIN_API_PATH, ADMIN_CONSOLIDATE_PATH } from '@/lib/gestion-locales/admin-contract';
import { GASTO_FIJO_API_PATH } from '@/lib/gestion-locales/gasto-fijo-contract';
import { AREAS_PATH, canChooseArea, financePath, isRecordsPath } from '@/lib/area-navigation';

const PUBLIC_PATHS = [
  '/login',
  '/api/auth/login',
  '/api/auth/logout',
  // Automatización de informes (Netlify Scheduled Functions → llamadas
  // servidor-a-servidor, sin cookie de sesión). Cada una valida su propio
  // secreto (CRON_SECRET vía query param o header x-cron-secret) adentro
  // del route handler, así que dejarlas pasar acá no las deja abiertas.
  '/api/informes/cron',
  '/api/informes/generate',
  '/api/informes/send-email',
  '/api/informes/ai-analysis',
];
const RECORD_APIS = new Set([
  INVOICE_API_PATH, TRANSFER_API_PATH, CASH_API_PATH, HISTORY_API_PATH, MERMA_API_PATH, CATALOGO_API_PATH, ADMIN_API_PATH,
  ADMIN_CONSOLIDATE_PATH, GASTO_FIJO_API_PATH,
]);

/** Redirige a /login limpiando las dos cookies de sesión. */
function toLogin(req: NextRequest) {
  const res = NextResponse.redirect(new URL('/login', req.url));
  res.cookies.set(SESSION_COOKIE, '', { maxAge: 0, path: '/' });
  res.cookies.set(SESSION_UI_COOKIE, '', { maxAge: 0, path: '/' });
  return res;
}

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;

  // El handler verifica la sesión y devuelve errores JSON en lugar de redirecciones.
  if (RECORD_APIS.has(pathname)) return NextResponse.next();

  // Permitir rutas públicas
  if (PUBLIC_PATHS.some(p => pathname.startsWith(p))) {
    return NextResponse.next();
  }

  // La sesión se resuelve verificando la firma: una cookie editada a mano no
  // pasa de acá. Vencida también cae, porque la caducidad va firmada dentro.
  const user = await verifySession(req.cookies.get(SESSION_COOKIE)?.value);
  if (!user) return toLogin(req);

  if (pathname === AREAS_PATH || isRecordsPath(pathname)) {
    return canChooseArea(user)
      ? NextResponse.next()
      : NextResponse.redirect(new URL(financePath(user.role), req.url));
  }

  // En análisis, el rol 'local' conserva /ventas y sus APIs.
  if (user.role === 'local') {
    const isAllowed =
      pathname.startsWith('/ventas') ||
      pathname.startsWith('/api/ventas') ||
      pathname.startsWith('/api/cierre-caja') ||
      pathname.startsWith('/api/presupuesto');
    if (!isAllowed) {
      return NextResponse.redirect(new URL('/ventas', req.url));
    }
  }

  // Rol 'produccion': solo puede acceder a /produccion (que ahora incluye la
  // solapa Productos). /productos se mantiene permitido porque sigue existiendo
  // como redirect para los links viejos.
  if (user.role === 'produccion') {
    const isAllowed =
      pathname.startsWith('/productos') ||
      pathname.startsWith('/produccion') ||
      pathname.startsWith('/api/produccion') ||
      pathname.startsWith('/api/produccion-data');
    if (!isAllowed) {
      return NextResponse.redirect(new URL('/produccion', req.url));
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    // Aplicar a todas las rutas excepto assets estáticos
    // (el manifest y la imagen de vista previa también: los piden el celular
    // y los bots de WhatsApp/iMessage, que no tienen sesión)
    '/((?!_next/static|_next/image|favicon.ico|manifest.webmanifest|opengraph-image|.*\\.png|.*\\.svg|.*\\.ico).*)',
  ],
};
