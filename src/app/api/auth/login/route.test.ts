// @vitest-environment node
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { validateCredentials, type User } from '@/lib/auth';
import { verifySession } from '@/lib/session';
import { SESSION_COOKIE } from '@/lib/session-cookies';
import { POST } from './route';

vi.mock('@/lib/auth', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/auth')>(),
  validateCredentials: vi.fn(),
}));

beforeEach(() => vi.stubEnv('SESSION_SECRET', 'secreto-exclusivo-para-pruebas-gestiones'));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

function login() {
  return POST(new NextRequest('http://localhost:3100/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username: 'prueba', password: 'solo-pruebas' }),
  }));
}

test.each([
  ['admin', undefined, '/areas'],
  ['local', 'Bilbao', '/areas'],
  ['local', undefined, '/ventas'],
  ['usuario', undefined, '/'],
  ['produccion', undefined, '/produccion'],
] as const)('emite la sesión existente para %s y dirige a %s %s', async (role, sucursal, redirectTo) => {
  const user: User = { username: 'prueba', password: 'solo-pruebas', role, sucursal };
  vi.mocked(validateCredentials).mockReturnValue(user);
  const response = await login();
  const cookie = response.cookies.get(SESSION_COOKIE);

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ ok: true, redirectTo });
  expect(cookie?.httpOnly).toBe(true);
  expect(await verifySession(cookie?.value)).toMatchObject({ username: user.username, role, sucursal });
});

test('una contraseña inválida conserva la respuesta 401 sin una sesión', async () => {
  vi.mocked(validateCredentials).mockReturnValue(null);
  const response = await login();
  expect(response.status).toBe(401);
  expect(response.cookies.has(SESSION_COOKIE)).toBe(false);
});
