/**
 * Netlify Scheduled Function — Informe Semanal
 *
 * Corre DOS VECES todos los martes: 12:00 y 13:00 UTC. Netlify no ajusta el
 * cron por huso horario/DST, y Chile cambia entre UTC-3 (verano) y UTC-4
 * (invierno) — un cron fijo a una sola hora UTC queda mal una parte del año.
 * /api/informes/cron calcula la hora real de Chile en cada disparo (con
 * Intl, no con fechas de corte hardcodeadas) y descarta en silencio el que
 * no caiga justo a las 9:00 — el otro se encarga.
 *
 * Reporta los últimos 7 días completos (hasta ayer inclusive) — no omite
 * fin de semana ni el lunes.
 *
 * Respeta el interruptor de /api/informes/settings: si el semanal está
 * desactivado, /api/informes/cron devuelve ok sin mandar nada.
 *
 * Vars requeridas en Netlify Dashboard:
 *   CRON_SECRET, NEXT_PUBLIC_BASE_URL
 */

import { runScheduledReport } from '../lib/report-scheduler.mjs';

export const config = {
  schedule: '0 12,13 * * 2', // 09:00 hora Chile, sea invierno o verano — ver /api/informes/cron
};

export default async function report(): Promise<Response> {
  return runScheduledReport('weekly');
}
