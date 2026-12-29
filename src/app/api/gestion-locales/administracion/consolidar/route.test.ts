// @vitest-environment node
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { SessionUser } from '@/lib/auth';
import { signSession } from '@/lib/session';
import { SESSION_COOKIE } from '@/lib/session-cookies';

const call = vi.hoisted(() => vi.fn<(path: string, query: unknown, body: unknown) => Promise<unknown>>());
vi.mock('server-only', () => ({}));
vi.mock('@/lib/gestion-locales/records-staging', () => ({
  RecordsStoreError: class extends Error {
    constructor(readonly code: string) { super(code); }
  },
  openRecordsRelay: vi.fn(async (_session: string, resource: string) => ({
    call: (path: string, query: unknown, body: unknown) => call(resource + path, query, body),
  })),
}));

const admin: SessionUser = { username: 'admin-prueba', role: 'admin' };
const local: SessionUser = { username: 'local-prueba', role: 'local', sucursal: 'Bilbao' };
const id = '00000000-0000-4000-8000-000000000001';
beforeEach(() => {
  vi.stubEnv('SESSION_SECRET', 'secreto-de-pruebas-del-panel-administrativo');
  call.mockReset().mockResolvedValue(null);
});
afterEach(() => vi.unstubAllEnvs());

async function post(body: unknown, user: SessionUser | null = admin) {
  const req = new NextRequest('http://127.0.0.1:3100/api/gestion-locales/administracion/consolidar', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  if (user) req.cookies.set(SESSION_COOKIE, (await signSession(user))!);
  const { POST } = await import('./route');
  return POST(req);
}

test('solo un administrador consolida', async () => {
  expect((await post({ id, sucursal: 'bilbao', consolidada: true }, null)).status).toBe(401);
  expect((await post({ id, sucursal: 'bilbao', consolidada: true }, local)).status).toBe(403);
  expect(call).not.toHaveBeenCalled();
});

test('rechaza datos inválidos sin tocar el relé', async () => {
  for (const body of [
    { id: 'no-uuid', sucursal: 'bilbao', consolidada: true },
    { id, sucursal: 'inexistente', consolidada: true },
    { id, sucursal: 'bilbao', consolidada: 'si' },
    { id, sucursal: 'bilbao' },
  ]) expect((await post(body)).status).toBe(400);
  expect(call).not.toHaveBeenCalled();
});

test('marca y desmarca a través de la función de la base', async () => {
  expect((await post({ id, sucursal: 'Bilbao', consolidada: true })).status).toBe(200);
  expect(call).toHaveBeenLastCalledWith('/facturas/consolidar', null, { p_id: id, p_sucursal: 'bilbao', p_consolidada: true });
  expect((await post({ id, sucursal: 'bilbao', consolidada: false })).status).toBe(200);
  expect(call.mock.lastCall?.[2]).toMatchObject({ p_consolidada: false });
});

test('traduce una factura inexistente a 404', async () => {
  const { RecordsStoreError } = await import('@/lib/gestion-locales/records-staging');
  call.mockRejectedValueOnce(new (RecordsStoreError as unknown as new (code: string) => Error)('not_found'));
  expect((await post({ id, sucursal: 'bilbao', consolidada: true })).status).toBe(404);
});
