// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { PGlite, type Transaction } from '@electric-sql/pglite';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { recordsClaims } from './authorization';

const admin = recordsClaims({ username: 'admin-prueba', role: 'admin' });
const bilbao = recordsClaims({ username: 'bilbao-prueba', role: 'local', branch: 'bilbao' });
const laReina = recordsClaims({ username: 'reina-prueba', role: 'local', branch: 'la-reina' });
const insertInvoice = `
  INSERT INTO public.gestion_locales_facturas
    (branch, fecha, fecha_emision, tipo, proveedor, total_factura, numero_factura, request_id)
  VALUES ($1, '2026-11-26', '2026-10-30', 'GASTO', $2, $3, $4, $5)
`;
const legacy = ['bilbao', '  Proveedor   Uno ', 12000, ' FO-148 ', randomUUID()];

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
    ALTER DEFAULT PRIVILEGES
      GRANT ALL ON FUNCTIONS TO anon, authenticated, service_role;
  `);
  const migration = new URL('../../../supabase/migrations/20261126142536_gestion_locales_facturas.sql', import.meta.url);
  await db.exec(readFileSync(migration, 'utf8'));
  await db.exec('RESET ROLE');
  await asRole(bilbao, (tx) => tx.query(insertInvoice, legacy));
  const paymentMigration = new URL('../../../supabase/migrations/20261126150606_gestion_locales_facturas_pago.sql', import.meta.url);
  await db.exec('SET ROLE migration_owner');
  try {
    await db.exec(readFileSync(paymentMigration, 'utf8'));
  } finally {
    await db.exec('RESET ROLE');
  }
}, 15000);

afterAll(async () => {
  await db?.close();
});

function asRole<T>(
  claims: object | null,
  query: (tx: Transaction) => Promise<T>,
  role: 'anon' | 'authenticated' = 'authenticated',
) {
  return db.transaction(async (tx) => {
    await tx.exec(role === 'anon' ? 'SET LOCAL ROLE anon' : 'SET LOCAL ROLE authenticated');
    if (claims) await tx.query("SELECT set_config('request.jwt.claims', $1, true)", [JSON.stringify(claims)]);
    return query(tx);
  });
}

function invoiceValues(branch: string) {
  return [branch, 'Proveedor de prueba', 12000, null, randomUUID()];
}

test('RLS limita las lecturas de facturas a la sucursal del local', async () => {
  const bilbaoInvoice = await asRole(admin, (tx) => tx.query<{ id: string }>(
    `${insertInvoice} RETURNING id`, invoiceValues('bilbao'),
  ));
  const reinaInvoice = await asRole(laReina, (tx) => tx.query<{ id: string }>(
    `${insertInvoice} RETURNING id`, invoiceValues('la-reina'),
  ));
  const select = `
    SELECT branch, created_by, current_user AS role, row_security_active('public.gestion_locales_facturas') AS rls
    FROM public.gestion_locales_facturas WHERE id IN ($1, $2) ORDER BY branch
  `;
  const ids = [bilbaoInvoice.rows[0].id, reinaInvoice.rows[0].id];

  const expected = [
    { branch: 'bilbao', created_by: 'admin-prueba', role: 'authenticated', rls: true },
    { branch: 'la-reina', created_by: 'reina-prueba', role: 'authenticated', rls: true },
  ];
  expect((await asRole(admin, (tx) => tx.query(select, ids))).rows).toEqual(expected);
  expect((await asRole(bilbao, (tx) => tx.query(select, ids))).rows).toEqual([expected[0]]);
  expect((await asRole(laReina, (tx) => tx.query(select, ids))).rows).toEqual([expected[1]]);
  expect((await asRole(null, (tx) => tx.query(select, ids))).rows).toEqual([]);
});

test('RLS deniega la escritura directa fuera del alcance o sin los claims del módulo', async () => {
  const otherPurpose = { ...admin, finanza_oca: { ...admin.finanza_oca, purpose: 'otro-modulo' } };
  const wrongRole = { ...admin, role: 'service_role' };
  const wrongActor = { ...admin, finanza_oca: { ...admin.finanza_oca, actor: { username: 'admin-prueba' } } };
  const blankActor = { ...admin, finanza_oca: { ...admin.finanza_oca, actor: '\t ' } };

  for (const claims of [laReina, otherPurpose, wrongRole, wrongActor, blankActor, null]) {
    await expect(asRole(claims, (tx) => tx.query(insertInvoice, invoiceValues('bilbao'))))
      .rejects.toMatchObject({ code: '42501' });
  }
  for (const table of ['gestion_locales_facturas', 'gestion_locales_factura_events']) {
    await expect(asRole(admin, (tx) => tx.query(`SELECT branch FROM public.${table}`), 'anon'))
      .rejects.toMatchObject({ code: '42501' });
  }
  await expect(asRole(admin, (tx) => tx.query(insertInvoice, invoiceValues('bilbao')), 'anon'))
    .rejects.toMatchObject({ code: '42501' });
});

test('la creación deriva el actor y el mes de emisión y valida el total entero seguro', async () => {
  const maxTotal = '9007199254740991';
  const result = await asRole(bilbao, (tx) => tx.query(
    `${insertInvoice} RETURNING id, mes, estado, created_by, total_factura::text AS total,
      (created_at = updated_at) AS same_timestamp`,
    ['bilbao', 'Proveedor de prueba', maxTotal, null, randomUUID()],
  ));
  expect(result.rows).toEqual([{
    id: expect.any(String), mes: 10, estado: 'registrada', created_by: 'bilbao-prueba',
    total: maxTotal, same_timestamp: true,
  }]);
  for (const total of [0, -1, '9007199254740992']) {
    const invalid = ['bilbao', 'Proveedor de prueba', total, null, randomUUID()];
    await expect(asRole(admin, (tx) => tx.query(insertInvoice, invalid))).rejects.toMatchObject({ code: '23514' });
  }
  await expect(asRole(admin, (tx) => tx.query(
    'INSERT INTO public.gestion_locales_facturas (branch, created_by) VALUES ($1, $2)',
    ['bilbao', 'otro-usuario'],
  ))).rejects.toMatchObject({ code: '42501' });
});

test('los campos de texto de una factura respetan sus límites en caracteres', async () => {
  const limits = [240, 100, 100, 1000];
  const values = limits.map((limit) => 'á'.repeat(limit));
  const sql = `
    INSERT INTO public.gestion_locales_facturas (
      branch, fecha, fecha_emision, tipo, total_factura, request_id,
      proveedor, numero_factura, numero_cheque, medio_pago, informacion_pago
    )
    VALUES ('bilbao', '2026-11-26', '2026-10-30', 'GASTO', 12000, $1, $2, $3, $4, 'Cheque', $5)
    RETURNING id
  `;
  await expect(asRole(bilbao, (tx) => tx.query(sql, [randomUUID(), ...values])))
    .resolves.toMatchObject({ rows: [{ id: expect.any(String) }] });
  for (const [index, limit] of limits.entries()) {
    const invalid = [...values];
    invalid[index] = 'á'.repeat(limit + 1);
    await expect(asRole(bilbao, (tx) => tx.query(sql, [randomUUID(), ...invalid])))
      .rejects.toMatchObject({ code: '23514' });
  }
});

test('las funciones internas viven en un esquema privado con acceso mínimo', async () => {
  const { rows } = await db.query(`
    SELECT nspname, has_schema_privilege('authenticated', oid, 'USAGE') AS authenticated_usage,
      has_schema_privilege('authenticated', oid, 'CREATE') AS authenticated_create,
      has_schema_privilege('anon', oid, 'USAGE') AS anon_usage
    FROM pg_namespace WHERE nspname = 'gestion_locales_private'
  `);
  expect(rows).toEqual([{
    nspname: 'gestion_locales_private', authenticated_usage: true,
    authenticated_create: false, anon_usage: false,
  }]);
  const noPublicHelpers = await db.query(`
    SELECT p.proname FROM pg_proc AS p JOIN pg_namespace AS n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname LIKE 'gestion_locales_%'
  `);
  expect(noPublicHelpers.rows).toEqual([]);
});

test('un reintento por sucursal emite un solo registro y un solo evento sin folio', async () => {
  const values = invoiceValues('bilbao');
  const requestId = values[4];
  const sql = `${insertInvoice} ON CONFLICT (branch, request_id) DO NOTHING RETURNING id`;
  const created = await asRole(bilbao, (tx) => tx.query<{ id: string }>(sql, values));
  expect(created.rows).toHaveLength(1);
  await expect(asRole(bilbao, (tx) => tx.query(insertInvoice, values))).rejects.toMatchObject({
    code: '23505', constraint: 'gestion_locales_facturas_branch_request_id_key',
  });
  await expect(asRole(bilbao, (tx) => tx.query(sql, values))).resolves.toMatchObject({ rows: [] });
  await expect(asRole(laReina, (tx) => tx.query(sql, ['la-reina', ...values.slice(1)])))
    .resolves.toMatchObject({ rows: [{ id: expect.any(String) }] });

  const retried = await asRole(bilbao, (tx) => tx.query(`
    SELECT f.id, e.factura_id FROM public.gestion_locales_facturas AS f
    JOIN public.gestion_locales_factura_events AS e ON e.factura_id = f.id
    WHERE f.request_id = $1
  `, [requestId]));
  expect(retried.rows).toEqual([{ id: created.rows[0].id, factura_id: created.rows[0].id }]);
});

test('el folio normalizado también detecta duplicados de facturas previas a la migración', async () => {
  const duplicate = ['bilbao', 'proveedor uno', 23000, 'fo-148', randomUUID()];
  await expect(asRole(admin, (tx) => tx.query(insertInvoice, duplicate))).rejects.toMatchObject({
    code: '23505', constraint: 'gestion_locales_facturas_unique_folio_idx',
  });
  await expect(asRole(laReina, (tx) => tx.query(insertInvoice, ['la-reina', ...duplicate.slice(1)])))
    .resolves.toBeDefined();
  expect((await asRole(bilbao, (tx) => tx.query(`
    SELECT f.subtipo, e.snapshot->>'subtipo' AS subtipo_original
    FROM public.gestion_locales_facturas f JOIN public.gestion_locales_factura_events e ON e.factura_id = f.id
    WHERE f.request_id = $1
  `, [legacy[4]]))).rows).toEqual([{ subtipo: 'Factura', subtipo_original: null }]);
});

test('la base fija el subtipo y valida el número de cheque en escrituras directas', async () => {
  const payment = `
    INSERT INTO public.gestion_locales_facturas (
      branch, fecha, fecha_emision, tipo, proveedor, total_factura, request_id, medio_pago, numero_cheque
    ) VALUES ('bilbao', '2026-11-26', '2026-10-30', 'GASTO', 'Prueba pago', 12000, $1, $2, $3)
    RETURNING subtipo, medio_pago, numero_cheque
  `;
  for (const [medio, cheque] of [['Cheque', '00004'], ['Transferencia', null], ['Tarjeta', null], [null, null]]) {
    expect((await asRole(bilbao, (tx) => tx.query(payment, [randomUUID(), medio, cheque]))).rows)
      .toEqual([{ subtipo: 'Factura', medio_pago: medio, numero_cheque: cheque }]);
  }
  for (const [medio, cheque] of [['Cheque', null], ['Cheque', ' \t '], ['Transferencia', '00004'], ['Tarjeta', '00004'], [null, '00004'], ['Otro', null]]) {
    await expect(asRole(bilbao, (tx) => tx.query(payment, [randomUUID(), medio, cheque])))
      .rejects.toMatchObject({ code: '23514', constraint: 'gestion_locales_facturas_payment_details_check' });
  }
  const withSubtype = `
    INSERT INTO public.gestion_locales_facturas
      (branch, fecha, fecha_emision, tipo, proveedor, total_factura, request_id, subtipo)
    VALUES ('bilbao', '2026-11-26', '2026-10-30', 'GASTO', 'Prueba pago', 12000, $1, $2)
  `;
  for (const subtipo of [null, 'Otro']) {
    await expect(asRole(bilbao, (tx) => tx.query(withSubtype, [randomUUID(), subtipo])))
      .rejects.toMatchObject({ code: '23514', constraint: 'gestion_locales_facturas_subtipo_factura_check' });
  }
});

test('la auditoría registra el valor original, el actor y la fecha de creación en la misma transacción', async () => {
  const row = await asRole(bilbao, async (tx) => {
    const inserted = await tx.query<{ id: string }>(`${insertInvoice} RETURNING id`, invoiceValues('bilbao'));
    const result = await tx.query<{ factura_id: string }>(`
      SELECT e.factura_id, e.branch, e.event_type, e.actor,
        (e.snapshot = to_jsonb(f)) AS same_snapshot, (e.created_at = f.created_at) AS same_timestamp,
        row_security_active('public.gestion_locales_factura_events') AS rls
      FROM public.gestion_locales_facturas AS f
      JOIN public.gestion_locales_factura_events AS e ON e.factura_id = f.id WHERE f.id = $1
    `, [inserted.rows[0].id]);
    return result.rows[0];
  });
  expect(row).toEqual({
    factura_id: expect.any(String), branch: 'bilbao', event_type: 'created', actor: 'bilbao-prueba',
    same_snapshot: true, same_timestamp: true, rls: true,
  });
  const select = 'SELECT factura_id FROM public.gestion_locales_factura_events WHERE factura_id = $1';
  const invoiceId = row.factura_id;
  expect((await asRole(laReina, (tx) => tx.query(select, [invoiceId]))).rows).toEqual([]);
  expect((await asRole(admin, (tx) => tx.query(select, [invoiceId]))).rows).toEqual([{ factura_id: invoiceId }]);
});

test('los permisos de las facturas y su auditoría impiden editar y eliminar filas', async () => {
  for (const mutation of [
    "UPDATE public.gestion_locales_facturas SET proveedor = 'Reemplazo'",
    'DELETE FROM public.gestion_locales_facturas',
    'TRUNCATE public.gestion_locales_facturas',
    "INSERT INTO public.gestion_locales_factura_events (branch) VALUES ('bilbao')",
    "UPDATE public.gestion_locales_factura_events SET actor = 'Reemplazo'",
    'DELETE FROM public.gestion_locales_factura_events',
    'TRUNCATE public.gestion_locales_factura_events',
    'SELECT gestion_locales_private.audit_factura_creation()',
  ]) {
    await expect(asRole(admin, (tx) => tx.query(mutation))).rejects.toMatchObject({ code: '42501' });
  }
});
