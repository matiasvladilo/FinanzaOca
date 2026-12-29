// @vitest-environment node
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { SessionUser } from '@/lib/auth';
import { requireAuth } from '@/lib/auth-api';
import { signSession } from '@/lib/session';
import { SESSION_COOKIE, SESSION_UI_COOKIE } from '@/lib/session-cookies';
import { getRecordsActor, recordsClaims, resolveRecordsBranch } from './authorization';

const admin: SessionUser = { username: 'Admin de pruebas', role: 'admin' };
const local: SessionUser = { username: 'Local de pruebas', role: 'local', sucursal: 'La Reina' };

beforeEach(() => vi.stubEnv('SESSION_SECRET', 'secreto-exclusivo-para-pruebas-gestiones'));
afterEach(() => vi.unstubAllEnvs());

test('un administrador puede consultar sin filtro o acotar a una sucursal conocida', () => {
  const actor = getRecordsActor(admin)!;
  expect(resolveRecordsBranch(actor, undefined)).toEqual({ ok: true, branch: null });
  expect(resolveRecordsBranch(actor, ' Producción ')).toEqual({ ok: true, branch: 'produccion' });
  expect(resolveRecordsBranch(actor, 'desconocida')).toEqual({ ok: false, reason: 'invalid-branch' });
});

test('el local hereda su sucursal y rechaza solicitudes para otra', () => {
  const actor = getRecordsActor(local)!;
  expect(resolveRecordsBranch(actor, undefined)).toEqual({ ok: true, branch: 'la-reina' });
  expect(resolveRecordsBranch(actor, 'LA-REINA')).toEqual({ ok: true, branch: 'la-reina' });
  expect(resolveRecordsBranch(actor, 'Bilbao')).toEqual({ ok: false, reason: 'outside-scope' });
});

test.each([
  { ...admin, username: ' ' },
  { ...local, sucursal: undefined },
  { ...local, sucursal: 'Desconocida' },
  { ...local, role: 'produccion' },
  { ...local, role: 'usuario' },
] satisfies SessionUser[])('deniega un perfil sin alcance válido: %o', (user) => {
  expect(getRecordsActor(user)).toBeNull();
});

test('deriva los claims de la cookie firmada aunque la cookie de interfaz indique otro perfil', async () => {
  const req = new NextRequest('http://localhost:3100/registros/facturas');
  req.cookies.set(SESSION_COOKIE, (await signSession(local))!);
  req.cookies.set(SESSION_UI_COOKIE, JSON.stringify(admin));
  const result = await requireAuth(req);
  if (!('user' in result)) throw new Error('Se esperaba una sesión verificada');
  const actor = getRecordsActor(result.user)!;
  expect(recordsClaims(actor)).toEqual({
    role: 'authenticated',
    finanza_oca: { purpose: 'gestion-locales', actor: local.username, scope: 'local', branch: 'la-reina' },
  });
});
