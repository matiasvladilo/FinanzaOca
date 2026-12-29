// @vitest-environment node
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { getReportSettings } from '@/lib/report-settings';
import monthly from '../../../../../netlify/functions/report-monthly.mjs';
import weekly from '../../../../../netlify/functions/report-weekly.mjs';
import { GET } from './route';

vi.mock('@/lib/report-settings', () => ({ getReportSettings: vi.fn() }));

const secret = 'secreto-ficticio-prueba-cron';
const origin = 'https://finanzaoca.example.invalid';
const fetchMock = vi.fn<typeof fetch>();
const settings = vi.mocked(getReportSettings);

beforeEach(() => {
  vi.stubEnv('GESTION_LOCALES_ENV', undefined);
  vi.stubEnv('NEXT_PUBLIC_BASE_URL', origin);
  vi.stubEnv('CRON_SECRET', secret);
  vi.stubEnv('REPORT_RECIPIENTS', 'local@example.invalid');
  vi.stubEnv('REPORT_RECIPIENTS_ADMIN', 'admin@example.invalid');
  vi.setSystemTime(new Date('2026-07-07T13:00:00Z'));
  settings.mockReset().mockResolvedValue({ weeklyEnabled: true, monthlyEnabled: true });
  fetchMock.mockReset().mockRejectedValue(new Error('Acceso externo inesperado'));
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function request(type: string, { header, query }: { header?: string; query?: string } = {}) {
  const url = new URL('/api/informes/cron', origin);
  url.searchParams.set('type', type);
  if (query) url.searchParams.set('secret', query);
  return new NextRequest(url, header ? { headers: { 'x-cron-secret': header } } : undefined);
}

test.each([['weekly', weekly], ['monthly', monthly]] as const)(
  'Netlify autentica el informe %s por cabecera y registra las omisiones sin exponer la credencial',
  async (type, run) => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    fetchMock.mockResolvedValueOnce(Response.json({ ok: true, skipped: true, reason: secret }));
    const response = await run();
    expect(response.status).toBe(200);
    expect(await response.text()).toBe(type + ' report skipped');
    expect(fetchMock).toHaveBeenCalledWith(origin + '/api/informes/cron?type=' + type, {
      method: 'GET', redirect: 'error', headers: { 'x-cron-secret': secret },
    });
    expect(JSON.stringify(log.mock.calls)).not.toContain(secret);
  },
);

test('cron exige la cabecera, rechaza el secreto por query string y descarta la hora incorrecta', async () => {
  vi.setSystemTime(new Date('2026-07-07T12:00:00Z'));
  expect((await GET(request('weekly', { header: 'incorrecto', query: secret }))).status).toBe(401);
  expect(await (await GET(request('weekly', { header: secret }))).json()).toMatchObject({ ok: true, skipped: true, type: 'weekly' });
  // El secreto en la URL termina en logs de acceso, CDN y cabeceras Referer:
  // el disparador anterior ya no se acepta, aunque el valor sea correcto.
  expect((await GET(request('weekly', { query: secret }))).status).toBe(401);
  expect(fetchMock).not.toHaveBeenCalled();
});

test('el interruptor impide la generación de un informe mensual desactivado', async () => {
  settings.mockResolvedValueOnce({ weeklyEnabled: true, monthlyEnabled: false });
  expect(await (await GET(request('monthly', { header: secret }))).json()).toMatchObject({ ok: true, skipped: true });
  expect(fetchMock).not.toHaveBeenCalled();
});

test('un fallo parcial refleja las entregas confirmadas y conserva el alcance de cada grupo', async () => {
  fetchMock.mockResolvedValueOnce(Response.json({
    ok: true, gastoFijoData: { totalGeneral: 25000 }, gastoIndirectoData: { total: 10000 },
  })).mockResolvedValueOnce(Response.json({ ok: false }, { status: 503 }))
    .mockRejectedValueOnce(new Error('Entrega administrativa interrumpida'))
    .mockResolvedValueOnce(Response.json({ ok: true }));
  const response = await GET(request('weekly', { header: secret }));
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    ok: true, fechaDesde: '2026-06-30', fechaHasta: '2026-07-06',
    sentAdmin: 0, sentUsuario: 1, partial: true,
  });
  const payload = (call: number) => JSON.parse(String(fetchMock.mock.calls[call][1]?.body));
  expect(payload(2)).toMatchObject({ recipients: ['admin@example.invalid'], reportData: { gastoFijoData: { totalGeneral: 25000 } } });
  expect(payload(3)).toMatchObject({ recipients: ['local@example.invalid'] });
  expect(payload(3).reportData).not.toHaveProperty('gastoFijoData');
  expect(payload(3).reportData).not.toHaveProperty('gastoIndirectoData');
});

test('Netlify distingue una entrega parcial de un envío completo', async () => {
  fetchMock.mockResolvedValueOnce(Response.json({ ok: true, partial: true }));
  const response = await weekly();
  expect(response.status).toBe(200);
  expect(await response.text()).toBe('weekly report partially sent');
});

test('el cron nunca entrega un informe ficticio aunque se genere correctamente', async () => {
  vi.setSystemTime(new Date('2026-12-01T12:00:00Z'));
  fetchMock.mockResolvedValueOnce(Response.json({ ok: true, vistaPrevia: true }));
  const response = await GET(request('monthly', { header: secret }));
  expect(response.status).toBe(502);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(new URL(String(fetchMock.mock.calls[0][0])).searchParams.toString())
    .toBe('fechaDesde=2026-11-01&fechaHasta=2026-11-30&tipo=monthly');
});

test('el cron devuelve fallo cuando ningún proveedor de correo confirma la entrega', async () => {
  fetchMock.mockResolvedValueOnce(Response.json({ ok: true }))
    .mockResolvedValueOnce(Response.json({ ok: false }, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ ok: true }, { status: 500 }))
    .mockResolvedValueOnce(new Response('Error del proveedor', { status: 502 }));
  const response = await GET(request('weekly', { header: secret }));
  expect(response.status).toBe(502);
  expect(await response.json()).toMatchObject({ ok: false, error: 'Todos los envíos fallaron' });
});

test('el cron no inicia envíos cuando no puede comprobar el interruptor', async () => {
  settings.mockRejectedValueOnce(new Error('Configuración no disponible'));
  const response = await GET(request('weekly', { header: secret }));
  expect(response.status).toBe(503);
  expect(settings).toHaveBeenCalledWith({ requireStore: true });
  expect(fetchMock).not.toHaveBeenCalled();
});
