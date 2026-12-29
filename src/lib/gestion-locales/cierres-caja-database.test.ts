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
const createSql = 'SELECT public.gestion_locales_cierre_caja_crear($1, $2, $3, $4, $5, $6, $7) AS id';
const cierresSql = 'SELECT id, branch, created_by FROM public.gestion_locales_cierres_caja';
const auditSql = 'SELECT cierre_id, branch, actor FROM public.gestion_locales_cierre_events';
const actionSql = 'SELECT public.gestion_locales_cierre_caja_accion($1, $2, $3, $4, $5, $6::jsonb)';
const historical = { requestId: randomUUID(), fecha: '2022-12-01' };
let db: PGlite;
let historicalId: string;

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

  const migrations = new URL('../../../supabase/migrations/', import.meta.url);
  for (const migration of [
    '20261126142536_gestion_locales_facturas.sql',
    '20261126150606_gestion_locales_facturas_pago.sql',
    '20261126205332_gestion_locales_facturas_acciones.sql',
    '20261126210122_gestion_locales_facturas_periodo_scope.sql',
    '20261126211047_gestion_locales_traspasos.sql',
  ]) {
    await db.exec(readFileSync(new URL(migration, migrations), 'utf8'));
  }
  const cierreMigration = readdirSync(migrations).find((file) => file.endsWith('_gestion_locales_cierres_caja.sql'));
  if (!cierreMigration) throw new Error('No se encontró la migración de cierres de caja');
  await db.exec(readFileSync(new URL(cierreMigration, migrations), 'utf8'));
  await db.exec('RESET ROLE');
  historicalId = await create(bilbao, historical);
  await db.exec('SET ROLE migration_owner');
  const migrationFiles = readdirSync(migrations);
  for (const suffix of ['_gestion_locales_merma.sql', '_gestion_locales_historial.sql', '_gestion_locales_cierre_caja_acciones.sql']) {
    const file = migrationFiles.find((filename) => filename.endsWith(suffix));
    if (!file) throw new Error('No se encontró la migración ' + suffix);
    await db.exec(readFileSync(new URL(file, migrations), 'utf8'));
  }
  await db.exec('RESET ROLE');
}, 15000);

afterAll(async () => { await db?.close(); });

type Role = 'anon' | 'authenticated' | 'service_role';

function asRole<T>(claims: object | null, query: (tx: Transaction) => Promise<T>, role: Role = 'authenticated') {
  return db.transaction(async (tx) => {
    await tx.exec(`SET LOCAL ROLE ${role}`);
    if (claims) await tx.query("SELECT set_config('request.jwt.claims', $1, true)", [JSON.stringify(claims)]);
    return query(tx);
  });
}

type CierreInput = {
  requestId: string | null;
  branch: string | null;
  fecha: string | null;
  responsable: string | null;
  efectivo: number | string | null;
  tarjetas: number | string | null;
  transferencias: number | string | null;
};

async function create(claims: object | null, params: Partial<CierreInput>, role?: Role) {
  const {
    requestId = randomUUID(),
    branch = 'bilbao',
    fecha = '2022-02-10',
    responsable = 'Encargada',
    efectivo = 25000,
    tarjetas = 37500,
    transferencias = 10000,
  } = params;
  return (await asRole(claims, (tx) => tx.query<{ id: string }>(
    createSql, [requestId, branch, fecha, responsable, efectivo, tarjetas, transferencias],
  ), role)).rows[0].id;
}

test('cada local sólo lee y registra cierres e historial de su sucursal', async () => {
  const first = await create(bilbao, { fecha: '2022-01-14' });
  const second = await create(reina, { branch: 'la-reina', fecha: '2022-01-14' });
  await expect(create(bilbao, { branch: 'la-reina' })).rejects.toMatchObject({ code: '42501' });
  await expect(create(reina, {})).rejects.toMatchObject({ code: '42501' });

  const firstRow = { id: first, branch: 'bilbao', created_by: 'bilbao-prueba' };
  const secondRow = { id: second, branch: 'la-reina', created_by: 'reina-prueba' };
  const firstEvent = { cierre_id: first, branch: 'bilbao', actor: 'bilbao-prueba' };
  const secondEvent = { cierre_id: second, branch: 'la-reina', actor: 'reina-prueba' };
  const scopedCierresSql = `${cierresSql} WHERE id IN ($1, $2) ORDER BY branch`;
  const scopedAuditSql = `${auditSql} WHERE cierre_id IN ($1, $2) ORDER BY branch`;

  for (const [claims, cierres, events] of [
    [bilbao, [firstRow], [firstEvent]],
    [reina, [secondRow], [secondEvent]],
    [admin, [firstRow, secondRow], [firstEvent, secondEvent]],
    [legacy, [], []],
    [null, [], []],
  ] as const) {
    expect((await asRole(claims, (tx) => tx.query(scopedCierresSql, [first, second]))).rows).toEqual(cierres);
    expect((await asRole(claims, (tx) => tx.query(scopedAuditSql, [first, second]))).rows).toEqual(events);
  }

  for (const claims of [legacy, null]) {
    await expect(create(claims, {})).rejects.toMatchObject({ code: '42501' });
  }
  for (const role of ['anon', 'service_role'] as const) {
    await expect(create(admin, {}, role)).rejects.toMatchObject({ code: '42501' });
    await expect(asRole(admin, (tx) => tx.query(cierresSql), role)).rejects.toMatchObject({ code: '42501' });
    await expect(asRole(admin, (tx) => tx.query(auditSql), role)).rejects.toMatchObject({ code: '42501' });
  }
});

