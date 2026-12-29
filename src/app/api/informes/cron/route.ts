/**
 * GET /api/informes/cron
 * Endpoint para disparadores de cron programados (Vercel, Netlify o externo).
 *
 * Query params:
 *   type    "daily" | "weekly" | "monthly"
 * El secreto viaja solo en la cabecera x-cron-secret. No se acepta por query
 * string: los parámetros de URL quedan registrados en logs de acceso, CDN y
 * cabeceras Referer.
 *
 * Env vars requeridas:
 *   CRON_SECRET            Token secreto para autorizar la llamada
 *   REPORT_RECIPIENTS      Lista de emails separados por coma
 *   RESEND_API_KEY         API key de Resend (usada por /send-email)
 *   RESEND_FROM            Dirección remitente (usada por /send-email)
 *   NEXT_PUBLIC_BASE_URL   Base URL de la app (default: http://localhost:3000)
 */

import { createHash, timingSafeEqual } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { toLocalISODate } from '@/lib/date-utils';
import { getReportSettings } from '@/lib/report-settings';
import { requireAuth } from '@/lib/auth-api';
import { SESSION_COOKIE } from '@/lib/session-cookies';
import { isIsolatedWorkspace, usesAnalysisFixtures } from '@/lib/gestion-locales/analysis-preview';
import { recordsReply } from '@/lib/gestion-locales/records-api';

// Forzar runtime Node (no Edge) y más tiempo de ejecución: esta ruta orquesta
// generate + ai-analysis + 2 envíos de Resend en cadena, y el default de
// Netlify no alcanza ("the edge function timed out").
export const runtime = 'nodejs';
export const maxDuration = 60;

// ── Tipos ─────────────────────────────────────────────────────────────────────

type CronType = 'daily' | 'weekly' | 'monthly';
const validTypes: CronType[] = ['daily', 'weekly', 'monthly'];

interface DateRange {
  fechaDesde: string;
  fechaHasta: string;
}

interface GenerateResponse {
  ok: boolean;
  error?: string;
  filters?: { fechaDesde: string; fechaHasta: string; sucursal: string };
  current?: Record<string, unknown>;
  previous?: Record<string, unknown>;
  deltaVentas?: number;
  deltaGastos?: number;
  deltaMargen?: number;
  insights?: unknown[];
  [key: string]: unknown;
}

interface AiAnalysisResponse {
  ok: boolean;
  error?: string;
  analysis?: Record<string, unknown>;
}

// ── Hora real de Chile, para el doble disparo de netlify.toml ───────────────
//
// netlify.toml programa semanal/mensual DOS VECES (12:00 y 13:00 UTC) porque
// el cron de Netlify es una hora UTC fija y no sabe de husos horarios ni de
// horario de verano — Chile continental cambia entre UTC-3 (verano,
// aprox. septiembre-abril) y UTC-4 (invierno, aprox. abril-septiembre) sin
// que ese cron se entere. En vez de hardcodear las fechas de cambio de
// horario (que además el propio Chile modificó más de una vez en los
// últimos años), se le pregunta a Intl la hora real en America/Santiago en
// el momento exacto de cada disparo, y se procesa solo el que caiga a las
// 9 en punto — el otro se descarta en silencio, no es un error.
function horaLocalChile(): number {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Santiago',
    hour: 'numeric',
    hour12: false,
  });
  return parseInt(formatter.format(new Date()), 10) % 24;
}

// ── Cálculo de rango de fechas según tipo de cron ────────────────────────────

