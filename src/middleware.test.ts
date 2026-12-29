// @vitest-environment node
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { SessionUser } from '@/lib/auth';
import { signSession } from '@/lib/session';
import { SESSION_COOKIE } from '@/lib/session-cookies';
import { middleware } from './middleware';

const origin = 'http://localhost:3100';
const admin: SessionUser = { username: 'admin-prueba', role: 'admin' };
const local: SessionUser = { username: 'local-prueba', role: 'local', sucursal: 'Bilbao' };
const legacy: SessionUser = { username: 'usuario-prueba', role: 'usuario' };
const production: SessionUser = { username: 'produccion-prueba', role: 'produccion' };

beforeEach(() => vi.stubEnv('SESSION_SECRET', 'secreto-exclusivo-para-pruebas-gestiones'));
afterEach(() => vi.unstubAllEnvs());

async function request(path: string, user?: SessionUser) {
  const req = new NextRequest(new URL(path, origin));
  if (user) req.cookies.set(SESSION_COOKIE, (await signSession(user))!);
  return middleware(req);
}

describe('navegación entre áreas', () => {
  test.each(['/areas', '/registros'])('redirige %s a login si falta una sesión válida', async (path) => {
    expect((await request(path)).headers.get('location')).toBe(origin + '/login');
  });

  test.each([
    [admin, '/areas'], [admin, '/registros'],
    [local, '/areas'], [local, '/registros'], [local, '/registros/historial'],
  ])('autoriza perfiles con acceso a %s en %s', async (user, path) => {
    expect((await request(path, user)).headers.get('location')).toBeNull();
  });

  test.each([
    [legacy, '/areas', '/'], [legacy, '/registros', '/'],
    [production, '/areas', '/produccion'], [production, '/registros', '/produccion'],
    [{ ...local, sucursal: undefined }, '/registros', '/ventas'],
    [local, '/registros-externo', '/ventas'],
    [local, '/', '/ventas'], [local, '/merma', '/ventas'],
  ])('conserva las restricciones de %s para %s', async (user, path, target) => {
    expect((await request(path, user)).headers.get('location')).toBe(origin + target);
  });

  test('conserva las rutas financieras actuales', async () => {
    expect((await request('/', admin)).headers.get('location')).toBeNull();
    expect((await request('/ventas', local)).headers.get('location')).toBeNull();
    expect((await request('/api/presupuesto', local)).headers.get('location')).toBeNull();
    expect((await request('/produccion', production)).headers.get('location')).toBeNull();
  });

  test('deja que la API del panel devuelva sus propios errores de autorización JSON', async () => {
    const path = '/api/gestion-locales/administracion';
    expect((await request(path)).headers.get('location')).toBeNull();
    expect((await request(path, local)).headers.get('location')).toBeNull();
  });

  test('la cookie de interfaz no concede acceso a las áreas', async () => {
    const req = new NextRequest(new URL('/registros', origin));
    req.cookies.set(SESSION_COOKIE, (await signSession(legacy))!);
    req.cookies.set('session_ui', JSON.stringify(admin));
    expect((await middleware(req)).headers.get('location')).toBe(origin + '/');
  });
});