test('el cierre calcula el total y el mes, y guarda esos valores en el evento de creación', async () => {
  const id = await create(admin, { branch: 'pv', fecha: '2022-08-05' });
  const result = await asRole(admin, (tx) => tx.query(`
    SELECT c.total_ventas::text AS ventas, c.mes, c.created_by,
      c.created_at = e.created_at AS same_time, e.event_type, e.actor,
      e.snapshot = to_jsonb(c) AS same_snapshot
    FROM public.gestion_locales_cierres_caja c
    JOIN public.gestion_locales_cierre_events e ON e.cierre_id = c.id
    WHERE c.id = $1
  `, [id]));
  expect(result.rows).toEqual([{
    ventas: '72500', mes: 8, created_by: 'admin-prueba', same_time: true,
    event_type: 'created', actor: 'admin-prueba', same_snapshot: true,
  }]);
});

test('acepta los límites de fecha e importe y rechaza datos inválidos', async () => {
  const today = (await db.query<{ today: string }>(
    "SELECT ((clock_timestamp() AT TIME ZONE 'America/Santiago')::date)::text AS today",
  )).rows[0].today;
  const tomorrow = (await db.query<{ tomorrow: string }>('SELECT (($1::date) + 1)::text AS tomorrow', [today])).rows[0].tomorrow;
  const zero = await create(admin, {
    branch: 'pt', fecha: '2020-01-01', responsable: 'a'.repeat(160), efectivo: 0, tarjetas: 0, transferencias: 0,
  });
  const maximum = await create(admin, {
    branch: 'pt', fecha: today, efectivo: Number.MAX_SAFE_INTEGER - 2, tarjetas: 1, transferencias: 1,
  });
  expect((await asRole(admin, (tx) => tx.query(
    'SELECT total_ventas::text FROM public.gestion_locales_cierres_caja WHERE id IN ($1, $2) ORDER BY fecha',
    [zero, maximum],
  ))).rows).toEqual([{ total_ventas: '0' }, { total_ventas: String(Number.MAX_SAFE_INTEGER) }]);

  for (const invalid of [
    { requestId: null }, { branch: null }, { branch: 'otra' }, { fecha: null }, { fecha: '2019-12-31' },
    { fecha: tomorrow }, { fecha: 'infinity' }, { responsable: null }, { responsable: ' \t\n ' },
    { responsable: 'a'.repeat(161) }, { efectivo: -1 }, { tarjetas: -1 }, { transferencias: -1 },
    { transferencias: null }, { efectivo: Number.MAX_SAFE_INTEGER }, { efectivo: '9223372036854775807' },
  ]) {
    await expect(create(admin, invalid)).rejects.toMatchObject({ code: '22023' });
  }
});

test('reintenta la solicitud exacta incluso en un período cerrado y protege la fecha y el actor', async () => {
  const requestId = randomUUID();
  const fecha = '2022-05-05';
  const input = { requestId, fecha, branch: 'bilbao' };
  const id = await create(bilbao, input);
  expect(await create(bilbao, input)).toBe(id);
  await expect(create(bilbao, { ...input, efectivo: 100 })).rejects.toMatchObject({ code: '23505' });
  await expect(create(bilbao, { ...input, responsable: ' Encargada ' })).rejects.toMatchObject({ code: '23505' });
  await expect(create(bilbao, { ...input, fecha: '2022-05-06' })).rejects.toMatchObject({ code: '23505' });
  await expect(create(admin, input)).rejects.toMatchObject({ code: '23505' });
  await expect(create(bilbao, { fecha })).rejects.toMatchObject({ code: '23505' });
  expect(await create(reina, { ...input, branch: 'la-reina' })).not.toBe(id);

  await asRole(admin, (tx) => tx.query('SELECT public.gestion_locales_periodo_cambiar($1, $2, $3)', [
    '2022-05-01', true, 'Comprobación de período',
  ]));
  expect(await create(bilbao, input)).toBe(id);
  await expect(create(admin, { fecha: '2022-05-10' })).rejects.toMatchObject({ code: 'P0003', message: 'period_closed' });
  await expect(create(bilbao, { fecha: '2022-05-11' })).rejects.toMatchObject({ code: 'P0003', message: 'period_closed' });
  await expect(create(bilbao, { fecha })).rejects.toMatchObject({ code: '23505' });
  expect((await asRole(bilbao, (tx) => tx.query(`${auditSql} WHERE cierre_id = $1`, [id]))).rows)
    .toEqual([{ cierre_id: id, branch: 'bilbao', actor: 'bilbao-prueba' }]);
});

