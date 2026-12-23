// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { PGlite, type Transaction } from '@electric-sql/pglite';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { recordsClaims } from './authorization';

const admin = recordsClaims({ username: 'admin-prueba', role: 'admin' });
const bilbao = recordsClaims({ username: 'bilbao-prueba', role: 'local', branch: 'bilbao' });
const consolidar = 'SELECT public.gestion_locales_factura_consolidar($1, $2, $3)';
let db: PGlite;

beforeAll(async () => {
  db = await PGlite.create('memory://');
  await db.exec(`
    CREATE ROLE anon NOLOGIN NOBYPASSRLS;
    CREATE ROLE authenticated NOLOGIN NOBYPASSRLS;
    CREATE ROLE service_role NOLOGIN BYPASSRLS;
    CREATE ROLE migration_owner NOLOGIN NOBYPASSRLS;
    GRANT CREATE ON DATABASE postgres TO migration_owner;
    GRANT USAGE, CREATE ON SCHEMA public TO migration_owner;
    SET ROLE migration_owner;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public
      GRANT ALL ON TABLES TO anon, authenticated, service_role;
    ALTER DEFAULT PRIVILEGES GRANT ALL ON FUNCTIONS TO anon, authenticated, service_role;
  `);
  for (const migration of [
    '20261126142536_gestion_locales_facturas',
    '20261126150606_gestion_locales_facturas_pago',
    '20261126205332_gestion_locales_facturas_acciones',
    '20261126210122_gestion_locales_facturas_periodo_scope',
    '20261223120000_gestion_locales_facturas_consolidacion',
  ]) {
    await db.exec(readFileSync(new URL(`../../../supabase/migrations/${migration}.sql`, import.meta.url), 'utf8'));
  }
  await db.exec('RESET ROLE');
}, 15000);

afterAll(async () => { await db?.close(); });

function asRole<T>(claims: object, query: (tx: Transaction) => Promise<T>) {
  return db.transaction(async (tx) => {
    await tx.exec('SET LOCAL ROLE authenticated');
    await tx.query("SELECT set_config('request.jwt.claims', $1, true)", [JSON.stringify(claims)]);
    return query(tx);
  });
}

async function create() {
  const { rows } = await asRole(admin, (tx) => tx.query<{ id: string }>(`
    INSERT INTO public.gestion_locales_facturas
      (branch, fecha, fecha_emision, tipo, proveedor, total_factura, request_id)
    VALUES ('bilbao', '2040-10-30', '2040-10-28', 'GASTO', 'Proveedor de prueba', 12000, $1) RETURNING id
  `, [randomUUID()]));
  return rows[0].id;
}

async function state(id: string) {
  const { rows } = await db.query<Record<string, unknown>>(`
    SELECT consolidada_en IS NOT NULL AS consolidada, consolidada_por, revision, updated_at
    FROM public.gestion_locales_facturas WHERE id = $1
  `, [id]);
  return rows[0];
}

test('el administrador consolida y desconsolida sin tocar revisión ni updated_at', async () => {
  const id = await create();
  const before = await state(id);
  await asRole(admin, (tx) => tx.query(consolidar, [id, 'bilbao', true]));
  expect(await state(id)).toEqual({ ...before, consolidada: true, consolidada_por: 'admin-prueba' });
  await asRole(admin, (tx) => tx.query(consolidar, [id, 'bilbao', false]));
  expect(await state(id)).toEqual({ ...before, consolidada: false, consolidada_por: null });
});

test('un local no puede consolidar, ni siquiera en su sucursal', async () => {
  const id = await create();
  await expect(asRole(bilbao, (tx) => tx.query(consolidar, [id, 'bilbao', true]))).rejects.toBeDefined();
  expect((await state(id)).consolidada).toBe(false);
});

test('el cliente no puede escribir las columnas directamente', async () => {
  const id = await create();
  await expect(asRole(admin, (tx) => tx.query(
    "UPDATE public.gestion_locales_facturas SET consolidada_en = now(), consolidada_por = 'x' WHERE id = $1", [id],
  ))).rejects.toBeDefined();
});

test('una factura de otra sucursal o inexistente responde not_found', async () => {
  const id = await create();
  await expect(asRole(admin, (tx) => tx.query(consolidar, [id, 'la-reina', true]))).rejects.toMatchObject({ code: 'P0002' });
  await expect(asRole(admin, (tx) => tx.query(consolidar, [randomUUID(), 'bilbao', true]))).rejects.toMatchObject({ code: 'P0002' });
});
