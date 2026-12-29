// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite, type Transaction } from '@electric-sql/pglite';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { recordsClaims } from './authorization';

const admin = recordsClaims({ username: 'admin-prueba', role: 'admin' });
const bilbao = recordsClaims({ username: 'bilbao-prueba', role: 'local', branch: 'bilbao' });
const reina = recordsClaims({ username: 'reina-prueba', role: 'local', branch: 'la-reina' });
const legacy = { role: 'authenticated', scope: 'admin', actor: 'legacy-prueba' };
const createSql = 'SELECT public.gestion_locales_merma_crear($1, $2, $3, $4, $5, $6) AS id';
const actionSql = 'SELECT public.gestion_locales_merma_accion($1, $2, $3, $4, $5, $6::jsonb)';
const changes = { producto: ' Verdura corregida ', tipo: ' Corporativo ', monto: 1250, fecha: '2022-07-15' };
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
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
    ALTER DEFAULT PRIVILEGES GRANT ALL ON FUNCTIONS TO anon, authenticated, service_role;
  `);
  const migrations = new URL('../../../supabase/migrations/', import.meta.url);
  for (const migration of [
    '20261126142536_gestion_locales_facturas.sql', '20261126150606_gestion_locales_facturas_pago.sql',
    '20261126205332_gestion_locales_facturas_acciones.sql', '20261126210122_gestion_locales_facturas_periodo_scope.sql',
  ]) {
    await db.exec(readFileSync(new URL(migration, migrations), 'utf8'));
  }
  const merma = readdirSync(migrations).find((file) => file.endsWith('_gestion_locales_merma.sql'));
  if (!merma) throw new Error('No se encontró la migración de merma');
  await db.exec(readFileSync(new URL(merma, migrations), 'utf8'));
  await db.exec('RESET ROLE');
}, 15000);

afterAll(async () => { await db?.close(); });

type Role = 'anon' | 'authenticated' | 'service_role';
type Claims = object | null;

function asRole<T>(claims: Claims, query: (tx: Transaction) => Promise<T>, role: Role = 'authenticated') {
  return db.transaction(async (tx) => {
    await tx.exec(`SET LOCAL ROLE ${role}`);
    if (claims) await tx.query("SELECT set_config('request.jwt.claims', $1, true)", [JSON.stringify(claims)]);
    return query(tx);
  });
}

type Input = {
  requestId: string | null;
  branch: string | null;
  producto: string | null;
  tipo: string | null;
  monto: number | string | null;
  fecha: string | null;
};

async function create(claims: Claims, input: Partial<Input> = {}, role?: Role) {
  const { requestId = randomUUID(), branch = 'bilbao', producto = ' Verdura ', tipo = ' Verdura ', monto = 1000, fecha = '2022-06-10' } = input;
  return (await asRole(claims, (tx) => tx.query<{ id: string }>(createSql, [
    requestId, branch, producto, tipo, monto, fecha,
  ]), role)).rows[0].id;
}

type ActionInput = {
  id: string; branch?: string | null; revision?: number; accion: string; motivo?: string; correction?: object;
};

function act(claims: Claims, {
  id, branch = 'bilbao', revision = 1, accion, motivo = ' Verificado ', correction,
}: ActionInput) {
  return asRole(claims, (tx) => tx.query(actionSql, [
    id, branch, revision, accion, motivo, correction ? JSON.stringify(correction) : null,
  ]));
}

function setPeriod(month: string, closed: boolean) {
  return asRole(admin, (tx) => tx.query('SELECT public.gestion_locales_periodo_cambiar($1, $2, $3)', [
    month, closed, 'Prueba de período',
  ]));
}

test('aplica alcance por sucursal a registros e historial y niega las escrituras directas', async () => {
  const first = await create(bilbao);
  const second = await create(reina, { branch: 'la-reina' });
  await expect(create(reina)).rejects.toMatchObject({ code: '42501' });
  await expect(act(reina, { id: first, branch: 'la-reina', accion: 'solicitar_correccion' })).rejects.toMatchObject({ code: 'P0002' });
  await expect(act(reina, { id: first, accion: 'solicitar_correccion' })).rejects.toMatchObject({ code: '42501' });

  for (const [claims, branches] of [[admin, ['bilbao', 'la-reina']], [bilbao, ['bilbao']], [reina, ['la-reina']], [legacy, []], [null, []]] as const) {
    for (const [table, join] of [['mermas', 'id'], ['merma_events', 'merma_id']]) {
      const result = await asRole(claims, (tx) => tx.query(`
        SELECT branch FROM public.gestion_locales_${table} WHERE ${join} IN ($1, $2) ORDER BY branch
      `, [first, second]));
      expect(result.rows).toEqual(branches.map((branch) => ({ branch })));
    }
  }
  for (const claims of [legacy, null]) {
    await expect(create(claims)).rejects.toMatchObject({ code: '42501' });
    await expect(act(claims, { id: first, accion: 'anular' })).rejects.toMatchObject({ code: '42501' });
  }
  for (const role of ['anon', 'service_role'] as const) {
    await expect(create(admin, {}, role)).rejects.toMatchObject({ code: '42501' });
    await expect(asRole(admin, (tx) => tx.query('SELECT id FROM public.gestion_locales_merma_events'), role))
      .rejects.toMatchObject({ code: '42501' });
  }
  for (const table of ['gestion_locales_mermas', 'gestion_locales_merma_events']) {
    for (const statement of [`INSERT INTO public.${table} (id) VALUES (gen_random_uuid())`,
      `UPDATE public.${table} SET branch = 'pv'`, `DELETE FROM public.${table}`]) {
      await expect(asRole(admin, (tx) => tx.query(statement))).rejects.toMatchObject({ code: '42501' });
    }
  }
});

test('valida datos, genera el mes y audita la creación sin aceptar actor del cliente', async () => {
  const today = (await db.query<{ today: string }>(
    "SELECT ((clock_timestamp() AT TIME ZONE 'America/Santiago')::date)::text AS today",
  )).rows[0].today;
  const tomorrow = (await db.query<{ tomorrow: string }>('SELECT (($1::date) + 1)::text AS tomorrow', [today])).rows[0].tomorrow;
  await create(admin, { branch: 'pv', fecha: today, monto: Number.MAX_SAFE_INTEGER });
  await create(admin, { branch: 'pt', fecha: '2020-01-01', monto: 1 });
  const id = await create(admin, { branch: 'produccion' });
  const result = await asRole(admin, (tx) => tx.query(`
    SELECT m.mes, m.created_by, m.fecha::text, m.producto, m.tipo, m.monto::text,
      m.created_at = m.updated_at AND m.created_at = e.created_at AS same_time,
      e.snapshot @> jsonb_build_object('id', m.id, 'branch', m.branch, 'producto', m.producto, 'tipo', m.tipo,
        'fecha', m.fecha, 'mes', m.mes, 'monto', m.monto, 'created_by', m.created_by) AS same_snapshot,
      e.actor, e.reason, e.previous_snapshot, e.event_type
    FROM public.gestion_locales_mermas m JOIN public.gestion_locales_merma_events e ON e.merma_id = m.id
    WHERE m.id = $1
  `, [id]));
  expect(result.rows).toEqual([{
    mes: 6, created_by: 'admin-prueba', fecha: '2022-06-10', producto: 'Verdura', tipo: 'Verdura', monto: '1000',
    same_time: true, same_snapshot: true, actor: 'admin-prueba', reason: null, previous_snapshot: null, event_type: 'created',
  }]);
  for (const invalid of [
    { requestId: null }, { branch: 'laboratorio' }, { branch: null }, { producto: ' \t\n ' }, { producto: 'x'.repeat(241) },
    { tipo: ' ' }, { tipo: 'y'.repeat(121) }, { monto: 0 }, { monto: -1 }, { monto: '9007199254740992' },
    { monto: null }, { fecha: '2019-12-31' }, { fecha: tomorrow }, { fecha: 'infinity' },
  ]) await expect(create(admin, invalid)).rejects.toMatchObject({ code: '22023' });
});

test('audita solicitudes, correcciones, anulación y restauración con revisiones y ambos valores', async () => {
  const id = await create(bilbao);
  await expect(act(bilbao, { id, accion: 'corregir', correction: changes })).rejects.toMatchObject({ code: '42501' });
  await expect(act(admin, { id, accion: 'solicitar_correccion' })).rejects.toMatchObject({ code: '42501' });
  await act(bilbao, { id, accion: 'solicitar_correccion' });
  await expect(act(admin, { id, accion: 'corregir', correction: changes })).rejects.toMatchObject({ message: 'stale' });
  await expect(act(admin, { id, revision: 2, accion: 'anular' })).rejects.toMatchObject({ message: 'invalid_state' });
  await act(admin, { id, branch: null, revision: 2, accion: 'corregir', correction: changes });
  await act(bilbao, { id, revision: 3, accion: 'solicitar_anulacion' });
  await act(admin, { id, revision: 4, accion: 'rechazar' });
  await act(admin, { id, revision: 5, accion: 'anular' });
  await act(admin, { id, revision: 6, accion: 'restaurar' });
  const audit = await asRole(bilbao, (tx) => tx.query(`
    SELECT event_type, actor, reason, snapshot->>'estado' AS estado, snapshot->>'solicitud' AS solicitud,
      snapshot->>'mes' AS mes, previous_snapshot->>'monto' AS anterior, snapshot->>'monto' AS monto
    FROM public.gestion_locales_merma_events WHERE merma_id = $1 ORDER BY (snapshot->>'revision')::integer
  `, [id]));
  expect(audit.rows).toEqual([
    { event_type: 'created', actor: 'bilbao-prueba', reason: null, estado: 'registrada', solicitud: null, mes: '6', anterior: null, monto: '1000' },
    { event_type: 'solicitar_correccion', actor: 'bilbao-prueba', reason: 'Verificado', estado: 'registrada', solicitud: 'correccion', mes: '6', anterior: '1000', monto: '1000' },
    { event_type: 'corregir', actor: 'admin-prueba', reason: 'Verificado', estado: 'registrada', solicitud: null, mes: '7', anterior: '1000', monto: '1250' },
    { event_type: 'solicitar_anulacion', actor: 'bilbao-prueba', reason: 'Verificado', estado: 'registrada', solicitud: 'anulacion', mes: '7', anterior: '1250', monto: '1250' },
    { event_type: 'rechazar', actor: 'admin-prueba', reason: 'Verificado', estado: 'registrada', solicitud: null, mes: '7', anterior: '1250', monto: '1250' },
    { event_type: 'anular', actor: 'admin-prueba', reason: 'Verificado', estado: 'anulada', solicitud: null, mes: '7', anterior: '1250', monto: '1250' },
    { event_type: 'restaurar', actor: 'admin-prueba', reason: 'Verificado', estado: 'registrada', solicitud: null, mes: '7', anterior: '1250', monto: '1250' },
  ]);
});

test('reintenta por la creación original e impide cambios sobre períodos cerrados', async () => {
  const input = { requestId: randomUUID(), fecha: '2022-11-07' };
  const id = await create(bilbao, input);
  await act(admin, { id, accion: 'corregir', correction: { ...changes, fecha: input.fecha } });
  expect(await create(bilbao, input)).toBe(id);
  await expect(create(admin, input)).rejects.toMatchObject({ code: '23505' });
  await expect(create(bilbao, { ...input, monto: changes.monto })).rejects.toMatchObject({ code: '23505' });

  await setPeriod('2022-11-01', true);
  expect(await create(bilbao, input)).toBe(id);
  await expect(create(admin, { fecha: input.fecha })).rejects.toMatchObject({ code: 'P0003' });
  await expect(act(admin, { id, accion: 'anular', revision: 2 })).rejects.toMatchObject({ code: 'P0003' });
  await expect(act(admin, { id, accion: 'corregir', revision: 2, correction: changes })).rejects.toMatchObject({ code: 'P0003' });
  await act(bilbao, { id, accion: 'solicitar_anulacion', revision: 2 });
  await act(admin, { id, accion: 'rechazar', revision: 3 });
  const open = await create(bilbao);
  await expect(act(admin, { id: open, accion: 'corregir', correction: { ...changes, fecha: input.fecha } }))
    .rejects.toMatchObject({ code: 'P0003' });
  await act(admin, { id: open, accion: 'anular' });
  await setPeriod('2022-06-01', true);
  try {
    await expect(act(admin, { id: open, accion: 'restaurar', revision: 2 })).rejects.toMatchObject({ code: 'P0003' });
  } finally {
    await setPeriod('2022-06-01', false);
  }
  await setPeriod('2022-11-01', false);
});

test('rechaza correcciones mal tipadas o inválidas sin avanzar la revisión ni agregar eventos', async () => {
  const id = await create(bilbao);
  for (const correction of [{ ...changes, monto: 100.5 }, { ...changes, monto: '100' }, { ...changes, fecha: '2022-02-31' },
    { ...changes, fecha: '2999-01-01' }, { ...changes, tipo: '  ' }, { ...changes, producto: null }, {}]) {
    await expect(act(admin, { id, accion: 'corregir', correction })).rejects.toMatchObject({ code: '22023' });
  }
  await expect(act(admin, { id, accion: 'anular', motivo: ' \t ' })).rejects.toMatchObject({ code: '22023' });
  const current = await asRole(admin, (tx) => tx.query(`
    SELECT m.revision, (SELECT count(*)::int FROM public.gestion_locales_merma_events e WHERE e.merma_id = m.id) AS events
    FROM public.gestion_locales_mermas m WHERE m.id = $1
  `, [id]));
  expect(current.rows).toEqual([{ revision: 1, events: 1 }]);
});
