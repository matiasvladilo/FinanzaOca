// @vitest-environment node
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { SessionUser } from '@/lib/auth';
import { CATALOGO_API_PATH } from '@/lib/gestion-locales/catalogo-contract';
import { signSession } from '@/lib/session';
import { SESSION_COOKIE, SESSION_UI_COOKIE } from '@/lib/session-cookies';
import { DELETE, GET, PATCH, POST } from './route';

const { openCatalogoStore, list, create, resolve, assignType, save, setAvailability, remove, call } = vi.hoisted(() => {
  const list = vi.fn();
  const create = vi.fn();
  const resolve = vi.fn();
  const assignType = vi.fn();
  const save = vi.fn();
  const setAvailability = vi.fn();
  const remove = vi.fn();
  const call = vi.fn();
  return { openCatalogoStore: vi.fn(async () => ({ list, create, resolve, assignType, save, setAvailability, remove })), list, create, resolve, assignType, save, setAvailability, remove, call };
});

vi.mock('server-only', () => ({}));
vi.mock('@/lib/gestion-locales/records-staging', () => ({
  openRecordsRelay: async () => ({ call }),
  RecordsStoreError: class extends Error {},
}));
vi.mock('@/lib/gestion-locales/catalogo-store', () => ({
  openCatalogoStore,
  CatalogoStoreError: class extends Error {
    constructor(readonly code: string) { super(code); }
  },
}));

const admin: SessionUser = { username: 'admin-prueba', role: 'admin' };
const bilbao: SessionUser = { username: 'bilbao-prueba', role: 'local', sucursal: 'Bilbao' };
const uuid = '11111111-2222-4333-8444-555555555555';
const otherId = '11111111-2222-4333-8444-555555555556';
const guardarProducto = { operacion: 'guardar', catalogo: 'producto_merma', valor: '  Pan   Integral ', motivo: '  Inventario inicial ' };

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

test('acepta cambios sin motivo y documenta el tipo de acción', async () => {
  const sinMotivo = { operacion: 'guardar', catalogo: 'proveedor', valor: 'Molino' };
  expect((await POST(await request(admin, '', sinMotivo))).status).toBe(201);
  expect(save).toHaveBeenLastCalledWith(expect.objectContaining({ motivo: 'Alta administrativa' }));
  expect((await PATCH(await request(admin, '', { ...sinMotivo, id: uuid, revision: 1 }, 'PATCH'))).status).toBe(200);
  expect(save).toHaveBeenLastCalledWith(expect.objectContaining({ motivo: 'Edición de catálogo' }));
  expect((await PATCH(await request(admin, '', { id: uuid, estado: 'aprobado' }, 'PATCH'))).status).toBe(200);
  expect(resolve).toHaveBeenCalledWith({ id: uuid, estado: 'aprobado', destino: null, motivo: 'Aprobación de catálogo' });
  expect((await PATCH(await request(admin, '', { id: uuid, perteneceA: null }, 'PATCH'))).status).toBe(200);
  expect(assignType).toHaveBeenCalledWith({ id: uuid, tipo: null, motivo: 'Asignación de tipo de merma' });
});

test('solo un administrador cambia la disponibilidad con una revisión válida', async () => {
  const cambio = { operacion: 'disponibilidad', id: uuid, revision: 2, activo: false };
  expect((await PATCH(await request(bilbao, '', cambio, 'PATCH'))).status).toBe(403);
  expect((await PATCH(await request(admin, '', { ...cambio, revision: 0 }, 'PATCH'))).status).toBe(400);
  expect(setAvailability).not.toHaveBeenCalled();
  expect((await PATCH(await request(admin, '', cambio, 'PATCH'))).status).toBe(200);
  expect(setAvailability).toHaveBeenCalledWith({ id: uuid, revision: 2, activo: false });
});

test('solo un administrador elimina una entrada con su última revisión', async () => {
  const body = { id: uuid, revision: 2 };
  expect((await DELETE(await request(undefined, '', body, 'DELETE'))).status).toBe(401);
  expect((await DELETE(await request(bilbao, '', body, 'DELETE'))).status).toBe(403);
  expect((await DELETE(await request(admin, '', { ...body, revision: 0 }, 'DELETE'))).status).toBe(400);
  expect(remove).not.toHaveBeenCalled();
  expect((await DELETE(await request(admin, '', body, 'DELETE'))).status).toBe(200);
  expect(remove).toHaveBeenCalledWith(body);
});

