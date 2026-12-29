// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { PGlite, type Transaction } from '@electric-sql/pglite';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { recordsClaims } from './authorization';

const admin = recordsClaims({ username: 'admin-prueba', role: 'admin' });
const bilbao = recordsClaims({ username: 'bilbao-prueba', role: 'local', branch: 'bilbao' });
const reina = recordsClaims({ username: 'reina-prueba', role: 'local', branch: 'la-reina' });
const createSql = `
  INSERT INTO public.gestion_locales_facturas
    (branch, fecha, fecha_emision, tipo, proveedor, total_factura, numero_factura, request_id)
  VALUES ($1, '2040-10-30', $2, 'GASTO', 'Proveedor de prueba', 12000, $3, $4) RETURNING id
`;
const actionSql = 'SELECT public.gestion_locales_factura_accion($1, $2, $3, $4, $5, $6, $7::jsonb)';
const closeSql = 'SELECT public.gestion_locales_periodo_cambiar($1, $2, $3)';
const changes = {
  fecha: '2040-10-30', fecha_emision: '2040-10-29', tipo: 'GASTO',
  proveedor: 'Proveedor corregido', total_factura: 25000, medio_pago: 'Cheque', numero_cheque: '00042',
};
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
  ]) {
    await db.exec(readFileSync(new URL(`../../../supabase/migrations/${migration}.sql`, import.meta.url), 'utf8'));
  }
  await db.exec('RESET ROLE');
}, 15000);

afterAll(async () => { await db?.close(); });

function asRole<T>(claims: object | null, query: (tx: Transaction) => Promise<T>, role = 'authenticated') {
  return db.transaction(async (tx) => {
    await tx.exec(`SET LOCAL ROLE ${role}`);
    if (claims) await tx.query("SELECT set_config('request.jwt.claims', $1, true)", [JSON.stringify(claims)]);
    return query(tx);
  });
}

async function create(branch = 'bilbao', fecha = '2040-10-28', folio?: string) {
  const result = await asRole(admin, (tx) => tx.query<{ id: string }>(createSql, [branch, fecha, folio ?? null, randomUUID()]));
  return result.rows[0].id;
}

type ActionArgs = { id: string; accion: string; revision?: number; branch?: string; reason?: string; override?: boolean; values?: object };

function act(claims: object | null, { id, accion, revision = 1, branch = 'bilbao', reason = 'Prueba de auditoría', override = false, values }: ActionArgs) {
  return asRole(claims, (tx) => tx.query(actionSql, [id, branch, revision, accion, reason, override, values ? JSON.stringify(values) : null]));
}

function setPeriod(claims: object, month: string, closed: boolean) {
  return asRole(claims, (tx) => tx.query(closeSql, [month, closed, 'Comprobación de período']));
}

test('solicitar, corregir y rechazar respetan la sucursal y guardan ambos valores y el actor', async () => {
  const id = await create();
  await expect(act(reina, { id, accion: 'solicitar_correccion' })).rejects.toMatchObject({ code: '42501' });
  await expect(act(bilbao, { id, branch: 'la-reina', accion: 'solicitar_correccion' })).rejects.toMatchObject({ code: '42501' });
  await expect(act(null, { id, accion: 'solicitar_correccion' })).rejects.toMatchObject({ code: '42501' });
  await expect(act(bilbao, { id, accion: 'corregir', values: changes })).rejects.toMatchObject({ code: '42501' });
  await act(bilbao, { id, accion: 'solicitar_correccion', reason: 'Cambia el importe' });
  await expect(act(admin, { id, accion: 'corregir', values: changes })).rejects.toMatchObject({ code: 'P0001', message: 'stale' });
  await expect(act(admin, { id, revision: 2, accion: 'anular' })).rejects.toMatchObject({ code: 'P0001', message: 'invalid_state' });
  await act(admin, { id, revision: 2, accion: 'corregir', values: changes, reason: 'Importe cotejado' });
  const auditSql = `
    SELECT event_type, actor, reason, previous_snapshot->>'total_factura' AS prev,
      snapshot->>'total_factura' AS current, snapshot->>'revision' AS revision
    FROM public.gestion_locales_factura_events WHERE factura_id = $1 ORDER BY (snapshot->>'revision')::int NULLS FIRST
  `;
  expect((await asRole(bilbao, (tx) => tx.query(auditSql, [id]))).rows).toEqual([
    { event_type: 'created', actor: 'admin-prueba', reason: null, prev: null, current: '12000', revision: '1' },
    { event_type: 'solicitar_correccion', actor: 'bilbao-prueba', reason: 'Cambia el importe', prev: '12000', current: '12000', revision: '2' },
    { event_type: 'corregir', actor: 'admin-prueba', reason: 'Importe cotejado', prev: '12000', current: '25000', revision: '3' },
  ]);
  expect((await asRole(reina, (tx) => tx.query(auditSql, [id]))).rows).toEqual([]);
  await act(bilbao, { id, revision: 3, accion: 'solicitar_anulacion' });
  await act(admin, { id, revision: 4, accion: 'rechazar' });
  expect((await asRole(bilbao, (tx) => tx.query(
    'SELECT estado, solicitud, revision, numero_cheque FROM public.gestion_locales_facturas WHERE id = $1', [id],
  ))).rows).toEqual([{ estado: 'registrada', solicitud: null, revision: 5, numero_cheque: '00042' }]);
});

