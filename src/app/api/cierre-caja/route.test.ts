// @vitest-environment node
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { SessionUser } from '@/lib/auth';
import { clearCache } from '@/lib/data/cache';
import { readSheet } from '@/lib/google-sheets';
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
    expect.objectContaining({ local: 'La Reina', fecha: '2026-09-04', ventas: 2_000_000 }),
    expect.objectContaining({ local: 'Bilbao', fecha: '2026-09-04', ventas: 1_000_000 }),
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
