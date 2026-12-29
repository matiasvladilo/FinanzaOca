/**
 * GET/POST /api/informes/settings
 * Interruptor real de encendido/apagado para los informes automáticos
 * (semanal y mensual). Solo admin. El cron (`/api/informes/cron`) lee este
 * mismo store antes de generar y mandar cada informe.
 */

import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth-api';
import { getReportSettings, setReportSettings } from '@/lib/report-settings';
import { isIsolatedWorkspace } from '@/lib/gestion-locales/analysis-preview';

// force-dynamic + no-store: este valor lo puede cambiar cualquier admin en
// cualquier momento y el cron lo lee para decidir si manda el correo o no —
// una respuesta cacheada (por el navegador, un proxy, o el CDN de Netlify)
// mostraría "activo" después de haberlo apagado. Confirmado en vivo: sin
// esto, un fetch() sin cache-busting podía devolver el valor de antes del
// último cambio.
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const auth = await requireAuth(req);
  if (auth instanceof NextResponse) return auth;
  if (auth.user.role !== 'admin') {
    return NextResponse.json({ ok: false, error: 'No autorizado' }, { status: 403 });
  }

  if (isIsolatedWorkspace()) {
    return NextResponse.json({
      ok: true, vistaPrevia: true, settings: { weeklyEnabled: false, monthlyEnabled: false },
    }, { headers: { 'Cache-Control': 'no-store' } });
  }
  const settings = await getReportSettings();
  return NextResponse.json({ ok: true, settings }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(req: NextRequest) {
  const auth = await requireAuth(req);
  if (auth instanceof NextResponse) return auth;
  if (auth.user.role !== 'admin') {
    return NextResponse.json({ ok: false, error: 'No autorizado' }, { status: 403 });
  }
  if (isIsolatedWorkspace()) {
    return NextResponse.json({ ok: false, vistaPrevia: true, error: 'La configuración de envíos está deshabilitada en la vista de pruebas.' }, { status: 409 });
  }

  try {
    const body = await req.json();
    // Acepta un objeto parcial, pero el cliente (AutomationPanel) siempre
    // manda los dos campos juntos — evita que dos toggles casi simultáneos
    // se pisen entre sí en el lectura-mezcla-escritura de setReportSettings.
    const patch: Record<string, boolean> = {};
    if (typeof body?.weeklyEnabled === 'boolean') patch.weeklyEnabled = body.weeklyEnabled;
    if (typeof body?.monthlyEnabled === 'boolean') patch.monthlyEnabled = body.monthlyEnabled;

    if (Object.keys(patch).length === 0) {
      return NextResponse.json({ ok: false, error: 'Nada para actualizar (weeklyEnabled/monthlyEnabled)' }, { status: 400 });
    }

    const settings = await setReportSettings(patch);
    return NextResponse.json({ ok: true, settings });
  } catch (err) {
    console.error('[informes/settings] Error guardando configuración:', err);
    return NextResponse.json({ ok: false, error: 'No se pudo guardar la configuración' }, { status: 500 });
  }
}
