// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { PGlite, type Transaction } from '@electric-sql/pglite';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { recordsClaims } from './authorization';

const admin = recordsClaims({ username: 'admin-prueba', role: 'admin' });
const reina = recordsClaims({ username: 'reina-prueba', role: 'local', branch: 'la-reina' });
const bilbao = recordsClaims({ username: 'bilbao-prueba', role: 'local', branch: 'bilbao' });
const pv = recordsClaims({ username: 'pv-prueba', role: 'local', branch: 'pv' });
const unknown = { ...reina, finanza_oca: { ...reina.finanza_oca, scope: 'unknown' } };
const wrongPurpose = { ...reina, finanza_oca: { ...reina.finanza_oca, purpose: 'otro' } };
const date = '2040-11-30';
const createSql = `SELECT public.gestion_locales_traspaso_crear(
  $1::uuid, $2::text, $3::text, $4::text, $5::bigint, $6::date, $7::uuid, $8::text
) AS id`;
const actionSql = 'SELECT public.gestion_locales_traspaso_accion($1::uuid, $2::integer, $3::text, $4::text, $5::boolean)';
let db: PGlite;
let legacyTransferId: string;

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
    '20261126211047_gestion_locales_traspasos',
    '20261212140000_gestion_locales_traspaso_aceptacion_destino',
    '20261212141000_gestion_locales_traspaso_factura_resumen',
  ]) {
    if (migration === '20261212141000_gestion_locales_traspaso_factura_resumen') {
      legacyTransferId = await create(reina, { tipo: 'factura', factura: await createInvoice() });
    }
    const file = new URL(`../../../supabase/migrations/${migration}.sql`, import.meta.url);
    await db.exec(readFileSync(file, 'utf8'));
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

type Transfer = {
  request?: string;
  tipo?: string;
  origen?: string;
  destino?: string;
  monto?: number | string;
  fecha?: string;
  factura?: string;
  observacion?: string | null;
};

async function create(claims: object | null, {
  request = randomUUID(), tipo = 'interno', origen = 'la-reina', destino = 'bilbao',
  monto = 400_000, fecha = date, factura, observacion = 'Compra compartida',
}: Transfer = {}, role?: string) {
  const result = await asRole(claims, (tx) => tx.query<{ id: string }>(
    createSql, [request, tipo, origen, destino, monto, fecha, factura ?? null, observacion],
  ), role);
  return result.rows[0].id;
}

function act(claims: object | null, id: string, revision: number, action: string, reason = 'Verificación de traspaso', override = false) {
  return asRole(claims, (tx) => tx.query(actionSql, [id, revision, action, reason, override]));
}

async function createInvoice(branch = 'la-reina', type = 'GASTO') {
  const result = await asRole(admin, (tx) => tx.query<{ id: string }>(`
    INSERT INTO public.gestion_locales_facturas
      (branch, fecha, fecha_emision, tipo, proveedor, total_factura, medio_pago, numero_cheque, request_id)
    VALUES ($1, '2040-11-30', '2040-11-30', $2, 'Proveedor de prueba', 1000000, 'Cheque', '00042', $3) RETURNING id
  `, [branch, type, randomUUID()]));
  return result.rows[0].id;
}

function invoiceAction(id: string, action: string, values?: object) {
  return asRole(admin, (tx) => tx.query(
    'SELECT public.gestion_locales_factura_accion($1, $2, $3, $4, $5, $6, $7::jsonb)',
    [id, 'la-reina', 1, action, 'Factura cotejada', false, values ? JSON.stringify(values) : null],
  ));
}

function closePeriod(closed: boolean) {
  return asRole(admin, (tx) => tx.query(
    "SELECT public.gestion_locales_periodo_cambiar('2040-11-01', $1, 'Comprobación de período')", [closed],
  ));
}

const permission = { code: '42501' };
const capacity = { code: 'P0001', message: 'invoice_capacity' };

test('restringe permisos directos y asegura denegación por defecto en lecturas y escrituras', async () => {
  const id = await create(reina);
  for (const denied of [null, pv, unknown, wrongPurpose]) {
    await expect(create(denied)).rejects.toMatchObject(permission);
    await expect(act(denied, id, 1, 'confirmar')).rejects.toMatchObject(
      denied === pv ? { code: 'P0002', message: 'not_found' } : permission,
    );
    for (const [table, key] of [
      ['gestion_locales_traspasos', 'id'],
      ['gestion_locales_traspaso_events', 'traspaso_id'],
      ['gestion_locales_traspaso_ajustes', 'traspaso_id'],
    ]) {
      expect((await asRole(denied, (tx) => tx.query(
        `SELECT ${key} FROM public.${table} WHERE ${key} = $1`, [id],
      ))).rows).toEqual([]);
    }
  }
  for (const role of ['anon', 'service_role']) {
    await expect(create(admin, {}, role)).rejects.toMatchObject(permission);
    await expect(asRole(admin, (tx) => tx.query('SELECT id FROM public.gestion_locales_traspasos'), role))
      .rejects.toMatchObject(permission);
  }
  for (const sql of [
    'UPDATE public.gestion_locales_traspasos SET monto = 1 WHERE id = $1',
    'DELETE FROM public.gestion_locales_traspaso_events WHERE traspaso_id = $1',
  ]) {
    await expect(asRole(admin, (tx) => tx.query(sql, [id]))).rejects.toMatchObject(permission);
  }
  for (const participant of [admin, reina, bilbao]) {
    expect((await asRole(participant, (tx) => tx.query(
      'SELECT id, origen, destino, estado, revision FROM public.gestion_locales_traspasos WHERE id = $1', [id],
    ))).rows).toEqual([{ id, origen: 'la-reina', destino: 'bilbao', estado: 'pendiente', revision: 1 }]);
  }
});

test('valida destino, importe, factura vinculada y observación de un traspaso interno', async () => {
  for (const values of [
    { destino: 'la-reina' }, { destino: 'otro' }, { monto: 0 }, { monto: '9007199254740992' },
    { fecha: 'infinity' }, { fecha: '10000-01-01' }, { observacion: '\t ' }, { observacion: null },
    { observacion: 'a'.repeat(501) }, { factura: randomUUID() }, { tipo: 'factura' },
  ]) {
    await expect(create(reina, values)).rejects.toMatchObject({ code: '22023' });
  }
  await expect(create(reina, { monto: '17.2' })).rejects.toMatchObject({ code: '22P02' });
  const request = randomUUID();
  const id = await create(reina, { request });
  await expect(create(reina, { request })).resolves.toBe(id);
  await expect(create(reina, { request, monto: 12 })).rejects.toMatchObject({ code: '23505' });
  expect((await asRole(bilbao, (tx) => tx.query(
    'SELECT event_type, actor FROM public.gestion_locales_traspaso_events WHERE traspaso_id = $1', [id],
  ))).rows).toEqual([{ event_type: 'created', actor: 'reina-prueba' }]);
});

test('documenta transiciones, autorización del receptor y revisiones obsoletas', async () => {
  const id = await create(reina);
  for (const actor of [admin, pv]) {
    await expect(act(actor, randomUUID(), 1, 'confirmar')).rejects.toMatchObject({ code: 'P0002', message: 'not_found' });
  }
  await expect(act(reina, id, 1, 'confirmar')).rejects.toMatchObject(permission);
  await expect(act(bilbao, id, 1, 'cancelar')).rejects.toMatchObject(permission);
  await expect(act(bilbao, id, 1, 'observar', ' \t ')).rejects.toMatchObject({ code: '22023' });
  await act(bilbao, id, 1, 'observar', 'Importe por revisar');
  await expect(act(admin, id, 1, 'confirmar')).rejects.toMatchObject({ code: 'P0001', message: 'stale' });
  await expect(act(bilbao, id, 2, 'confirmar')).rejects.toMatchObject({ code: 'P0001', message: 'invalid_state' });
  await expect(act(bilbao, id, 2, 'reactivar')).rejects.toMatchObject(permission);
  await act(reina, id, 2, 'reactivar', 'Importe revisado');
  await act(bilbao, id, 3, 'confirmar');
  await expect(act(bilbao, id, 3, 'confirmar')).rejects.toMatchObject({ code: 'P0001', message: 'stale' });
  const { rows } = await asRole(reina, (tx) => tx.query(`
    SELECT event_type, actor, reason, previous_snapshot->>'estado' AS previo, snapshot->>'estado' AS estado
    FROM public.gestion_locales_traspaso_events WHERE traspaso_id = $1
    ORDER BY (snapshot->>'revision')::int
  `, [id]));
  expect(rows).toEqual([
    { event_type: 'created', actor: 'reina-prueba', reason: null, previo: null, estado: 'pendiente' },
    { event_type: 'observar', actor: 'bilbao-prueba', reason: 'Importe por revisar', previo: 'pendiente', estado: 'observado' },
    { event_type: 'reactivar', actor: 'reina-prueba', reason: 'Importe revisado', previo: 'observado', estado: 'pendiente' },
    { event_type: 'confirmar', actor: 'bilbao-prueba', reason: 'Verificación de traspaso', previo: 'pendiente', estado: 'confirmado' },
  ]);
});

test('reserva los importes pendientes, observados y confirmados de la factura de gasto de origen', async () => {
  const factura = await createInvoice();
  const invoice = { tipo: 'factura', factura, observacion: null };
  const foreign = await createInvoice('pv');
  const income = await createInvoice('la-reina', 'INGRESO');
  for (const invalid of [foreign, income, randomUUID()]) {
    await expect(create(reina, { ...invoice, factura: invalid })).rejects.toBeDefined();
  }
  const request = randomUUID();
  const first = await create(reina, { ...invoice, request });
  await act(bilbao, first, 1, 'confirmar');
  const second = await create(reina, { ...invoice, monto: 300_000 });
  await act(bilbao, second, 1, 'observar');
  const third = await create(reina, { ...invoice, monto: 300_000 });
  await expect(create(reina, { ...invoice, monto: 1 })).rejects.toMatchObject(capacity);
  await expect(create(reina, { ...invoice, request })).resolves.toBe(first);
  await expect(create(reina, { ...invoice, request, monto: 1 })).rejects.toMatchObject({ code: '23505' });
  await act(admin, second, 2, 'cancelar');
  await expect(create(reina, { ...invoice, monto: 300_000 })).resolves.toEqual(expect.any(String));
  await expect(create(reina, { ...invoice, monto: 1 })).rejects.toMatchObject(capacity);
  await act(admin, third, 1, 'cancelar');
});

test('con reservas, impide anular la factura, convertirla a ingreso o bajar su importe', async () => {
  const factura = await createInvoice();
  const id = await create(reina, { tipo: 'factura', factura });
  const changes = { fecha: date, fecha_emision: date, tipo: 'GASTO', proveedor: 'Proveedor corregido', total_factura: 400_000 };
  await expect(invoiceAction(factura, 'anular')).rejects.toMatchObject(capacity);
  await expect(invoiceAction(factura, 'corregir', { ...changes, tipo: 'INGRESO' })).rejects.toMatchObject(capacity);
  await expect(invoiceAction(factura, 'corregir', { ...changes, total_factura: 399_999 })).rejects.toMatchObject(capacity);
  await invoiceAction(factura, 'corregir', changes);
  await act(admin, id, 1, 'cancelar');
  await asRole(admin, (tx) => tx.query(
    'SELECT public.gestion_locales_factura_accion($1, $2, 2, $3, $4, false, NULL)',
    [factura, 'la-reina', 'anular', 'Ya no tiene reservas'],
  ));
  await expect(create(reina, { tipo: 'factura', factura })).rejects.toBeDefined();
});

test.each([
  { monto: 400_000, gastoOrigen: '600000', gastoDestino: '700000', indiceOrigen: '30.0', indiceDestino: '70.0' },
  { monto: 1_000_000, gastoOrigen: '0', gastoDestino: '1300000', indiceOrigen: '0.0', indiceDestino: '130.0' },
])('traspasar $monto de una factura ajusta ambos locales al confirmar y conserva el cheque', async ({
  monto, gastoOrigen, gastoDestino, indiceOrigen, indiceDestino,
}) => {
  const factura = await createInvoice();
  const id = await create(reina, { tipo: 'factura', factura, monto });
  const legs = async (claims: object | null) => (await asRole(claims, (tx) => tx.query(`
    SELECT sucursal, fecha_imputacion::text, monto_ajuste::text
    FROM public.gestion_locales_traspaso_ajustes WHERE traspaso_id = $1 ORDER BY sucursal
  `, [id]))).rows;
  expect(await legs(admin)).toEqual([]);
  await expect(act(admin, id, 1, 'confirmar')).rejects.toMatchObject(permission);
  expect(await legs(admin)).toEqual([]);
  await act(bilbao, id, 1, 'confirmar');
  const sent = { sucursal: 'la-reina', fecha_imputacion: date, monto_ajuste: String(-monto) };
  const received = { sucursal: 'bilbao', fecha_imputacion: date, monto_ajuste: String(monto) };
  expect(await legs(admin)).toEqual([received, sent]);
  expect(await legs(reina)).toEqual([sent]);
  expect(await legs(bilbao)).toEqual([received]);
  expect(await legs(pv)).toEqual([]);
  expect(await legs(unknown)).toEqual([]);
  expect((await asRole(admin, (tx) => tx.query(`
    SELECT sum(monto_ajuste)::text AS consolidado
    FROM public.gestion_locales_traspaso_ajustes WHERE traspaso_id = $1
  `, [id]))).rows).toEqual([{ consolidado: '0' }]);
  expect((await asRole(admin, (tx) => tx.query(`
    SELECT total_factura::text, numero_cheque FROM public.gestion_locales_facturas WHERE id = $1
  `, [factura]))).rows).toEqual([{ total_factura: '1000000', numero_cheque: '00042' }]);
  expect((await asRole(admin, (tx) => tx.query(`
    WITH base(sucursal, gasto, ventas) AS (
      SELECT branch, total_factura, 2000000 FROM public.gestion_locales_facturas WHERE id = $1
      UNION ALL SELECT 'bilbao', 300000, 1000000
    )
    SELECT base.sucursal, (base.gasto + a.monto_ajuste)::text AS gasto_ajustado,
      round((base.gasto + a.monto_ajuste)::numeric / base.ventas * 100, 1)::text AS indice
    FROM base JOIN public.gestion_locales_traspaso_ajustes a
      ON a.traspaso_id = $2 AND a.sucursal = base.sucursal ORDER BY sucursal
  `, [factura, id]))).rows).toEqual([
    { sucursal: 'bilbao', gasto_ajustado: gastoDestino, indice: indiceDestino },
    { sucursal: 'la-reina', gasto_ajustado: gastoOrigen, indice: indiceOrigen },
  ]);
});

test('el receptor confirma tras la reapertura y el administrador puede cancelar con autorización auditada', async () => {
  const id = await create(reina);
  await closePeriod(true);
  try {
    const pending = await create(reina);
    await act(bilbao, pending, 1, 'observar');
    await act(admin, pending, 2, 'cancelar');
    await expect(act(bilbao, id, 1, 'confirmar')).rejects.toMatchObject({ code: 'P0003' });
    await expect(act(bilbao, id, 1, 'confirmar', 'Autorizo', true)).rejects.toMatchObject(permission);
    await expect(act(admin, id, 1, 'confirmar')).rejects.toMatchObject({ code: 'P0003' });
    await expect(act(admin, id, 1, 'confirmar', ' ', true)).rejects.toMatchObject({ code: '22023' });
    await expect(act(admin, id, 1, 'confirmar', 'Autorización de cierre', true)).rejects.toMatchObject(permission);
    await closePeriod(false);
    await act(bilbao, id, 1, 'confirmar', 'Gasto aceptado por el destino');
    await closePeriod(true);
    await expect(act(admin, id, 2, 'cancelar')).rejects.toMatchObject({ code: 'P0003' });
    await act(admin, id, 2, 'cancelar', 'Anulación de ajuste cerrado', true);
    expect((await asRole(bilbao, (tx) => tx.query(`
      SELECT event_type, period_override, reason FROM public.gestion_locales_traspaso_events
      WHERE traspaso_id = $1 AND event_type <> 'created' ORDER BY (snapshot->>'revision')::int
    `, [id]))).rows).toEqual([
      { event_type: 'confirmar', period_override: false, reason: 'Gasto aceptado por el destino' },
      { event_type: 'cancelar', period_override: true, reason: 'Anulación de ajuste cerrado' },
    ]);
    expect((await asRole(admin, (tx) => tx.query(
      'SELECT sucursal FROM public.gestion_locales_traspaso_ajustes WHERE traspaso_id = $1', [id],
    ))).rows).toEqual([]);
  } finally {
    await closePeriod(false);
  }
});

test('el destinatario solo lee el resumen de la factura vinculada a un traspaso visible', async () => {
  const factura = await createInvoice();
  const linked = await create(reina, { tipo: 'factura', factura });
  const internal = await create(reina);
  const summary = (actor: object | null, id: string, role?: string) =>
    asRole(actor, (tx) => tx.query('SELECT to_jsonb(factura) AS resumen FROM public.gestion_locales_traspaso_factura($1) AS factura', [id]), role);

  for (const actor of [reina, bilbao, admin]) {
    expect((await summary(actor, linked)).rows).toEqual([{ resumen: {
      numero_factura: null, proveedor: 'Proveedor de prueba', fecha_emision: date, total_factura: 1_000_000,
    } }]);
  }
  expect((await summary(bilbao, legacyTransferId)).rows).toEqual((await summary(bilbao, linked)).rows);
  for (const actor of [pv, null, wrongPurpose, unknown]) {
    expect((await summary(actor, linked)).rows).toEqual([]);
  }
  expect((await summary(bilbao, internal)).rows).toEqual([]);
  expect((await summary(bilbao, randomUUID())).rows).toEqual([]);
  await expect(summary(null, linked, 'anon')).rejects.toMatchObject(permission);
  await expect(asRole(bilbao, (tx) => tx.query('SELECT * FROM gestion_locales_private.traspaso_factura_resumen')))
    .rejects.toMatchObject(permission);
  expect((await asRole(bilbao, (tx) => tx.query('SELECT id FROM public.gestion_locales_facturas WHERE id = $1', [factura]))).rows).toEqual([]);
});

test('agrupa por el mes de imputación y conserva totales exactos sobre el máximo entero seguro', async () => {
  const fecha = '2040-12-30';
  const first = await create(reina, { fecha, monto: Number.MAX_SAFE_INTEGER });
  const second = await create(reina, { fecha, monto: Number.MAX_SAFE_INTEGER });
  await act(bilbao, first, 1, 'confirmar');
  await act(bilbao, second, 1, 'confirmar');
  await create(reina, { fecha, monto: Number.MAX_SAFE_INTEGER });
  const totals = async (claims: object | null) => (await asRole(claims, (tx) => tx.query(`
    SELECT sucursal, periodo::text, recibidos, enviados
    FROM public.gestion_locales_traspaso_resumen WHERE periodo = '2040-12-01' ORDER BY sucursal
  `))).rows;
  const sent = { sucursal: 'la-reina', periodo: '2040-12-01', recibidos: '0', enviados: '18014398509481982' };
  const received = { sucursal: 'bilbao', periodo: '2040-12-01', recibidos: '18014398509481982', enviados: '0' };
  expect(await totals(admin)).toEqual([received, sent]);
  expect(await totals(reina)).toEqual([sent]);
  expect(await totals(bilbao)).toEqual([received]);
  expect(await totals(unknown)).toEqual([]);
});
