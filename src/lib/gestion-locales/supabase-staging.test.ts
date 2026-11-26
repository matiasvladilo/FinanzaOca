// @vitest-environment node
import { randomBytes } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { decodeJwt, generateKeyPair, importJWK, SignJWT, type JWK } from 'jose';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import type { SessionUser } from '@/lib/auth';
import { signSession } from '@/lib/session';
import { createRecordsTokenIssuer } from './access-token';

vi.mock('server-only', () => ({}));

const projectRef = 'mjvauumikbzgensszcuj';
const parent = 'xxmiujtywnnlqmekakzq';
const endpoint = `https://${projectRef}.supabase.co/rest/v1/gestion_locales_access_probe`;
const bilbao: SessionUser = { username: 'bilbao-prueba', role: 'local', sucursal: 'Bilbao' };

describe.skipIf(process.env.GESTION_LOCALES_STAGING_PROBE !== '1')('Data API de la rama de pruebas', () => {
  let config: { projectRef: string; parent: string; publishable: string; signingKey: JWK };
  let issue: Awaited<ReturnType<typeof createRecordsTokenIssuer>>;

  beforeAll(async () => {
    const file = join(homedir(), '.supabase', `finanzaoca-staging-${projectRef}.json`);
    const stat = lstatSync(file);
    if (!stat.isFile() || (stat.mode & 0o077) !== 0) throw new Error('El archivo privado de staging tiene permisos inesperados.');
    config = JSON.parse(readFileSync(file, 'utf8'));
    if (config.projectRef !== projectRef || config.parent !== parent || !/^sb_publishable_/.test(config.publishable)) {
      throw new Error('La configuración debe pertenecer exclusivamente a la rama Supabase verificada.');
    }
    issue = await createRecordsTokenIssuer({ projectRef, signingKey: config.signingKey });
    vi.stubEnv('SESSION_SECRET', randomBytes(48).toString('hex'));
  });
  afterAll(() => vi.unstubAllEnvs());

  async function request(jwt: string | null, query = '', method = 'GET', body?: object) {
    const headers: Record<string, string> = { apikey: config.publishable };
    if (jwt) headers.Authorization = 'Bearer ' + jwt;
    if (body) {
      headers['Content-Type'] = 'application/json';
      headers.Prefer = 'return=representation';
    }
    const response = await fetch(endpoint + query, {
      headers, method, body: body ? JSON.stringify(body) : undefined,
      redirect: 'error', signal: AbortSignal.timeout(8000),
    });
    return { status: response.status, data: await response.json().catch(() => null) };
  }

  async function mint(user: SessionUser) {
    const jwt = await issue(await signSession(user));
    if (!jwt) throw new Error('No se pudo derivar el token de la sesión de prueba.');
    return jwt;
  }

  const scopeCases: [SessionUser, string[]][] = [
    [{ username: 'admin-prueba', role: 'admin' }, ['bilbao', 'la-reina']],
    [bilbao, ['bilbao']],
    [{ username: 'reina-prueba', role: 'local', sucursal: 'La Reina' }, ['la-reina']],
  ];

  test.each(scopeCases)('la API aplica los permisos de lectura para %o', async (user, expected) => {
    const result = await request(await mint(user), '?select=branch&order=branch.asc');
    expect(result.status).toBe(200);
    expect(result.data).toEqual(expected.map(branch => ({ branch })));
  }, 15000);

  test('la API acepta una actualización propia y bloquea una escritura ajena', async () => {
    const jwt = await mint(bilbao);
    const own = await request(jwt, '?branch=eq.bilbao&select=branch', 'PATCH', { amount: 2000 });
    expect(own.status).toBe(200);
    expect(own.data).toEqual([{ branch: 'bilbao' }]);

    const other = await request(jwt, '?branch=eq.la-reina&select=branch', 'PATCH', { amount: 1000 });
    expect(other.status).toBe(200);
    expect(other.data).toEqual([]);
    const denied = await request(jwt, '', 'POST', { branch: 'la-reina', amount: 901 });
    expect(denied.status).toBe(403);
    expect(denied.data?.code).toBe('42501');
  }, 15000);

  test('la Data API rechaza la sesión anónima, la firma ajena y el token vencido', async () => {
    const claims = decodeJwt(await mint(bilbao));
    const { privateKey: differentKey } = await generateKeyPair('ES256');
    const stageKey = await importJWK(config.signingKey, 'ES256');
    const header = { alg: 'ES256', typ: 'JWT', kid: config.signingKey.kid };
    const [wrongSignature, expired] = await Promise.all([
      new SignJWT(claims).setProtectedHeader(header).sign(differentKey),
      new SignJWT(claims).setProtectedHeader(header)
        .setExpirationTime(Math.floor(Date.now() / 1000) - 120).sign(stageKey),
    ]);
    const [anonymous, wrong, timedOut] = await Promise.all([
      request(null), request(wrongSignature), request(expired),
    ]);
    expect([401, 403]).toContain(anonymous.status);
    expect(wrong.status).toBe(401);
    expect(timedOut.status).toBe(401);
  }, 15000);
});
