// @vitest-environment node
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { SessionUser } from '@/lib/auth';
import { RecordsStoreError } from '@/lib/gestion-locales/records-staging';
import { signSession } from '@/lib/session';
import { SESSION_COOKIE, SESSION_UI_COOKIE } from '@/lib/session-cookies';
import { GET, PATCH, POST } from './route';

vi.mock('server-only', () => ({}));
const operations = vi.hoisted(() => ({ list: vi.fn(), insert: vi.fn(), applyAction: vi.fn() }));
vi.mock('@/lib/gestion-locales/merma-store', () => ({ openMermaStore: vi.fn(() => operations) }));

const admin: SessionUser = { role: 'admin', username: 'admin-prueba' };
const bilbao: SessionUser = { role: 'local', username: 'local-prueba', sucursal: 'Bilbao' };
const requestId = '56166200-942b-4fd5-9f73-3312a7950111';
const id = '5e41121a-a74e-42af-b125-8dd6874dff75';
const draft = { requestId, producto: ' Harina ', tipo: ' Corporativo ', monto: 500, fecha: '2022-06-08' };
const fields = { producto: 'Harina', tipo: 'Corporativo', monto: 500, fecha: '2022-06-08' };
const change = { id, revision: 1, accion: 'solicitar_correccion', motivo: ' Revisar el monto ' };

beforeEach(() => {
  vi.stubEnv('SESSION_SECRET', 'secreto-exclusivo-para-pruebas-merma');
  vi.resetAllMocks();
  operations.list.mockResolvedValue([]);
  operations.insert.mockResolvedValue(id);
});
afterEach(() => vi.unstubAllEnvs());

async function request(user: SessionUser | undefined, method = 'GET', body?: object, query = '') {
  const req = new NextRequest('http://127.0.0.1:3100/api/gestion-locales/merma' + query, body
    ? { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
    : undefined);
  if (user) req.cookies.set(SESSION_COOKIE, (await signSession(user))!);
  req.cookies.set(SESSION_UI_COOKIE, JSON.stringify(admin));
  return req;
}

test('requiere una sesión verificada para leer y escribir', async () => {
  expect((await GET(await request(undefined))).status).toBe(401);
  expect((await POST(await request(undefined, 'POST', draft))).status).toBe(401);
  expect((await PATCH(await request(undefined, 'PATCH', change))).status).toBe(401);
  expect(operations.list).not.toHaveBeenCalled();
  expect(operations.insert).not.toHaveBeenCalled();
  expect(operations.applyAction).not.toHaveBeenCalled();
});

test('consulta en el alcance de la sesión y valida los filtros', async () => {
  expect((await GET(await request(bilbao, 'GET', undefined, '?sucursal=pt'))).status).toBe(403);
  expect((await GET(await request(admin, 'GET', undefined, '?mes=2026-13'))).status).toBe(400);
  expect(operations.list).not.toHaveBeenCalled();
  operations.list.mockResolvedValueOnce(Array.from({ length: 51 }, (_, index) => ({ id: index })));
  const res = await GET(await request(bilbao, 'GET', undefined, '?mes=2022-06&pagina=2'));
  expect(res.status).toBe(200);
  expect(res.headers.get('Cache-Control')).toBe('private, no-store');
  const payload = await res.json();
  expect(payload.mermas).toHaveLength(50);
  expect(payload.hayMas).toBe(true);
  expect(operations.list).toHaveBeenCalledWith('bilbao', '2022-06', 2);
  expect((await GET(await request(admin))).status).toBe(200);
  expect(operations.list).toHaveBeenLastCalledWith(null, null, 1);
});

test('registra campos válidos con sucursal normalizada y sin confiar en datos de control', async () => {
  expect((await POST(await request(bilbao, 'POST', { ...draft, sucursal: 'Pt' }))).status).toBe(403);
  expect((await POST(await request(admin, 'POST', draft))).status).toBe(400);
  for (const invalid of [{ monto: 0 }, { monto: 0.5 }, { monto: '500' }, { monto: Number.MAX_SAFE_INTEGER + 1 },
    { fecha: '2022-02-31' }, { fecha: '2019-12-31' }, { fecha: '2999-01-01' }, { producto: ' ' }, { tipo: 'x'.repeat(121) }]) {
    const res = await POST(await request(bilbao, 'POST', { ...draft, ...invalid }));
    expect(res.status).toBe(400);
    expect((await res.json()).errors).toHaveProperty(Object.keys(invalid)[0]);
  }
  expect(operations.insert).not.toHaveBeenCalled();
  const res = await POST(await request(bilbao, 'POST', { ...draft, mes: 1, creadoPor: 'otro', estado: 'anulada' }));
  expect(res.status).toBe(201);
  expect(await res.json()).toEqual({ id });
  expect(operations.insert).toHaveBeenCalledWith({ ...fields, requestId, sucursal: 'bilbao' });
});

test('distingue las solicitudes locales de las acciones administrativas y valida las correcciones', async () => {
  expect((await PATCH(await request(bilbao, 'PATCH', { ...change, sucursal: 'pt' }))).status).toBe(403);
  expect((await PATCH(await request(bilbao, 'PATCH', { ...change, accion: 'anular' }))).status).toBe(403);
  expect((await PATCH(await request(admin, 'PATCH', change))).status).toBe(403);
  expect((await PATCH(await request(admin, 'PATCH', { ...change, accion: 'corregir' }))).status).toBe(400);
  expect(operations.applyAction).not.toHaveBeenCalled();

  const result = await PATCH(await request(bilbao, 'PATCH', change));
  expect(result.status).toBe(200);
  expect(await result.json()).toEqual({ ok: true });
  expect(operations.applyAction).toHaveBeenLastCalledWith({
    id, sucursal: 'bilbao', revision: 1, accion: 'solicitar_correccion', motivo: 'Revisar el monto', cambios: null,
  });
  expect((await PATCH(await request(admin, 'PATCH', { ...draft, ...change, accion: 'corregir' }))).status).toBe(200);
  expect(operations.applyAction).toHaveBeenLastCalledWith({
    id, sucursal: null, revision: 1, accion: 'corregir', motivo: 'Revisar el monto', cambios: fields,
  });
});

test('devuelve un conflicto explícito cuando la revisión cambió o el período está cerrado', async () => {
  for (const code of ['stale', 'period_closed', 'invalid_state'] as const) {
    operations.applyAction.mockRejectedValueOnce(new RecordsStoreError(code));
    const result = await PATCH(await request(admin, 'PATCH', { ...change, accion: 'anular' }));
    expect(result.status).toBe(409);
    expect(await result.json()).toMatchObject({ code });
  }
});