test('incluso el administrador necesita el RPC y no puede alterar el registro o la auditoría', async () => {
  const id = await create(admin, { branch: 'produccion', fecha: '2022-10-14' });
  for (const table of ['gestion_locales_cierres_caja', 'gestion_locales_cierre_events']) {
    await expect(asRole(admin, (tx) => tx.query(`INSERT INTO public.${table} (id) VALUES ($1)`, [randomUUID()])))
      .rejects.toMatchObject({ code: '42501' });
    await expect(asRole(admin, (tx) => tx.query(`UPDATE public.${table} SET branch = 'pv'`)))
      .rejects.toMatchObject({ code: '42501' });
    await expect(asRole(admin, (tx) => tx.query(`DELETE FROM public.${table}`)))
      .rejects.toMatchObject({ code: '42501' });
  }
  expect((await asRole(admin, (tx) => tx.query(
    'SELECT branch FROM public.gestion_locales_cierres_caja WHERE id = $1', [id],
  ))).rows).toEqual([{ branch: 'produccion' }]);
});

type ActionInput = { id: string; accion: string; revision?: number; branch?: string | null; motivo?: string; cambios?: object };
const correction = { fecha: '2022-07-15', responsable: ' Titular ', efectivo: 0, tarjetas: 2000, transferencias: 1000 };

function act(claims: object | null, {
  id, accion, revision = 1, branch = 'bilbao', motivo = ' Revisado ', cambios,
}: ActionInput, role?: Role) {
  return asRole(claims, (tx) => tx.query(actionSql, [
    id, branch, revision, accion, motivo, cambios ? JSON.stringify(cambios) : null,
  ]), role);
}

function setPeriod(month: string, closed: boolean) {
  return asRole(admin, (tx) => tx.query('SELECT public.gestion_locales_periodo_cambiar($1, $2, $3)', [
    month, closed, 'Comprobación de período',
  ]));
}

test('acepta registros históricos y conserva la creación original tras cambios', async () => {
  const id = historicalId;
  const initial = await asRole(bilbao, (tx) => tx.query(`
    SELECT estado, solicitud, revision, updated_at = created_at AS same_time
    FROM public.gestion_locales_cierres_caja WHERE id = $1
  `, [id]));
  expect(initial.rows).toEqual([{ estado: 'registrada', solicitud: null, revision: 1, same_time: true }]);

  await act(admin, { id, accion: 'corregir', cambios: correction });
  expect(await create(bilbao, historical)).toBe(id);
  await expect(create(bilbao, { ...historical, ...correction })).rejects.toMatchObject({ code: '23505' });
  await expect(create(admin, historical)).rejects.toMatchObject({ code: '23505' });
  await setPeriod('2022-12-01', true);
  expect(await create(bilbao, historical)).toBe(id);
  await setPeriod('2022-12-01', false);
});

