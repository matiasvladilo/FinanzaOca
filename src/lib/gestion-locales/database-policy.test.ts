// @vitest-environment node
import { readFileSync } from 'node:fs';
import { PGlite, type Transaction } from '@electric-sql/pglite';
import { exportJWK, generateKeyPair, jwtVerify } from 'jose';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import type { SessionUser } from '@/lib/auth';
import { signSession } from '@/lib/session';
import { createRecordsTokenIssuer } from './access-token';
import { getRecordsActor, recordsClaims } from './authorization';

vi.mock('server-only', () => ({}));

const admin = recordsClaims(getRecordsActor({ username: 'admin-prueba', role: 'admin' })!);
const laReina = recordsClaims(getRecordsActor({ username: 'reina-prueba', role: 'local', sucursal: 'La Reina' })!);
const bilbao = recordsClaims(getRecordsActor({ username: 'bilbao-prueba', role: 'local', sucursal: 'Bilbao' })!);
const pv = recordsClaims(getRecordsActor({ username: 'pv-prueba', role: 'local', sucursal: 'PV' })!);
const select = 'SELECT branch, amount FROM gestion_locales_test.records ORDER BY branch';

let db: PGlite;

beforeAll(async () => {
  db = await PGlite.create('memory://');
  const sql = readFileSync(new URL('./test-fixtures/branch-policy.sql', import.meta.url), 'utf8');
  await db.exec(sql);
}, 15000);

afterAll(async () => {
  await db?.close();
});

function asRole<T>(claims: object | null, fn: (tx: Transaction) => Promise<T>, role: 'anon' | 'authenticated' = 'authenticated') {
  return db.transaction(async (tx) => {
    await tx.exec(role === 'anon' ? 'SET LOCAL ROLE anon' : 'SET LOCAL ROLE authenticated');
    if (claims) await tx.query("SELECT set_config('request.jwt.claims', $1, true)", [JSON.stringify(claims)]);
    const result = await fn(tx);
    await tx.rollback();
    return result;
  });
}

test('las lecturas se ejecutan bajo RLS y con un rol sin bypass', async () => {
  const result = await asRole(admin, (tx) => tx.query(
    "SELECT current_user AS actor, rolbypassrls AS bypass, row_security_active('gestion_locales_test.records') AS rls FROM pg_roles WHERE rolname = current_user",
  ));
  expect(result.rows).toEqual([{ actor: 'authenticated', bypass: false, rls: true }]);
});

test('administrador lee ambas sucursales y puede actualizar una de ellas', async () => {
  const { rows } = await asRole(admin, (tx) => tx.query(select));
  expect(rows).toEqual([{ branch: 'bilbao', amount: 2000 }, { branch: 'la-reina', amount: 1000 }]);
  const changed = await asRole(admin, (tx) => tx.query(
    "UPDATE gestion_locales_test.records SET amount = 2500 WHERE branch = 'bilbao' RETURNING amount",
  ));
  expect(changed.rows).toEqual([{ amount: 2500 }]);
});

test('dos locales leen filas distintas y un tercero no recibe filas', async () => {
  expect((await asRole(laReina, (tx) => tx.query(select))).rows).toEqual([{ branch: 'la-reina', amount: 1000 }]);
  expect((await asRole(bilbao, (tx) => tx.query(select))).rows).toEqual([{ branch: 'bilbao', amount: 2000 }]);
  expect((await asRole(pv, (tx) => tx.query(select))).rows).toEqual([]);
});

