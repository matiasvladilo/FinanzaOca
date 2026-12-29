// @vitest-environment node
import { NextRequest, NextResponse } from 'next/server';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { SESSION_COOKIE } from '@/lib/session-cookies';
import { signSession } from '@/lib/session';
import { GET as generate } from './route';
import { GET as cron } from '../cron/route';

const sources = vi.hoisted(() => ({
  previewCash: vi.fn(), previewExpenses: vi.fn(), previewMerma: vi.fn(),
  legacyCash: vi.fn(), legacyExpenses: vi.fn(), legacyMerma: vi.fn(), production: vi.fn(),
  fixed: vi.fn(), indirect: vi.fn(), distribuidora: vi.fn(), reportSettings: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/app/api/cierre-caja/handler', () => ({ GET: sources.previewCash, fetchCierreCajaData: sources.legacyCash }));
vi.mock('@/app/api/ventas/handler', () => ({ GET: sources.previewExpenses, fetchVentasData: sources.legacyExpenses }));
vi.mock('@/app/api/merma-data/handler', () => ({ fetchMermaForReport: sources.legacyMerma }));
vi.mock('@/lib/gestion-locales/merma-analysis', () => ({ fetchPreviewMermaForReport: sources.previewMerma }));
vi.mock('@/app/api/produccion-data/handler', () => ({ fetchProduccionForReport: sources.production }));
vi.mock('@/lib/gasto-fijo', () => ({ fetchGastoFijoForReport: sources.fixed, fetchGastoIndirectoForReport: sources.indirect }));
vi.mock('@/lib/google-sheets', () => ({ getDistribuidoraConfig: sources.distribuidora }));
vi.mock('@/lib/report-settings', () => ({ getReportSettings: sources.reportSettings }));

const period = 'fechaDesde=2026-09-04&fechaHasta=2026-09-05';

beforeEach(() => {
  vi.stubEnv('NODE_ENV', 'development');
  vi.stubEnv('SESSION_SECRET', 'secreto-exclusivo-propio-de-pruebas-informes');
  vi.stubEnv('GESTION_LOCALES_ENV', 'local-isolated');
  vi.stubEnv('GESTION_LOCALES_STAGING_RELAY', '1');
  vi.stubEnv('GESTION_LOCALES_ANALISIS_FICTICIO', '1');
  vi.stubEnv('GESTION_LOCALES_CORTE_GASTOS', '{"bilbao":"2026-09-01"}');

  sources.previewCash.mockImplementation(async () => NextResponse.json({ ok: true, registrosDiarios: [
    { fecha: '2026-09-04', local: 'Bilbao', ventas: 980000 },
    { fecha: '2026-09-04', local: 'La Reina', ventas: 2400000 },
  ] }));
  sources.previewExpenses.mockImplementation(async () => NextResponse.json({ ok: true, registrosDiariosGastos: [
    { fecha: '2026-09-04', sucursal: 'Bilbao', monto: 300000, proveedor: 'Proveedor de Bilbao' },
    { fecha: '2026-09-05', sucursal: 'Bilbao', monto: 400000, proveedor: '' },
    { fecha: '2026-09-04', sucursal: 'La Reina', monto: 1000000, proveedor: 'Proveedor de La Reina' },
    { fecha: '2026-09-05', sucursal: 'La Reina', monto: -400000, proveedor: '' },
  ] }));
  sources.previewMerma.mockResolvedValue({ totalMerma: 10000, porTipo: [], porLocal: [] });
  sources.production.mockResolvedValue({ topProductos: [], totalPedidos: 1, ventasConectOca: 100000,
    panExterno: 20000, totalVentas: 120000, gastos: 50000, deudaPendiente: 20000,
    porDia: [{ fecha: '2026-09-04', ventas: 120000, gastos: 50000 }] });
});

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.resetAllMocks(); });

async function request(path: string, role?: 'admin' | 'local' | 'usuario') {
  const req = new NextRequest(`http://127.0.0.1:3100/api/informes/${path}`);
  if (role) {
    const signed = await signSession({ username: 'informe-prueba', role, ...(role === 'local' ? { sucursal: 'Bilbao' } : {}) });
    if (!signed) throw new Error('No se pudo firmar la sesión de prueba');
    req.cookies.set(SESSION_COOKIE, signed);
  }
  return req;
}

test('el informe de transición calcula totales con cierres, facturas ajustadas, merma y Producción', async () => {
  const req = await request(`generate?${period}`, 'admin');
  const response = await generate(req);
  expect(response.status).toBe(200);
  expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  expect(await response.json()).toMatchObject({
    vistaPrevia: true,
    current: { ventas: 3500000, gastos: 1350000, margen: 2150000, transacciones: 3,
      ticketPromedio: 3500000 / 3,
      porDia: [{ fecha: '2026-09-04', ventas: 3500000, gastos: 1350000 }, { fecha: '2026-09-05', ventas: 0, gastos: 0 }],
      porSucursal: { Bilbao: { ventas: 980000, gastos: 700000 }, 'Producción': { ventas: 120000, gastos: 50000 } } },
    mermaData: { totalMerma: 10000 },
    distribuidoraData: null,
  });
  expect(sources.previewMerma).toHaveBeenCalledWith(req.cookies.get(SESSION_COOKIE)?.value, null, '2026-09-04', '2026-09-05');
  expect(sources.legacyCash).not.toHaveBeenCalled();
  expect(sources.legacyExpenses).not.toHaveBeenCalled();
  expect(sources.legacyMerma).not.toHaveBeenCalled();
  expect(sources.fixed).not.toHaveBeenCalled();
  expect(sources.indirect).not.toHaveBeenCalled();
  expect(sources.distribuidora).not.toHaveBeenCalled();
});

test('agrega los días de Producción aunque no haya cierres ni facturas de locales en esas fechas', async () => {
  sources.production.mockResolvedValueOnce({ topProductos: [], totalPedidos: 2, ventasConectOca: 0,
    panExterno: 0, totalVentas: 0, gastos: 0, deudaPendiente: 0,
    porDia: [{ fecha: '2026-09-05', ventas: 0, gastos: 50000 }, { fecha: '2026-09-06', ventas: 0, gastos: -50000 }] });
  const response = await generate(await request('generate?fechaDesde=2026-09-04&fechaHasta=2026-09-06', 'admin'));
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    current: { transacciones: 4,
      porDia: [{ fecha: '2026-09-04', ventas: 3380000, gastos: 1300000 },
        { fecha: '2026-09-05', ventas: 0, gastos: 50000 }, { fecha: '2026-09-06', ventas: 0, gastos: -50000 }],
      porSucursal: { 'Producción': { gastos: 0, transacciones: 2 } } },
  });
});