function buildCronDateRange(type: CronType): DateRange {
  const now = new Date();
  // Usar hora local (Chile UTC-3/4)
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);

  switch (type) {
    case 'daily': {
      // Ayer
      const ayer = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
      const fechaStr = toLocalISODate(ayer);
      return { fechaDesde: fechaStr, fechaHasta: fechaStr };
    }

    case 'weekly': {
      // Últimos 7 días completos, terminando ayer (el cron corre los martes
      // 9:00 — "hoy" todavía no cerró caja, así que el corte real es ayer).
      // Antes esto calculaba lunes-domingo "de la semana pasada" con lógica
      // de día-de-semana, lo que en la práctica dejaba afuera el lunes más
      // reciente (quedaba para el informe de la semana siguiente). Una
      // ventana simple de "últimos 7 días" no omite nada: cubre exactamente
      // desde el martes anterior hasta el lunes de ayer, sin saltar fin de
      // semana ni el lunes.
      const ayer = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
      const hace7dias = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 7);

      return {
        fechaDesde: toLocalISODate(hace7dias),
        fechaHasta: toLocalISODate(ayer),
      };
    }

    case 'monthly': {
      // Mes anterior completo: primer y último día del mes anterior
      const primerDia = new Date(today.getFullYear(), today.getMonth() - 1, 1);
      const ultimoDia = new Date(today.getFullYear(), today.getMonth(), 0); // día 0 = último del mes anterior

      return {
        fechaDesde: toLocalISODate(primerDia),
        fechaHasta: toLocalISODate(ultimoDia),
      };
    }

    default: {
      // Fallback: ayer
      const ayer = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
      const fechaStr = toLocalISODate(ayer);
      return { fechaDesde: fechaStr, fechaHasta: fechaStr };
    }
  }
}

// ── Handler ───────────────────────────────────────────────────────────────────

/**
 * Compara el secreto en tiempo constante. Se contrastan digests SHA-256 para
 * que la verificación tampoco dependa del largo de la cabecera recibida.
 */
function matchesCronSecret(received: string, expected: string) {
  if (!received || !expected) return false;
  return timingSafeEqual(
    createHash('sha256').update(received).digest(),
    createHash('sha256').update(expected).digest(),
  );
}

async function previewCron(req: NextRequest, type: CronType) {
  const auth = await requireAuth(req);
  if (auth instanceof NextResponse) return auth;
  if (auth.user.role !== 'admin') return recordsReply({ ok: false, error: 'La vista previa del cron requiere un administrador.' }, 403);
  if (!usesAnalysisFixtures()) return recordsReply({ ok: false, error: 'La vista previa del cron no está configurada.' }, 503);
  if (!validTypes.includes(type)) return recordsReply({ ok: false, error: 'Usa daily, weekly o monthly.' }, 400);

  const dates = buildCronDateRange(type);
  const url = new URL('/api/informes/generate', req.url);
  url.search = new URLSearchParams({ ...dates, tipo: type }).toString();
  const reportRequest = new NextRequest(url);
  const session = req.cookies.get(SESSION_COOKIE)?.value;
  if (session) reportRequest.cookies.set(SESSION_COOKIE, session);

  const { GET: generate } = await import('../generate/route');
  const response = await generate(reportRequest);
  if (!response.ok) return recordsReply({ ok: false, error: 'No se pudo generar la vista previa del informe.' }, response.status);
  const reportData = await response.json() as GenerateResponse;
  if (!reportData.ok) return recordsReply({ ok: false, error: 'No se pudo generar la vista previa del informe.' }, 503);

  return recordsReply({ ok: true, type, ...dates, vistaPrevia: true, sentAdmin: 0, sentUsuario: 0, hasAiAnalysis: false, reportData });
}