test('la sesión se convierte en claims verificables que limitan las filas en PostgreSQL', async () => {
  const projectRef = 'abcdefghijklmnopqrst';
  const { privateKey, publicKey } = await generateKeyPair('ES256', { extractable: true });
  const issue = await createRecordsTokenIssuer({
    projectRef,
    signingKey: { ...await exportJWK(privateKey), kid: 'a0198a90-2a00-4c53-a636-96ba1c9c34e0' },
  });
  const usersAndBranches: [SessionUser, string[]][] = [
    [{ username: 'admin-prueba', role: 'admin' }, ['bilbao', 'la-reina']],
    [{ username: 'bilbao-prueba', role: 'local', sucursal: 'Bilbao' }, ['bilbao']],
    [{ username: 'reina-prueba', role: 'local', sucursal: 'La Reina' }, ['la-reina']],
  ];
  vi.stubEnv('SESSION_SECRET', 'secreto-exclusivo-para-pruebas-gestiones');
  try {
    for (const [user, branches] of usersAndBranches) {
      const jwt = await issue(await signSession(user));
      const { payload } = await jwtVerify(jwt!, publicKey, {
        issuer: `https://${projectRef}.supabase.co/auth/v1`, audience: 'authenticated', algorithms: ['ES256'],
      });
      const result = await asRole(payload, (tx) => tx.query<{ branch: string }>(select));
      expect(result.rows.map((row) => row.branch)).toEqual(branches);
    }
  } finally {
    vi.unstubAllEnvs();
  }
});

test('falla cerrado sin claims del módulo y deniega el rol anónimo', async () => {
  const otherPurpose = { ...admin, finanza_oca: { ...admin.finanza_oca, purpose: 'otro-modulo' } };
  expect((await asRole(otherPurpose, (tx) => tx.query(select))).rows).toEqual([]);
  expect((await asRole(null, (tx) => tx.query(select))).rows).toEqual([]);
  await expect(asRole(null, (tx) => tx.query(select), 'anon')).rejects.toMatchObject({ code: '42501' });

  for (const sql of [
    "INSERT INTO gestion_locales_test.records (branch, amount) VALUES ('bilbao', 20)",
    'UPDATE gestion_locales_test.records SET amount = 20',
    'DELETE FROM gestion_locales_test.records',
  ]) {
    await expect(asRole(null, (tx) => tx.query(sql), 'anon')).rejects.toMatchObject({ code: '42501' });
  }
});

test('la inserción local usa el actor autenticado y exige la sucursal propia', async () => {
  const insert = 'INSERT INTO gestion_locales_test.records (branch, amount) VALUES ($1, 600) RETURNING created_by';
  const result = await asRole(laReina, (tx) => tx.query(insert, ['la-reina']));
  expect(result.rows).toEqual([{ created_by: 'reina-prueba' }]);
  await expect(asRole(laReina, (tx) => tx.query(insert, ['bilbao']))).rejects.toMatchObject({ code: '42501' });
  await expect(asRole(null, (tx) => tx.query(insert, ['la-reina']))).rejects.toMatchObject({ code: '42501' });
});

test('el administrador puede insertar en cualquier sucursal registrada', async () => {
  const result = await asRole(admin, (tx) => tx.query(
    "INSERT INTO gestion_locales_test.records (branch, amount) VALUES ('pv', 700) RETURNING branch, created_by",
  ));
  expect(result.rows).toEqual([{ branch: 'pv', created_by: 'admin-prueba' }]);
});

test('un local solo actualiza filas propias y no puede reasignar sucursal', async () => {
  const update = 'UPDATE gestion_locales_test.records SET amount = 1500 WHERE branch = $1 RETURNING amount';
  expect((await asRole(laReina, (tx) => tx.query(update, ['la-reina']))).rows).toEqual([{ amount: 1500 }]);
  expect((await asRole(laReina, (tx) => tx.query(update, ['bilbao']))).rows).toEqual([]);
  await expect(asRole(laReina, (tx) => tx.query("UPDATE gestion_locales_test.records SET branch = 'bilbao'")))
    .rejects.toMatchObject({ code: '42501' });
});

test('ni siquiera un administrador puede atribuir la creación a otro usuario o borrar registros', async () => {
  await expect(asRole(admin, (tx) => tx.query(
    "INSERT INTO gestion_locales_test.records (branch, amount, created_by) VALUES ('bilbao', 20, 'otro-usuario')",
  ))).rejects.toMatchObject({ code: '42501' });
  await expect(asRole(admin, (tx) => tx.query('DELETE FROM gestion_locales_test.records')))
    .rejects.toMatchObject({ code: '42501' });
});