test('el informe de Producción contabiliza los pedidos y presenta las ventas y gastos diarios', async () => {
  const response = await generate(await request(`generate?${period}&sucursal=Producci%C3%B3n`, 'admin'));
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    filters: { sucursal: 'Producción' },
    current: { ventas: 120000, gastos: 50000, transacciones: 1, ticketPromedio: 120000,
      porDia: [{ fecha: '2026-09-04', ventas: 120000, gastos: 50000 }],
      porSucursal: { 'Producción': { transacciones: 1 } } },
  });
  expect(sources.previewCash).not.toHaveBeenCalled();
  expect(sources.previewExpenses).not.toHaveBeenCalled();
});

test('el informe histórico conserva sus métricas de cierres y las fuentes existentes', async () => {
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('GESTION_LOCALES_ENV', undefined);
  sources.legacyCash.mockResolvedValue({ registrosDiarios: [{ fecha: '2026-09-04', local: 'Bilbao', ventas: 980000 }] });
  sources.legacyExpenses.mockResolvedValue({ registrosDiariosGastos: [{ fecha: '2026-09-04', sucursal: 'Bilbao', monto: 300000, proveedor: 'Proveedor de Bilbao' }] });

  const response = await generate(await request(`generate?${period}`, 'admin'));
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body).not.toHaveProperty('vistaPrevia');
  // El gasto de Producción no suma al total del grupo: el local ya lo anotó
  // como "Panadería y Pastelería" en sus Facturas. Por eso 300000 (solo Bilbao)
  // y no 350000. Su venta externa sí suma, y por eso ventas sigue en 1100000.
  expect(body.current).toMatchObject({ ventas: 1100000, gastos: 300000, transacciones: 1, ticketPromedio: 980000,
    porDia: [{ fecha: '2026-09-04', ventas: 980000, gastos: 300000 }],
    porSucursal: { 'Producción': { transacciones: 1 } },
  });
  expect(sources.legacyCash).toHaveBeenCalledOnce();
  expect(sources.previewCash).not.toHaveBeenCalled();
  expect(sources.production).toHaveBeenCalledWith('2026-09-04', '2026-09-05');
});

test('un local no puede obtener un informe corporativo o de otro local', async () => {
  expect((await generate(await request(`generate?${period}&sucursal=La%20Reina`, 'local'))).status).toBe(403);
  expect(sources.previewCash).not.toHaveBeenCalled();

  const req = await request(`generate?${period}`, 'local');
  const response = await generate(req);
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body.filters.sucursal).toBe('Bilbao');
  expect(Object.keys(body.current.porSucursal)).toEqual(['Bilbao']);
  expect(body.current.gastos).toBe(700000);
  expect(sources.production).not.toHaveBeenCalled();
  expect(sources.previewMerma).toHaveBeenCalledWith(req.cookies.get(SESSION_COOKIE)?.value, 'bilbao', '2026-09-04', '2026-09-05');
});

test('un error de staging no se publica como un informe con totales parciales', async () => {
  sources.previewExpenses.mockResolvedValueOnce(NextResponse.json({ ok: false, error: 'dato privado' }, { status: 503 }));
  const response = await generate(await request(`generate?${period}`, 'admin'));
  expect(response.status).toBe(503);
  expect(await response.json()).not.toHaveProperty('current');
});

test('cron aislado exige administrador y genera la vista previa sin consultar horarios, IA ni correo', async () => {
  const outbound = vi.fn();
  vi.stubGlobal('fetch', outbound);
  vi.stubEnv('CRON_SECRET', 'token-cron-de-prueba');

  expect((await cron(await request('cron?type=weekly&secret=token-cron-de-prueba'))).status).toBe(401);
  expect((await cron(await request('cron?type=weekly', 'local'))).status).toBe(403);
  const response = await cron(await request('cron?type=weekly', 'admin'));
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    ok: true, type: 'weekly', vistaPrevia: true, sentAdmin: 0, sentUsuario: 0, hasAiAnalysis: false,
    reportData: { ok: true, vistaPrevia: true },
  });
  expect(sources.reportSettings).not.toHaveBeenCalled();
  expect(outbound).not.toHaveBeenCalled();
});

test('la falta de configuración de vista previa bloquea rutas aisladas sin consultar las fuentes históricas', async () => {
  vi.stubEnv('GESTION_LOCALES_STAGING_RELAY', undefined);
  expect((await generate(await request(`generate?${period}`, 'admin'))).status).toBe(503);
  expect((await cron(await request('cron?type=daily', 'admin'))).status).toBe(503);
  expect(sources.legacyCash).not.toHaveBeenCalled();
  expect(sources.reportSettings).not.toHaveBeenCalled();
});