test('anular conserva la factura y el folio, y restaurar agrega otro movimiento', async () => {
  const id = await create('bilbao', '2040-10-28', '000123');
  await act(bilbao, { id, accion: 'solicitar_anulacion' });
  await act(admin, { id, revision: 2, accion: 'anular' });
  await expect(create('bilbao', '2040-10-28', '000123')).rejects.toMatchObject({ code: '23505' });
  await expect(act(bilbao, { id, revision: 3, accion: 'solicitar_correccion' })).rejects.toMatchObject({ message: 'invalid_state' });
  await act(admin, { id, revision: 3, accion: 'restaurar' });
  expect((await asRole(admin, (tx) => tx.query(
    "SELECT event_type, snapshot->>'estado' AS estado FROM public.gestion_locales_factura_events WHERE factura_id = $1 AND event_type IN ('anular', 'restaurar') ORDER BY (snapshot->>'revision')::int",
    [id],
  ))).rows).toEqual([{ event_type: 'anular', estado: 'anulada' }, { event_type: 'restaurar', estado: 'registrada' }]);
});

test('cierre controla el mes original y el destino, y registra la autorización efectiva', async () => {
  const id = await create();
  const month = '2040-11-01';
  const november = { ...changes, fecha_emision: '2040-11-29' };
  await expect(setPeriod(bilbao, month, true)).rejects.toMatchObject({ code: '42501' });
  await setPeriod(admin, month, true);
  try {
    for (const claims of [null, reina]) {
      await expect(asRole(claims, (tx) => tx.query(createSql, ['bilbao', '2040-11-28', null, randomUUID()])))
        .rejects.toMatchObject({ code: '42501' });
    }
    await expect(create('bilbao', '2040-11-28')).rejects.toMatchObject({ code: 'P0003' });
    await expect(act(admin, { id, accion: 'corregir', values: november })).rejects.toMatchObject({ code: 'P0003' });
    await act(admin, { id, accion: 'corregir', override: true, values: november });
    await expect(act(admin, { id, revision: 2, accion: 'corregir', values: changes })).rejects.toMatchObject({ code: 'P0003' });
    await act(bilbao, { id, revision: 2, accion: 'solicitar_anulacion' });
    await expect(act(admin, { id, revision: 3, accion: 'anular' })).rejects.toMatchObject({ code: 'P0003' });
    await act(admin, { id, revision: 3, accion: 'anular', override: true });
    await expect(act(admin, { id, revision: 4, accion: 'restaurar' })).rejects.toMatchObject({ code: 'P0003' });
    const result = await asRole(admin, (tx) => tx.query(
      'SELECT event_type, period_override FROM public.gestion_locales_factura_events WHERE factura_id = $1 AND period_override ORDER BY event_type', [id],
    ));
    expect(result.rows).toEqual([{ event_type: 'anular', period_override: true }, { event_type: 'corregir', period_override: true }]);
  } finally {
    await setPeriod(admin, month, false);
  }
  await act(admin, { id, revision: 4, accion: 'restaurar' });
  const periodLog = await asRole(admin, (tx) => tx.query(
    'SELECT previo_cerrado, cerrado, actor FROM public.gestion_locales_periodo_events WHERE periodo = $1 ORDER BY cerrado DESC', [month],
  ));
  expect(periodLog.rows).toEqual([
    { previo_cerrado: false, cerrado: true, actor: 'admin-prueba' },
    { previo_cerrado: true, cerrado: false, actor: 'admin-prueba' },
  ]);
});

test('escrituras directas y correcciones inválidas no alteran la factura ni su historial', async () => {
  const id = await create();
  await expect(asRole(admin, (tx) => tx.query('UPDATE public.gestion_locales_facturas SET estado = $1 WHERE id = $2', ['anulada', id])))
    .rejects.toMatchObject({ code: '42501' });
  await expect(asRole(admin, (tx) => tx.query('DELETE FROM public.gestion_locales_factura_events WHERE factura_id = $1', [id])))
    .rejects.toMatchObject({ code: '42501' });
  await expect(asRole(null, (tx) => tx.query(actionSql, [id, 'bilbao', 1, 'anular', 'Prueba', false, null]), 'anon'))
    .rejects.toMatchObject({ code: '42501' });
  await expect(act(admin, { id, accion: 'corregir', values: { ...changes, numero_cheque: null } })).rejects.toBeDefined();
  await expect(act(admin, { id, accion: 'corregir', values: { ...changes, total_factura: 10.5 } })).rejects.toBeDefined();
  await expect(act(admin, { id, accion: 'anular', reason: ' \t ' })).rejects.toMatchObject({ code: '22023' });
  const result = await asRole(admin, (tx) => tx.query(
    'SELECT f.revision, (SELECT count(*)::integer FROM public.gestion_locales_factura_events e WHERE e.factura_id = f.id) AS events FROM public.gestion_locales_facturas f WHERE f.id = $1', [id],
  ));
  expect(result.rows).toEqual([{ revision: 1, events: 1 }]);
});
