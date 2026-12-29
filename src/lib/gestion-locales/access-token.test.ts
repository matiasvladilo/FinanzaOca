// @vitest-environment node
import { beforeAll, beforeEach, afterEach, expect, test, vi } from 'vitest';
import { exportJWK, generateKeyPair, jwtVerify, type JWK } from 'jose';
import { signSession, verifySession } from '@/lib/session';
import { createRecordsTokenIssuer } from './access-token';

vi.mock('server-only', () => ({}));

const projectRef = 'abcdefghijklmnopqrst';
const issuer = `https://${projectRef}.supabase.co/auth/v1`;
const local = { username: 'bilbao-prueba', role: 'local', sucursal: 'Bilbao', email: 'local@example.test' } as const;
const kid = 'a0198a90-2a00-4c53-a636-96ba1c9c34e0';
const now = new Date('2026-11-26T12:00:00Z');
const epoch = now.getTime() / 1000;
let key: JWK;
let publicKey: CryptoKey;
let issue: Awaited<ReturnType<typeof createRecordsTokenIssuer>>;

beforeAll(async () => {
  const pair = await generateKeyPair('ES256', { extractable: true });
  publicKey = pair.publicKey;
  key = { ...await exportJWK(pair.privateKey), kid };
  issue = await createRecordsTokenIssuer({ projectRef, signingKey: key });
});

beforeEach(() => {
  vi.stubEnv('SESSION_SECRET', 'secreto-exclusivo-para-pruebas-gestiones');
  vi.spyOn(Date, 'now').mockReturnValue(now.getTime());
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const verifyOptions = { issuer, audience: 'authenticated', algorithms: ['ES256'], currentDate: now };

test('firma solo los claims de alcance a partir de una sesión válida', async () => {
  const session = await signSession(local);
  const jwt = await issue(session);
  const { payload, protectedHeader } = await jwtVerify(jwt!, publicKey, verifyOptions);

  expect(protectedHeader).toEqual({ alg: 'ES256', typ: 'JWT', kid });
  expect(payload).toEqual({
    role: 'authenticated',
    finanza_oca: { purpose: 'gestion-locales', actor: 'bilbao-prueba', scope: 'local', branch: 'bilbao' },
    iss: issuer, aud: 'authenticated', iat: epoch, exp: epoch + 60,
  });
  expect(await verifySession(session)).toEqual(local);
});

test('el administrador usa el rol SQL autenticado con alcance administrativo de la aplicación', async () => {
  const jwt = await issue(await signSession({ username: 'admin-prueba', role: 'admin' }));
  const { payload } = await jwtVerify(jwt!, publicKey, verifyOptions);
  expect(payload).toMatchObject({
    role: 'authenticated',
    finanza_oca: { scope: 'admin', actor: 'admin-prueba' },
  });
});

test('el token no dura más que la sesión de FinanzaOca', async () => {
  const jwt = await issue(await signSession(local, 7.5));
  const { payload } = await jwtVerify(jwt!, publicKey, verifyOptions);
  expect(payload.exp).toBe(epoch + 7);
  const later = new Date(now.getTime() + 8_000);
  await expect(jwtVerify(jwt!, publicKey, { ...verifyOptions, currentDate: later })).rejects.toMatchObject({ code: 'ERR_JWT_EXPIRED' });
});

test('deniega sesiones ausentes, inválidas, vencidas y perfiles fuera del módulo', async () => {
  expect(await issue(undefined)).toBeNull();
  expect(await issue('sesion-no-valida')).toBeNull();
  expect(await issue(await signSession(local, -1))).toBeNull();
  expect(await issue(await signSession({ ...local, role: 'usuario' }))).toBeNull();
  expect(await issue(await signSession({ ...local, sucursal: undefined }))).toBeNull();
});

test('un emisor de otro proyecto y una firma de otra clave fallan al verificar', async () => {
  const jwt = await issue(await signSession(local));
  const other = await generateKeyPair('ES256');
  await expect(jwtVerify(jwt!, publicKey, {
    ...verifyOptions, issuer: 'https://tsrqponmlkjihgfedcba.supabase.co/auth/v1',
  })).rejects.toMatchObject({ code: 'ERR_JWT_CLAIM_VALIDATION_FAILED' });
  await expect(jwtVerify(jwt!, other.publicKey, verifyOptions)).rejects.toMatchObject({ code: 'ERR_JWS_SIGNATURE_VERIFICATION_FAILED' });
});

test('rechaza configuración sin referencia válida, clave privada o identificador de clave', async () => {
  await expect(createRecordsTokenIssuer({ projectRef: 'invalid.example', signingKey: key })).rejects.toThrow();
  await expect(createRecordsTokenIssuer({
    projectRef, signingKey: { ...key, d: undefined },
  })).rejects.toThrow();
  await expect(createRecordsTokenIssuer({
    projectRef, signingKey: { ...key, kid: undefined },
  })).rejects.toThrow();
});

test('emite un token separado de lectura de Producción solo al perfil existente', async () => {
  const session = await signSession({ username: 'produccion-prueba', role: 'produccion' });
  expect(await issue(session)).toBeNull();
  expect(await issue(await signSession(local), 'production-analysis')).toBeNull();
  const jwt = await issue(session, 'production-analysis');
  const { payload } = await jwtVerify(jwt!, publicKey, verifyOptions);
  expect(payload.finanza_oca).toEqual({
    purpose: 'gestion-locales-analisis-produccion', actor: 'produccion-prueba', scope: 'produccion',
  });
  expect(payload.exp).toBe(epoch + 60);
});

test('el propósito gasto-fijo-lectura firma sin sesión, con claims fijos y 60 segundos', async () => {
  const token = await issue(undefined, 'gasto-fijo-lectura');
  expect(token).toBeTypeOf('string');
  const { payload } = await jwtVerify(token!, publicKey, verifyOptions);
  expect(payload.finanza_oca).toEqual({ purpose: 'gestion-locales-gasto-fijo-lectura', scope: 'servicio', actor: 'informes' });
  expect(payload.exp! - payload.iat!).toBe(60);
});
