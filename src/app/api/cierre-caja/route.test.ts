// @vitest-environment node
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { SessionUser } from '@/lib/auth';
import { clearCache } from '@/lib/data/cache';
import { readSheet } from '@/lib/google-sheets';
import { loadCashAnalysisRows } from '@/lib/gestion-locales/analysis-store';
import { signSession } from '@/lib/session';
import { SESSION_COOKIE, SESSION_UI_COOKIE } from '@/lib/session-cookies';
import { GET } from './route';

vi.mock('@/lib/google-sheets', () => ({
  getLocalesConfig: () => [{ nombre: 'PV', id: 'mock-sheet-id', tabs: { cierreCaja: 'Cierre de Caja' } }],
  readSheet: vi.fn(async () => [
    ['Fecha', 'Efectivo Final', 'Tarjeta', 'Transferencias', 'Total Venta'],
    ['04/09/2026', '600', '300', '100', '1000'],
  ]),
}));
vi.mock('@/lib/gestion-locales/analysis-store', () => ({ loadCashAnalysisRows: vi.fn() }));

const admin: SessionUser = { username: 'admin-prueba', role: 'admin' };

beforeEach(() => {
  vi.stubEnv('NODE_ENV', 'development');
  vi.stubEnv('GESTION_LOCALES_ENV', 'local-isolated');
  vi.stubEnv('GESTION_LOCALES_STAGING_RELAY', '1');
  vi.stubEnv('GESTION_LOCALES_ANALISIS_FICTICIO', '1');
  vi.stubEnv('GESTION_LOCALES_CORTE_GASTOS', '{"la-reina":"2026-09-01","bilbao":"2026-09-03"}');
  vi.stubEnv('SESSION_SECRET', 'secreto-exclusivo-para-pruebas-cierre-caja');
  vi.spyOn(Date.prototype, 'getFullYear').mockReturnValue(2026);
  vi.clearAllMocks();
  vi.mocked(loadCashAnalysisRows).mockResolvedValue([
    { id: 'cierre-la-reina', branch: 'la-reina', fecha: '2026-09-04', efectivo: 0, tarjetas: 2_000_000, transferencias: 0, total_ventas: 2_000_000 },
    { id: 'cierre-bilbao', branch: 'bilbao', fecha: '2026-09-04', efectivo: 0, tarjetas: 1_000_000, transferencias: 0, total_ventas: 1_000_000 },
    { id: 'cierre-anterior', branch: 'bilbao', fecha: '2026-09-02', efectivo: 0, tarjetas: 5_000_000, transferencias: 0, total_ventas: 5_000_000 },
    { id: 'cierre-puente', branch: 'pt', fecha: '2026-09-04', efectivo: 0, tarjetas: 5_000_000, transferencias: 0, total_ventas: 5_000_000 },
  ]);
  clearCache();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

async function request(user?: SessionUser, query = '') {
  const req = new NextRequest(`http://127.0.0.1:3100/api/cierre-caja${query}`);
  if (user) req.cookies.set(SESSION_COOKIE, (await signSession(user))!);
  req.cookies.set(SESSION_UI_COOKIE, JSON.stringify(admin));
  return req;
}

test('agrega el cierre de agosto y septiembre para todas las sucursales del administrador', async () => {
  const res = await GET(await request(admin));
  const data = await res.json();
  expect(res.status).toBe(200);
  expect(data).toMatchObject({
    ok: true,
    kpi: { totalVentas: 4_600_000, totalTarjeta: 4_600_000, totalCierres: 4 },
    mesesDisponibles: ['2026-08', '2026-09'],
    chartData: [
      { fecha: 'Ago 2026', ventas: 1_600_000 },
      { fecha: 'Sep 2026', ventas: 3_000_000 },
    ],
    porLocalMes: {
      'La Reina': { '2026-08': { ventas: 1_000_000 }, '2026-09': { ventas: 2_000_000 } },
      Bilbao: { '2026-08': { ventas: 600_000 }, '2026-09': { ventas: 1_000_000 } },
    },
    medioPago: { efectivo: 0, tarjeta: 100, transf: 0 },
  });
  expect(data.registrosDiarios).toHaveLength(4);
  expect(data.registrosDiarios).toEqual(expect.arrayContaining([
    expect.objectContaining({ local: 'La Reina', fecha: '2026-09-04', ventas: 2_000_000, origenDatos: 'supabase' }),
    expect.objectContaining({ local: 'Bilbao', fecha: '2026-09-04', ventas: 1_000_000, origenDatos: 'supabase' }),
    expect.objectContaining({ local: 'Bilbao', fecha: '2026-08-31', ventas: 600_000, origenDatos: 'sheets' }),
  ]));
  expect(readSheet).not.toHaveBeenCalled();
});

test.each([
  ['La Reina', 'Bilbao', 3_000_000],
  ['Bilbao', 'La Reina', 1_600_000],
] as const)('acota todas las agregaciones de la sesión local %s', async (local, other, ventas) => {
  const res = await GET(await request({ username: 'local-prueba', role: 'local', sucursal: local }, `?sucursal=${encodeURIComponent(other)}`));
  const data = await res.json();
  expect(res.status).toBe(200);
  expect(data.kpi.totalVentas).toBe(ventas);
  expect(Object.keys(data.porLocal)).toEqual([local]);
  expect(Object.keys(data.porLocalMes)).toEqual([local]);
  expect(data.registrosDiarios.map(({ local }: { local: string }) => local)).toEqual([local, local]);
  expect(data.ultimosCierres.map(({ local }: { local: string }) => local)).toEqual([local, local]);
});

test('requiere una sesión firmada para servir los cierres ficticios', async () => {
  expect((await GET(await request())).status).toBe(401);
  expect(readSheet).not.toHaveBeenCalled();
});

test('rechaza sesiones locales sin una sucursal reconocida', async () => {
  const res = await GET(await request({ username: 'local-prueba', role: 'local', sucursal: 'desconocida' }));
  expect(res.status).toBe(403);
  expect(readSheet).not.toHaveBeenCalled();
});

test('la vista señala una falla de lectura y no presenta cifras parciales', async () => {
  vi.mocked(loadCashAnalysisRows).mockRejectedValueOnce(new Error('interno'));
  const res = await GET(await request(admin));
  expect(res.status).toBe(503);
  expect(await res.json()).toEqual({
    ok: false, ventasEnTransicion: 'error', error: 'No se pudieron cargar los cierres de la transición.',
  });
});

test.each([
  ['NODE_ENV', 'production'],
  ['GESTION_LOCALES_ENV', undefined],
  ['GESTION_LOCALES_STAGING_RELAY', undefined],
  ['GESTION_LOCALES_ANALISIS_FICTICIO', undefined],
  ['GESTION_LOCALES_ANALISIS_FICTICIO', 'true'],
  ['GESTION_LOCALES_CORTE_GASTOS', undefined],
  ['GESTION_LOCALES_CORTE_GASTOS', '{"bilbao":"fecha inválida"}'],
] as const)('conserva los cierres de Sheets cuando %s es %s', async (key, value) => {
  vi.stubEnv(key, value);
  const res = await GET(await request());
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({ ok: true, kpi: { totalVentas: 1000 }, porLocal: { PV: { ventas: 1000 } } });
  expect(readSheet).toHaveBeenCalledOnce();
});