test('audita solicitudes, corrección, anulación y restauración con rama, motivo y valores', async () => {
  const id = await create(bilbao, { fecha: '2022-04-14' });
  await expect(act(bilbao, { id, accion: 'corregir', cambios: correction })).rejects.toMatchObject({ code: '42501' });
  await expect(act(admin, { id, accion: 'solicitar_correccion' })).rejects.toMatchObject({ code: '42501' });
  await expect(act(reina, { id, accion: 'solicitar_correccion' })).rejects.toMatchObject({ code: '42501' });
  await expect(act(reina, { id, accion: 'solicitar_correccion', branch: 'la-reina' })).rejects.toMatchObject({ code: 'P0002' });
  for (const role of ['anon', 'service_role'] as const) {
    await expect(act(admin, { id, accion: 'anular' }, role)).rejects.toMatchObject({ code: '42501' });
  }
  await expect(act(legacy, { id, accion: 'anular' })).rejects.toMatchObject({ code: '42501' });
  await act(bilbao, { id, accion: 'solicitar_correccion' });
  await expect(act(admin, { id, accion: 'corregir', cambios: correction })).rejects.toMatchObject({ message: 'stale' });
  await expect(act(admin, { id, accion: 'anular', revision: 2 })).rejects.toMatchObject({ message: 'invalid_state' });
  await act(admin, { id, accion: 'corregir', branch: null, revision: 2, cambios: { ...correction, fecha: '2022-07-16' } });
  await act(bilbao, { id, accion: 'solicitar_anulacion', revision: 3 });
  await act(admin, { id, accion: 'rechazar', revision: 4 });
  await act(admin, { id, accion: 'anular', revision: 5 });
  await expect(create(admin, { fecha: '2022-07-16' })).rejects.toMatchObject({ code: '23505' });
  await act(admin, { id, accion: 'restaurar', revision: 6 });
  const auditSql = `
    SELECT event_type, actor, reason, snapshot->>'estado' AS estado,
      snapshot->>'solicitud' AS solicitud, snapshot->>'mes' AS mes,
      previous_snapshot->>'total_ventas' AS anterior, snapshot->>'total_ventas' AS total
    FROM public.gestion_locales_cierre_events WHERE cierre_id = $1 ORDER BY (snapshot->>'revision')::int
  `;
  expect((await asRole(bilbao, (tx) => tx.query(auditSql, [id]))).rows).toEqual([
    { event_type: 'created', actor: 'bilbao-prueba', reason: null, estado: 'registrada', solicitud: null, mes: '4', anterior: null, total: '72500' },
    { event_type: 'solicitar_correccion', actor: 'bilbao-prueba', reason: 'Revisado', estado: 'registrada', solicitud: 'correccion', mes: '4', anterior: '72500', total: '72500' },
    { event_type: 'corregir', actor: 'admin-prueba', reason: 'Revisado', estado: 'registrada', solicitud: null, mes: '7', anterior: '72500', total: '3000' },
    { event_type: 'solicitar_anulacion', actor: 'bilbao-prueba', reason: 'Revisado', estado: 'registrada', solicitud: 'anulacion', mes: '7', anterior: '3000', total: '3000' },
    { event_type: 'rechazar', actor: 'admin-prueba', reason: 'Revisado', estado: 'registrada', solicitud: null, mes: '7', anterior: '3000', total: '3000' },
    { event_type: 'anular', actor: 'admin-prueba', reason: 'Revisado', estado: 'anulada', solicitud: null, mes: '7', anterior: '3000', total: '3000' },
    { event_type: 'restaurar', actor: 'admin-prueba', reason: 'Revisado', estado: 'registrada', solicitud: null, mes: '7', anterior: '3000', total: '3000' },
  ]);
  expect((await asRole(reina, (tx) => tx.query(auditSql, [id]))).rows).toEqual([]);
});

test('rechaza correcciones inválidas, fechas duplicadas y períodos cerrados de origen o destino', async () => {
  const id = await create(bilbao, { fecha: '2022-09-14' });
  await create(bilbao, { fecha: '2022-09-20' });
  for (const invalid of [{ efectivo: 0.5 }, { efectivo: -1 }, { efectivo: '10' },
    { tarjetas: Number.MAX_SAFE_INTEGER }, { responsable: ' ' }, { fecha: '2022-02-31' }, { fecha: '2999-01-01' }]) {
    await expect(act(admin, { id, accion: 'corregir', cambios: { ...correction, ...invalid } })).rejects.toMatchObject({ code: '22023' });
  }
  await expect(act(admin, { id, accion: 'corregir', cambios: { ...correction, fecha: '2022-09-20' } }))
    .rejects.toMatchObject({ code: '23505' });
  await setPeriod('2022-10-01', true);
  await expect(act(admin, { id, accion: 'corregir', cambios: { ...correction, fecha: '2022-10-02' } }))
    .rejects.toMatchObject({ code: 'P0003' });
  await setPeriod('2022-09-01', true);
  await expect(act(admin, { id, accion: 'corregir', cambios: correction })).rejects.toMatchObject({ code: 'P0003' });
  await expect(act(admin, { id, accion: 'anular' })).rejects.toMatchObject({ code: 'P0003' });
  await act(bilbao, { id, accion: 'solicitar_anulacion' });
  await act(admin, { id, accion: 'rechazar', revision: 2 });
  await setPeriod('2022-09-01', false);
  await act(admin, { id, accion: 'anular', revision: 3 });
  await setPeriod('2022-09-01', true);
  await expect(act(admin, { id, accion: 'restaurar', revision: 4 })).rejects.toMatchObject({ code: 'P0003' });
  await setPeriod('2022-09-01', false);
  await setPeriod('2022-10-01', false);
});
