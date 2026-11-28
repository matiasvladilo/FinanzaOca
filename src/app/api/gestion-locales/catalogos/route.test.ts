// @vitest-environment node
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { SessionUser } from '@/lib/auth';
import { CATALOGO_API_PATH } from '@/lib/gestion-locales/catalogo-contract';
import { signSession } from '@/lib/session';
import { SESSION_COOKIE, SESSION_UI_COOKIE } from '@/lib/session-cookies';
import { GET, PATCH, POST } from './route';

const { openCatalogoStore, list, create, resolve } = vi.hoisted(() => {
  const list = vi.fn();
  const create = vi.fn();
  const resolve = vi.fn();
  return { openCatalogoStore: vi.fn(async () => ({ list, create, resolve })), list, create, resolve };
});

vi.mock('@/lib/gestion-locales/catalogo-store', () => ({
  openCatalogoStore,
  CatalogoStoreError: class extends Error {
    constructor(readonly code: string) { super(code); }
  },
}));

const admin: SessionUser = { username: 'admin-prueba', role: 'admin' };
const bilbao: SessionUser = { username: 'bilbao-prueba', role: 'local', sucursal: 'Bilbao' };
const uuid = '11111111-2222-4333-8444-555555555555';

beforeEach(() => {
  vi.stubEnv('SESSION_SECRET', 'secreto-exclusivo-para-pruebas-catalogos');
  vi.clearAllMocks();
  list.mockResolvedValue([]);
  create.mockResolvedValue('nueva-id');
  resolve.mockResolvedValue(undefined);
});
afterEach(() => vi.unstubAllEnvs());

async function request(user?: SessionUser, query = '', body?: object, method = 'POST') {
  const req = new NextRequest('http://127.0.0.1:3100' + CATALOGO_API_PATH + query, body ? {
    method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  } : undefined);
  if (user) req.cookies.set(SESSION_COOKIE, (await signSession(user))!);
  req.cookies.set(SESSION_UI_COOKIE, JSON.stringify(admin));
  return req;
}

test('exige la sesión firmada aunque la cookie de interfaz indique admin', async () => {
  expect((await GET(await request(undefined, '?catalogo=proveedor'))).status).toBe(401);
  expect(openCatalogoStore).not.toHaveBeenCalled();
});

test('rechaza un catálogo desconocido o ausente', async () => {
  expect((await GET(await request(bilbao, '?catalogo=inventado'))).status).toBe(400);
  expect((await GET(await request(bilbao))).status).toBe(400);
  expect(list).not.toHaveBeenCalled();
});

test('lista las entradas de un catálogo', async () => {
  const response = await GET(await request(bilbao, '?catalogo=proveedor'));
  expect(response.status).toBe(200);
  expect(list).toHaveBeenCalledWith('proveedor');
});

test('un local crea una entrada con el valor normalizado', async () => {
  const response = await POST(await request(bilbao, '', { catalogo: 'proveedor', valor: '  Molinos  del Sur ' }));
  expect(response.status).toBe(201);
  expect(create).toHaveBeenCalledWith('proveedor', 'Molinos del Sur');
});

test('rechaza un valor vacío o demasiado largo al crear', async () => {
  expect((await POST(await request(bilbao, '', { catalogo: 'proveedor', valor: '   ' }))).status).toBe(400);
  expect((await POST(await request(bilbao, '', { catalogo: 'tipo_merma', valor: 'A'.repeat(121) }))).status).toBe(400);
  expect(create).not.toHaveBeenCalled();
});

test('solo un administrador resuelve una entrada', async () => {
  const cuerpo = { id: uuid, estado: 'aprobado', motivo: 'Correcto' };
  expect((await PATCH(await request(bilbao, '', cuerpo, 'PATCH'))).status).toBe(403);
  expect(resolve).not.toHaveBeenCalled();

  expect((await PATCH(await request(admin, '', cuerpo, 'PATCH'))).status).toBe(200);
  expect(resolve).toHaveBeenCalledWith({ id: uuid, estado: 'aprobado', destino: null, motivo: 'Correcto' });
});

test('rechaza una resolución sin motivo', async () => {
  const response = await PATCH(await request(admin, '', { id: uuid, estado: 'aprobado', motivo: ' ' }, 'PATCH'));
  expect(response.status).toBe(400);
  expect(resolve).not.toHaveBeenCalled();
});

test('distingue un duplicado real de cualquier otro fallo', async () => {
  const { CatalogoStoreError } = await import('@/lib/gestion-locales/catalogo-store');
  const cuerpo = { catalogo: 'proveedor', valor: 'Molinos del Sur' };

  create.mockRejectedValueOnce(new CatalogoStoreError('duplicate'));
  const duplicado = await POST(await request(bilbao, '', cuerpo));
  expect(duplicado.status).toBe(409);
  expect((await duplicado.json()).message).toMatch(/ya existe/i);

  // Un relay caído no es un duplicado: decirlo manda a buscar al lugar
  // equivocado, que es exactamente lo que pasó en la primera prueba manual.
  create.mockRejectedValueOnce(new CatalogoStoreError('upstream'));
  const caido = await POST(await request(bilbao, '', cuerpo));
  expect(caido.status).toBe(503);
  expect((await caido.json()).message).not.toMatch(/ya existe/i);
});
