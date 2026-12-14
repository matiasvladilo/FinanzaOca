// @vitest-environment node
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { SessionUser } from '@/lib/auth';
import { RecordsStoreError } from '@/lib/gestion-locales/records-staging';
import { signSession } from '@/lib/session';
import { SESSION_COOKIE, SESSION_UI_COOKIE } from '@/lib/session-cookies';
import { GET, PATCH, POST } from './route';

vi.mock('server-only', () => ({}));
const operations = vi.hoisted(() => ({ list: vi.fn(), insert: vi.fn(), applyAction: vi.fn(), find: vi.fn() }));
vi.mock('@/lib/gestion-locales/cash-store', () => ({ openCashStore: vi.fn(() => operations) }));

const admin: SessionUser = { role: 'admin', username: 'admin-prueba' };
const bilbao: SessionUser = { role: 'local', username: 'local-prueba', sucursal: 'Bilbao' };
const draft = {
  requestId: '56166200-942b-4fd5-9f73-3312a7950111',
  fecha: '2026-09-04', responsable: ' Responsable de prueba ',
  efectivo: 300000, tarjetas: 600000, transferencias: 100000,
};

beforeEach(() => {
  vi.stubEnv('SESSION_SECRET', 'secreto-exclusivo-para-pruebas-cierre');
  vi.clearAllMocks();
  operations.list.mockResolvedValue([]);
  operations.insert.mockResolvedValue('cierre-prueba');
  operations.find.mockResolvedValue({ responsable: 'Encargada original' });
});
afterEach(() => vi.unstubAllEnvs());

async function request(user?: SessionUser, query = '', body?: object, method = 'POST') {
  const req = new NextRequest('http://127.0.0.1:3100/api/gestion-locales/cierre-caja' + query, body
    ? { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
    : undefined);
  if (user) req.cookies.set(SESSION_COOKIE, (await signSession(user))!);
  req.cookies.set(SESSION_UI_COOKIE, JSON.stringify(admin));
  return req;
}

test('requiere una sesión verificada para consultar o registrar', async () => {
  expect((await GET(await request())).status).toBe(401);
  expect((await POST(await request(undefined, '', draft))).status).toBe(401);
  expect(operations.list).not.toHaveBeenCalled();
  expect(operations.insert).not.toHaveBeenCalled();
});

test('consulta por sucursal y mes con paginación dentro del alcance', async () => {
  expect((await GET(await request(bilbao, '?sucursal=PT'))).status).toBe(403);
  expect((await GET(await request(admin, '?mes=2026-13'))).status).toBe(400);
  expect(operations.list).not.toHaveBeenCalled();
  operations.list.mockResolvedValueOnce(Array.from({ length: 51 }, (_, id) => ({ id })));
  const local = await GET(await request(bilbao, '?mes=2026-09&pagina=2'));
  expect(local.status).toBe(200);
  const result = await local.json();
  expect(result.cierres).toHaveLength(50);
  expect(result.hayMas).toBe(true);
  expect(operations.list).toHaveBeenCalledWith('bilbao', '2026-09', 2);
  expect((await GET(await request(admin, '?sucursal=La+Reina'))).status).toBe(200);
  expect(operations.list).toHaveBeenLastCalledWith('la-reina', null, 1);
});

test('toma datos validados y descarta total, mes y actor del cliente', async () => {
  expect((await POST(await request(bilbao, '', { ...draft, sucursal: 'PT' }))).status).toBe(403);
  expect((await POST(await request(admin, '', draft))).status).toBe(400);
  expect(operations.insert).not.toHaveBeenCalled();
  const response = await POST(await request(bilbao, '', { ...draft, totalVentas: 123, mes: 1, creadoPor: 'otro' }));
  expect(response.status).toBe(201);
  expect(await response.json()).toEqual({ id: 'cierre-prueba' });
  expect(operations.insert).toHaveBeenCalledWith({ ...draft, sucursal: 'bilbao', responsable: 'local-prueba' });
});

test('admite un día en cero y rechaza valores negativos, decimales o fechas inválidas', async () => {
  for (const fields of [
    { efectivo: '-1' }, { tarjetas: -1 }, { transferencias: 1.12 }, { fecha: '2026-02-30' }, { fecha: '2099-01-01' },
    { efectivo: Number.MAX_SAFE_INTEGER },
  ]) {
    expect((await POST(await request(bilbao, '', { ...draft, ...fields }))).status).toBe(400);
  }
  expect(operations.insert).not.toHaveBeenCalled();
  expect((await POST(await request(bilbao, '', { ...draft, efectivo: 0, tarjetas: 0, transferencias: 0 }))).status).toBe(201);
});

test('protege acciones y valida la corrección sobre la sucursal autorizada', async () => {
  const id = '56166200-942b-4fd5-9f73-3312a7950111';
  const action = { id, revision: 1, accion: 'solicitar_correccion', motivo: ' Comprobar datos ' };
  expect((await PATCH(await request(undefined, '', action, 'PATCH'))).status).toBe(401);
  expect((await PATCH(await request(bilbao, '', { ...action, sucursal: 'PT' }, 'PATCH'))).status).toBe(403);
  expect((await PATCH(await request(bilbao, '', { ...action, accion: 'anular' }, 'PATCH'))).status).toBe(403);
  expect((await PATCH(await request(admin, '', action, 'PATCH'))).status).toBe(403);
  expect((await PATCH(await request(admin, '', { ...action, accion: 'corregir' }, 'PATCH'))).status).toBe(400);
  expect(operations.applyAction).not.toHaveBeenCalled();
  const local = await PATCH(await request(bilbao, '', action, 'PATCH'));
  expect(local.status).toBe(200);
  expect(await local.json()).toEqual({ ok: true });
  expect(operations.applyAction).toHaveBeenLastCalledWith({
    id, sucursal: 'bilbao', revision: 1, accion: 'solicitar_correccion', motivo: 'Comprobar datos', cambios: null,
  });
  const { fecha, efectivo, tarjetas, transferencias } = draft;
  const changes = { fecha, efectivo, tarjetas, transferencias, responsable: 'Encargada original' };
  const adminResult = await PATCH(await request(admin, '', { ...draft, ...action, accion: 'corregir' }, 'PATCH'));
  expect(adminResult.status).toBe(200);
  expect(operations.applyAction).toHaveBeenLastCalledWith({
    id, sucursal: null, revision: 1, accion: 'corregir', motivo: 'Comprobar datos', cambios: changes,
  });
});

test('expone conflictos de acciones para permitir actualizar la vista', async () => {
  for (const code of ['stale', 'invalid_state', 'period_closed', 'duplicate'] as const) {
    operations.applyAction.mockRejectedValueOnce(new RecordsStoreError(code));
    const response = await PATCH(await request(admin, '', {
      id: '56166200-942b-4fd5-9f73-3312a7950111', accion: 'anular', revision: 2, motivo: 'Prueba',
    }, 'PATCH'));
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code });
  }
});

