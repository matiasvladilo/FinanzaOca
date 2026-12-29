// @vitest-environment node
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { SessionUser } from '@/lib/auth';
import { signSession } from '@/lib/session';
import { SESSION_COOKIE } from '@/lib/session-cookies';

vi.mock('server-only', () => ({}));
const readRows = vi.hoisted(() => vi.fn());
vi.mock('@/lib/gestion-locales/records-staging', () => ({
  openRecordsRelay: vi.fn(async () => ({ readRows })),
}));

const admin: SessionUser = { username: 'admin-prueba', role: 'admin' };
const local: SessionUser = { username: 'bilbao-prueba', role: 'local', sucursal: 'Bilbao' };
const registro = 'a9bb4bc4-58f8-4427-a600-c6cfc19962e0';
beforeEach(() => {
  vi.stubEnv('SESSION_SECRET', 'secreto-exclusivo-pruebas-historial');
  readRows.mockReset().mockResolvedValue([]);
});
afterEach(() => vi.unstubAllEnvs());

async function list(user?: SessionUser, query = '') {
  const request = new NextRequest('http://127.0.0.1:3100/api/gestion-locales/historial' + query);
  if (user) request.cookies.set(SESSION_COOKIE, (await signSession(user))!);
  const { GET } = await import('./route');
  return GET(request);
}

test('verifica sesión y no consulta por otra sucursal o por períodos con perfil local', async () => {
  expect((await list()).status).toBe(401);
  expect((await list(local, '?sucursal=La+Reina')).status).toBe(403);
  expect((await list(local, '?modulo=periodos')).status).toBe(403);
  expect(readRows).not.toHaveBeenCalled();
  expect((await list(local, '?modulo=traspasos')).status).toBe(200);
  expect(readRows.mock.lastCall?.[1].get('or')).toBe('(branch.eq.bilbao,destino.eq.bilbao)');
});

test('filtra la auditoría por UUID sin cambiar el alcance de un perfil local', async () => {
  const filter = '&registro=' + registro.toUpperCase();
  expect((await list(local, '?modulo=traspasos&sucursal=La+Reina' + filter)).status).toBe(403);
  expect((await list(local, '?modulo=periodos' + filter)).status).toBe(403);
  expect(readRows).not.toHaveBeenCalled();

  expect((await list(local, '?modulo=traspasos' + filter)).status).toBe(200);
  expect(Object.fromEntries(readRows.mock.lastCall?.[1])).toMatchObject({
    modulo: 'eq.traspasos',
    registro_id: 'eq.' + registro,
    or: '(branch.eq.bilbao,destino.eq.bilbao)',
  });
});

test.each(['', 'registro-inválido', registro + '%0A'])('rechaza un filtro registro inválido (%s)', async (invalid) => {
  expect((await list(admin, '?registro=' + invalid)).status).toBe(400);
  expect(readRows).not.toHaveBeenCalled();
});

test('valida filtros y conserva el orden y la paginación con todos los filtros activos', async () => {
  expect((await list(admin, '?desde=2026-02-30')).status).toBe(400);
  expect((await list(admin, '?desde=2026-11-05&hasta=2026-11-02')).status).toBe(400);
  expect((await list(admin, '?estado=otro&pagina=0')).status).toBe(400);
  expect(readRows).not.toHaveBeenCalled();
  readRows.mockResolvedValueOnce(Array.from({ length: 51 }, (_, id) => ({ id })));
  const response = await list(admin, '?modulo=merma&sucursal=PT&desde=2026-09-01&hasta=2026-09-15&actor=local.prueba&estado=anulada&accion=anular&pagina=2');
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toMatch(/no-store/);
  expect(await response.json()).toEqual({ eventos: Array.from({ length: 50 }, (_, id) => ({ id })), hayMas: true });
  const params = readRows.mock.lastCall?.[1];
  expect(Object.fromEntries(params)).toMatchObject({
    modulo: 'eq.merma', or: '(branch.eq.pt,destino.eq.pt)', actor: 'eq.local.prueba', estado: 'eq.anulada',
    event_type: 'eq.anular', and: '(fecha.gte.2026-09-01,fecha.lte.2026-09-15)', limit: '51', offset: '50',
    order: 'created_at.desc,modulo.asc,id.desc',
  });
});


test('el módulo gastos-fijos solo lo filtra un administrador', async () => {
  expect((await list(local, '?modulo=gastos-fijos')).status).toBe(403);
  expect(readRows).not.toHaveBeenCalled();
  expect((await list(admin, '?modulo=gastos-fijos')).status).toBe(200);
});
