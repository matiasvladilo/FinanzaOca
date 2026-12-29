// src/app/api/gestion-locales/gastos-fijos/route.test.ts
// @vitest-environment node
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { SessionUser } from '@/lib/auth';
import { RecordsStoreError } from '@/lib/gestion-locales/records-staging';
import { signSession } from '@/lib/session';
import { SESSION_COOKIE, SESSION_UI_COOKIE } from '@/lib/session-cookies';
import { GET, PATCH, POST } from './route';

vi.mock('server-only', () => ({}));
const store = vi.hoisted(() => ({
  list: vi.fn(), mes: vi.fn(), resumen: vi.fn(), guardar: vi.fn(), eventos: vi.fn(), accion: vi.fn(),
}));
vi.mock('@/lib/gestion-locales/gasto-fijo-store', () => ({ openGastoFijoStore: vi.fn(() => store) }));

const admin: SessionUser = { role: 'admin', username: 'admin-prueba' };
const reina: SessionUser = { role: 'local', username: 'reina-prueba', sucursal: 'La Reina' };
const requestId = '56166200-942b-4fd5-9f73-3312a7950111';
const id = '5e41121a-a74e-42af-b125-8dd6874dff75';
const carga = { destino: 'la-reina', periodo: '2026-04', requestId, lineas: [{ categoria: 'ENEL', monto: 1051818 }] };

beforeEach(() => {
  vi.stubEnv('SESSION_SECRET', 'secreto-exclusivo-para-pruebas-gastos-fijos');
  vi.stubEnv('NEXT_PUBLIC_GESTION_LOCALES_ABIERTO', '1');
  vi.resetAllMocks();
  store.list.mockResolvedValue([]);
  store.mes.mockResolvedValue([]);
  store.resumen.mockResolvedValue({ cantidad: 0, total: 0 });
  store.guardar.mockResolvedValue(1);
  store.eventos.mockResolvedValue([]);
});
afterEach(() => vi.unstubAllEnvs());

async function request(user: SessionUser | undefined, method = 'GET', body?: object, query = '') {
  const req = new NextRequest('http://127.0.0.1:3100/api/gestion-locales/gastos-fijos' + query, body
    ? { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
    : undefined);
  if (user) req.cookies.set(SESSION_COOKIE, (await signSession(user))!);
  req.cookies.set(SESSION_UI_COOKIE, JSON.stringify(admin));
  return req;
}

test('requiere sesión', async () => {
  expect((await GET(await request(undefined))).status).toBe(401);
});

test('un perfil local recibe 403 en todos los métodos, aunque el área esté abierta', async () => {
  expect((await GET(await request(reina))).status).toBe(403);
  expect((await POST(await request(reina, 'POST', carga))).status).toBe(403);
  expect((await PATCH(await request(reina, 'PATCH', { id, revision: 1, accion: 'anular', motivo: 'x' }))).status).toBe(403);
  expect(store.guardar).not.toHaveBeenCalled();
});

test('admin guarda un mes y recibe la cantidad guardada', async () => {
  const response = await POST(await request(admin, 'POST', carga));
  expect(response.status).toBe(201);
  expect(await response.json()).toEqual({ guardados: 1 });
  expect(store.guardar).toHaveBeenCalledWith({
    destino: 'la-reina', anio: 2026, mes: 4, requestId, lineas: [{ categoria: 'ENEL', monto: 1051818, nota: null }],
  });
});

test('devuelve errores por línea sin llamar al store', async () => {
  const response = await POST(await request(admin, 'POST', { ...carga, lineas: [{ categoria: '', monto: 0 }] }));
  expect(response.status).toBe(400);
  expect((await response.json()).errors.lineas[0]).toEqual({ categoria: expect.any(String), monto: expect.any(String) });
  expect(store.guardar).not.toHaveBeenCalled();
});

test('lee un mes puntual, el detalle de un registro y el listado con resumen', async () => {
  await GET(await request(admin, 'GET', undefined, '?mes=2026-03&destino=pv'));
  expect(store.mes).toHaveBeenCalledWith('pv', { anio: 2026, mes: 3 });
  await GET(await request(admin, 'GET', undefined, '?registro=' + id));
  expect(store.eventos).toHaveBeenCalledWith(id);
  store.list.mockResolvedValue(Array(51).fill({ id }));
  const listado = await GET(await request(admin, 'GET', undefined, '?destino=pv&desde=2026-01&hasta=2026-04'));
  const body = await listado.json();
  expect(body.gastos).toHaveLength(50);
  expect(body.hayMas).toBe(true);
  expect(body.resumen).toEqual({ cantidad: 0, total: 0 });
  expect((await GET(await request(admin, 'GET', undefined, '?mes=2026-13&destino=pv'))).status).toBe(400);
});

test('valida y aplica acciones; corregir exige cambios válidos', async () => {
  expect((await PATCH(await request(admin, 'PATCH', { id, revision: 1, accion: 'anular', motivo: '  ' }))).status).toBe(400);
  expect((await PATCH(await request(admin, 'PATCH', { id, revision: 1, accion: 'corregir', motivo: 'x', cambios: { categoria: 'ENEL', monto: 0, periodo: '2026-04' } }))).status).toBe(400);
  const ok = await PATCH(await request(admin, 'PATCH', { id, revision: 1, accion: 'corregir', motivo: ' Monto real ',
    cambios: { categoria: 'ENEL', monto: 5, periodo: '2026-04', nota: null } }));
  expect(ok.status).toBe(200);
  expect(store.accion).toHaveBeenCalledWith({ id, revision: 1, accion: 'corregir', motivo: 'Monto real',
    cambios: { categoria: 'ENEL', monto: 5, anio: 2026, mes: 4, nota: null } });
});

test('traduce los errores del store', async () => {
  store.accion.mockRejectedValue(new RecordsStoreError('stale'));
  expect((await PATCH(await request(admin, 'PATCH', { id, revision: 1, accion: 'anular', motivo: 'x' }))).status).toBe(409);
  store.guardar.mockRejectedValue(new RecordsStoreError('duplicate'));
  expect((await POST(await request(admin, 'POST', carga))).status).toBe(409);
  store.guardar.mockRejectedValue(new RecordsStoreError('unavailable'));
  expect((await POST(await request(admin, 'POST', carga))).status).toBe(503);
});