test('la bandeja por revisar es exclusiva del admin y no admite otros filtros', async () => {
  // Un local solicita correcciones, no las revisa: la bandeja no es para él.
  expect((await GET(await request(bilbao, '?porRevisar=1'))).status).toBe(403);
  // El filtro cruza todas las sucursales y meses, así que combinarlo es un error del llamador.
  for (const query of ['?porRevisar=1&mes=2026-09', '?porRevisar=1&sucursal=Bilbao', '?porRevisar=0', '?porRevisar=si']) {
    expect((await GET(await request(admin, query))).status).toBe(400);
  }
  expect(operations.list).not.toHaveBeenCalled();
});

test('la bandeja por revisar pide las solicitudes pendientes de todas las sucursales', async () => {
  operations.list.mockResolvedValueOnce(Array.from({ length: 51 }, (_, id) => ({ id })));
  const response = await GET(await request(admin, '?porRevisar=1&pagina=2'));
  expect(response.status).toBe(200);
  const result = await response.json();
  expect(result.cierres).toHaveLength(50);
  expect(result.hayMas).toBe(true);
  expect(operations.list).toHaveBeenCalledWith(null, null, 2, true);
});

// El formulario dejó de pedir el responsable porque siempre lo escribe la misma
// persona. El servidor lo pone desde la sesión y descarta lo que llegue en el
// cuerpo, para que nadie pueda atribuir un cierre a otra persona.
test('el responsable sale de la sesión y se ignora el del envío', async () => {
  const response = await POST(await request(bilbao, '', { ...draft, responsable: 'Otra persona' }));
  expect(response.status).toBe(201);
  expect(operations.insert).toHaveBeenCalledWith(expect.objectContaining({ responsable: 'local-prueba' }));
});

// Corregir es una acción de administración. Tomar su usuario reescribiría el
// responsable del local que registró el cierre, así que se relee y se conserva.
test('al corregir se conserva el responsable ya registrado', async () => {
  const id = '56166200-942b-4fd5-9f73-3312a7950111';
  const body = { ...draft, id, revision: 4, accion: 'corregir', motivo: 'Ajuste', responsable: 'Intruso' };
  expect((await PATCH(await request(admin, '', body, 'PATCH'))).status).toBe(200);
  expect(operations.find).toHaveBeenCalledWith(id, null);
  expect(operations.applyAction).toHaveBeenLastCalledWith(expect.objectContaining({
    cambios: expect.objectContaining({ responsable: 'Encargada original' }),
  }));

  operations.find.mockResolvedValueOnce(null);
  expect((await PATCH(await request(admin, '', body, 'PATCH'))).status).toBe(404);
});