test('explica por qué un tipo asociado a productos no se puede eliminar', async () => {
  const { CatalogoStoreError } = await import('@/lib/gestion-locales/catalogo-store');
  remove.mockRejectedValueOnce(new CatalogoStoreError('invalid_state'));
  const response = await DELETE(await request(admin, '', { id: uuid, revision: 1 }, 'DELETE'));
  expect(response.status).toBe(409);
  expect((await response.json()).message).toMatch(/productos asociados/);
});

test('una propuesta no puede volver a dar de alta una entrada inactiva', async () => {
  list.mockResolvedValue([{ id: uuid, valor: 'Molino', estado: 'inactivo', fusionadoEn: null }]);
  const response = await POST(await request(bilbao, '', { catalogo: 'proveedor', valor: '  Molinos ' }));
  expect(response.status).toBe(409);
  expect((await response.json()).message).toMatch(/inactiva/);
  expect(create).not.toHaveBeenCalled();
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

test('un administrador desde un formulario operativo sigue enviando una propuesta', async () => {
  const response = await POST(await request(admin, '', { catalogo: 'proveedor', valor: 'Molino' }));
  expect(response.status).toBe(201);
  expect(create).toHaveBeenCalledWith('proveedor', 'Molino');
  expect(save).not.toHaveBeenCalled();
});

test('un local no puede dar de alta ni editar una entrada administrativa', async () => {
  expect((await POST(await request(bilbao, '', guardarProducto))).status).toBe(403);
  expect((await PATCH(await request(bilbao, '', { ...guardarProducto, id: uuid, revision: 1 }, 'PATCH'))).status).toBe(403);
  expect(openCatalogoStore).not.toHaveBeenCalled();
});

test('un administrador da de alta un producto con un nombre, motivo y tipo normalizados', async () => {
  const tipo = 'a1111111-2222-4333-8444-555555555555';
  const response = await POST(await request(admin, '', { ...guardarProducto, perteneceA: tipo.toUpperCase() }));
  expect(response.status).toBe(201);
  expect(await response.json()).toEqual({ ok: true });
  expect(save).toHaveBeenCalledWith({
    catalogo: 'producto_merma', valor: 'Pan Integral', motivo: 'Inventario inicial',
    id: null, revision: null, tipo, cambiarTipo: true,
  });
  expect(create).not.toHaveBeenCalled();
});

test('al editar permite conservar la grafía propia o desvincular un tipo sin confundirlo con asignar', async () => {
  list.mockResolvedValue([
    { id: otherId, valor: 'Pán Integral', estado: 'descartado', fusionadoEn: uuid },
    { id: uuid, valor: 'Pán Integrals', estado: 'aprobado', fusionadoEn: null },
  ]);
  const response = await PATCH(await request(admin, '', { ...guardarProducto, id: uuid, revision: 2, perteneceA: null }, 'PATCH'));
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ ok: true });
  expect(save).toHaveBeenCalledWith({
    catalogo: 'producto_merma', valor: 'Pan Integral', motivo: 'Inventario inicial',
    id: uuid, revision: 2, tipo: null, cambiarTipo: true,
  });
  expect(assignType).not.toHaveBeenCalled();
  expect(resolve).not.toHaveBeenCalled();
});

test('la asignación de tipo existente mantiene su contrato', async () => {
  const response = await PATCH(await request(admin, '', { id: uuid, perteneceA: otherId, motivo: 'Clasificación' }, 'PATCH'));
  expect(response.status).toBe(200);
  expect(assignType).toHaveBeenCalledWith({ id: uuid, tipo: otherId, motivo: 'Clasificación' });
  expect(save).not.toHaveBeenCalled();
});

test('bloquea un equivalente de otro registro aunque lo preceda un descartado sin destino', async () => {
  list.mockResolvedValue([
    { id: 'descartada', valor: 'Pán Integral', estado: 'descartado', fusionadoEn: null },
    { id: otherId, valor: 'Pán Integrals', estado: 'aprobado', fusionadoEn: null },
  ]);
  const response = await PATCH(await request(admin, '', { ...guardarProducto, id: uuid, revision: 1 }, 'PATCH'));
  expect(response.status).toBe(409);
  expect((await response.json()).message).toContain('Pán Integrals');
  expect(save).not.toHaveBeenCalled();
});