export async function GET(req: NextRequest) {
  const isolated = isIsolatedWorkspace();
  try {
    const { searchParams } = new URL(req.url);
    const type   = (searchParams.get('type') ?? 'daily') as CronType;
    const secret = req.headers.get('x-cron-secret') ?? '';
    if (isolated) return await previewCron(req, type);

    // 1. Validar token secreto
    const cronSecret = process.env.CRON_SECRET;
    if (!cronSecret) {
      console.error('[cron] CRON_SECRET no está configurado');
      return NextResponse.json(
        { ok: false, error: 'Endpoint de cron no configurado' },
        { status: 500 },
      );
    }
    if (!matchesCronSecret(secret, cronSecret)) {
      return NextResponse.json(
        { ok: false, error: 'No autorizado' },
        { status: 401 },
      );
    }

    // 2. Validar tipo
    if (!validTypes.includes(type)) {
      return NextResponse.json(
        { ok: false, error: `Tipo inválido: "${type}". Use daily, weekly o monthly.` },
        { status: 400 },
      );
    }

    // 2.5. Respetar el interruptor real de encendido/apagado (solo aplica a
    // semanal/mensual — diario no tiene cron programado, per netlify.toml).
    if (type === 'weekly' || type === 'monthly') {
      const settings = await getReportSettings({ requireStore: true }).catch(() => null);
      if (!settings) {
        return NextResponse.json({ ok: false, error: 'No se pudo consultar la configuración de informes' }, { status: 503 });
      }
      const enabled = type === 'weekly' ? settings.weeklyEnabled : settings.monthlyEnabled;
      if (!enabled) {
        console.log(`[cron] Informe ${type} desactivado desde la configuración — no se envía`);
        return NextResponse.json({ ok: true, skipped: true, reason: 'Desactivado por configuración', type });
      }

      // 2.6. netlify.toml dispara esto dos veces (12:00 y 13:00 UTC) para
      // cubrir invierno y verano en Chile sin hardcodear fechas de DST —
      // ver el comentario de horaLocalChile(). Solo se procesa el disparo
      // que cae justo a las 9 de la mañana real en Chile; el otro se
      // descarta acá mismo, en silencio (no es una falla del cron).
      const hora = horaLocalChile();
      if (hora !== 9) {
        console.log(`[cron] Disparo de "${type}" a las ${hora}:00 hora Chile — no son las 9:00, se descarta (el otro horario programado se encarga)`);
        return NextResponse.json({ ok: true, skipped: true, reason: `No es la hora correcta en Chile (${hora}:00, se espera 9:00)`, type });
      }
    }

    // 3. Leer destinatarios desde variables de entorno
    const parseEmails = (raw: string) =>
      raw.split(',').map(r => r.trim()).filter(r => r.length > 0 && r.includes('@'));

    const recipientsUsuario = parseEmails(process.env.REPORT_RECIPIENTS ?? '');
    const recipientsAdmin   = parseEmails(process.env.REPORT_RECIPIENTS_ADMIN ?? '');

    if (recipientsUsuario.length === 0 && recipientsAdmin.length === 0) {
      console.warn('[cron] No hay destinatarios configurados');
      return NextResponse.json(
        { ok: false, error: 'No hay destinatarios configurados (REPORT_RECIPIENTS o REPORT_RECIPIENTS_ADMIN)' },
        { status: 500 },
      );
    }

    const baseUrl = process.env.NEXT_PUBLIC_BASE_URL || 'http://localhost:3000';

    // 4. Determinar rango de fechas
    const dateRange = buildCronDateRange(type);
    console.log(`[cron] Ejecutando informe ${type} para ${dateRange.fechaDesde} → ${dateRange.fechaHasta}`);

    // 5. Obtener datos del informe
    const generateUrl = new URL(`${baseUrl}/api/informes/generate`);
    generateUrl.searchParams.set('fechaDesde', dateRange.fechaDesde);
    generateUrl.searchParams.set('fechaHasta', dateRange.fechaHasta);
    generateUrl.searchParams.set('tipo', type);

    // Generamos siempre con rol admin para obtener el reporte completo (incl. gastoFijo).
    // Luego quitamos gastoFijoData antes de enviar a destinatarios no-admin.
    const generateRes = await fetch(generateUrl.toString(), {
      headers: { 'x-cron-secret': cronSecret, 'x-cron-role': 'admin' },
      redirect: 'error',
    });
    if (!generateRes.ok) {
      const errText = await generateRes.text();
      console.error('[cron] Error al generar informe:', errText);
      return NextResponse.json(
        { ok: false, error: `Error al generar informe: ${generateRes.status}` },
        { status: 502 },
      );
    }

    const reportData = (await generateRes.json()) as GenerateResponse;
    if (!reportData.ok || reportData.vistaPrevia === true) {
      return NextResponse.json(
        { ok: false, error: reportData.error ?? 'Error desconocido en generate' },
        { status: 502 },
      );
    }

    // 6. Análisis IA (best-effort: si falla no detiene el envío)
    let aiAnalysis: Record<string, unknown> | undefined;
    try {
      const aiRes = await fetch(`${baseUrl}/api/informes/ai-analysis`, {
        method: 'POST',
        redirect: 'error',
        headers: { 'Content-Type': 'application/json', 'x-cron-secret': cronSecret },
        body: JSON.stringify({
          filters:      reportData.filters,
          current:      reportData.current,
          previous:     reportData.previous,
          deltaVentas:  reportData.deltaVentas,
          deltaGastos:  reportData.deltaGastos,
          deltaMargen:  reportData.deltaMargen,
          insights:     reportData.insights,
        }),
      });

      if (aiRes.ok) {
        const aiData = (await aiRes.json()) as AiAnalysisResponse;
        if (aiData.ok && aiData.analysis) {
          aiAnalysis = aiData.analysis;
          console.log('[cron] Análisis IA generado correctamente');
        }
      } else {
        console.warn('[cron] AI analysis retornó error HTTP:', aiRes.status);
      }
    } catch (aiErr) {
      console.warn('[cron] No se pudo obtener análisis IA (continúa sin él):', aiErr);
    }

    // 7. Enviar emails según rol del destinatario
    const typeLabels: Record<CronType, string> = {
      daily:   'Diario',
      weekly:  'Semanal',
      monthly: 'Mensual',
    };

    const dateLabel = type === 'daily'
      ? dateRange.fechaDesde
      : `${dateRange.fechaDesde} al ${dateRange.fechaHasta}`;
    const subject = `Nuevo informe ${typeLabels[type].toLowerCase()} de La Oca — ${dateLabel}`;

    const fullReport   = { ...reportData, aiAnalysis };
    const { gastoFijoData: _gf, gastoIndirectoData: _gi, ...reportUsuario } =
      fullReport as typeof fullReport & { gastoFijoData?: unknown; gastoIndirectoData?: unknown };
    void _gf;
    void _gi;

    const sendEmail = async (group: 'admin' | 'usuario', recipients: string[], data: unknown) => {
      if (recipients.length === 0) return 0;
      try {
        const res = await fetch(`${baseUrl}/api/informes/send-email`, {
          method: 'POST',
          redirect: 'error',
          headers: { 'Content-Type': 'application/json', 'x-cron-secret': cronSecret },
          body: JSON.stringify({ recipients, subject, reportData: data }),
        });
        if (res.ok && (await res.json())?.ok === true) {
          console.log(`[cron] Informe (${group}) enviado a ${recipients.length} destinatario(s)`);
          return recipients.length;
        }
      } catch {
        // El fallo de un grupo permite intentar la entrega al otro.
      }
      console.error(`[cron] No se pudo confirmar la entrega al grupo ${group}`);
      return 0;
    };

    const sentAdmin = await sendEmail('admin', recipientsAdmin, fullReport);
    const sentUsuario = await sendEmail('usuario', recipientsUsuario, reportUsuario);
    if (sentAdmin + sentUsuario === 0) {
      return NextResponse.json(
        { ok: false, error: 'Todos los envíos fallaron' },
        { status: 502 },
      );
    }

    return NextResponse.json({
      ok: true,
      type,
      fechaDesde: dateRange.fechaDesde,
      fechaHasta: dateRange.fechaHasta,
      sentAdmin,
      sentUsuario,
      ...(sentAdmin < recipientsAdmin.length || sentUsuario < recipientsUsuario.length ? { partial: true } : {}),
      hasAiAnalysis: !!aiAnalysis,
      executedAt: new Date().toISOString(),
    });
  } catch (error: unknown) {
    if (isolated) return recordsReply({ ok: false, error: 'No se pudo generar la vista previa del informe.' }, 503);
    const message = error instanceof Error ? error.message : 'Error desconocido';
    console.error('[cron] Error inesperado:', message);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