test.each([
  ['POST', { perteneceA: 'no-uuid' }],
  ['POST', { catalogo: 'proveedor', perteneceA: null }],
  ['POST', { catalogo: 'inventado' }],
  ['POST', { valor: 'A'.repeat(241) }],
  ['POST', { valor: 'Pan\0Integral' }],
  ['POST', { motivo: 'A'.repeat(501) }],
  ['POST', { estado: 'aprobado' }],
  ['POST', { id: uuid, revision: 1 }],
  ['PATCH', { id: 'no-uuid', revision: 1 }],
  ['PATCH', { id: uuid, revision: '1' }],
  ['PATCH', { id: uuid, revision: 2147483647 }],
])('rechaza datos administrativos inválidos en %s (%j)', async (method, cambios) => {
  const body = { ...guardarProducto, ...cambios };
  const req = await request(admin, '', body, method);
  const result = await (method === 'PATCH' ? PATCH(req) : POST(req));
  expect(result.status).toBe(400);
  expect(openCatalogoStore).not.toHaveBeenCalled();
});

test.each([
  ['stale', 409, /actualiza/i],
  ['invalid_state', 409, /ya no se puede editar/i],
  ['duplicate', 409, /ya existe/i],
  ['not_found', 404, /no se encontró/i],
  ['invalid_input', 400, /revisa/i],
] as const)('traduce el resultado administrativo %s', async (code, status, message) => {
  const { CatalogoStoreError } = await import('@/lib/gestion-locales/catalogo-store');
  save.mockRejectedValueOnce(new CatalogoStoreError(code));
  const response = await PATCH(await request(admin, '', { ...guardarProducto, id: uuid, revision: 1 }, 'PATCH'));
  expect(response.status).toBe(status);
  expect((await response.json()).message).toMatch(message);
});

test('el store envía todas las claves de la operación y conserva el tipo por omisión', async () => {
  const { openCatalogoStore: openActualStore } = await vi.importActual<typeof import('@/lib/gestion-locales/catalogo-store')>('@/lib/gestion-locales/catalogo-store');
  const store = await openActualStore('sesión-de-prueba');
  await store.save({ catalogo: 'proveedor', valor: 'Molino', motivo: 'Alta', id: null, revision: null, tipo: null, cambiarTipo: false });
  expect(call).toHaveBeenLastCalledWith('/guardar', null, {
    p_catalogo: 'proveedor', p_valor: 'Molino', p_motivo: 'Alta', p_id: null, p_revision: null, p_tipo: null, p_cambiar_tipo: false,
  });
  await store.save({ catalogo: 'producto_merma', valor: 'Pan', motivo: 'Nuevo tipo', id: uuid, revision: 3, tipo: otherId, cambiarTipo: true });
  expect(call).toHaveBeenLastCalledWith('/guardar', null, {
    p_catalogo: 'producto_merma', p_valor: 'Pan', p_motivo: 'Nuevo tipo', p_id: uuid, p_revision: 3, p_tipo: otherId, p_cambiar_tipo: true,
  });
});

test('las categorías de gasto fijo solo las lista y crea un administrador', async () => {
  expect((await GET(await request(bilbao, '?catalogo=categoria_gasto_fijo'))).status).toBe(403);
  expect((await POST(await request(bilbao, '', { catalogo: 'categoria_gasto_fijo', valor: 'Gas' }))).status).toBe(403);
  expect(openCatalogoStore).not.toHaveBeenCalled();
  expect((await GET(await request(admin, '?catalogo=categoria_gasto_fijo'))).status).toBe(200);
});

test('un administrador que crea una categoría de gasto fijo la deja aprobada', async () => {
  const response = await POST(await request(admin, '', { catalogo: 'categoria_gasto_fijo', valor: ' Gas  licuado ' }));
  expect(response.status).toBe(201);
  expect(save).toHaveBeenCalledWith({
    catalogo: 'categoria_gasto_fijo', valor: 'Gas licuado', motivo: 'Creada desde Gastos fijos',
    id: null, revision: null, tipo: null, cambiarTipo: false,
  });
  expect(create).not.toHaveBeenCalled();
});
