// src/lib/gestion-locales/gastos-fijos-database.test.ts
// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { PGlite, type Transaction } from '@electric-sql/pglite';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { recordsClaims } from './authorization';

const admin = recordsClaims({ username: 'admin-prueba', role: 'admin' });
const reina = recordsClaims({ username: 'reina-prueba', role: 'local', branch: 'la-reina' });
const lector = { role: 'authenticated', finanza_oca: { purpose: 'gestion-locales-gasto-fijo-lectura', scope: 'servicio', actor: 'informes' } };
const guardar = 'SELECT public.gestion_locales_gastos_fijos_guardar($1, $2, $3, $4, $5::jsonb) AS n';
const accion = 'SELECT public.gestion_locales_gasto_fijo_accion($1, $2, $3, $4, $5::jsonb)';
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
  // Todas las migraciones en orden: la de gastos fijos depende de factura_claims
  // y del catálogo, y así también se prueba que encaja con el esquema real.
  const migrations = new URL('../../../supabase/migrations/', import.meta.url);
  for (const file of readdirSync(migrations).sort()) {
    if (file.endsWith('.sql')) await db.exec(readFileSync(new URL(file, migrations), 'utf8'));
  }
  await db.exec('RESET ROLE');
}, 30000);

afterAll(async () => { await db?.close(); });

function as<T>(claims: object | null, query: (tx: Transaction) => Promise<T>) {
  return db.transaction(async (tx) => {
    await tx.exec('SET LOCAL ROLE authenticated');
    if (claims) await tx.query("SELECT set_config('request.jwt.claims', $1, true)", [JSON.stringify(claims)]);
    return query(tx);
  });
}

const lineas = JSON.stringify([
  { categoria: ' ARRIENDO ', monto: 1209000, nota: null },
  { categoria: 'SUELDOS', monto: 3282000, nota: 'Abril' },
]);

test('admin guarda un mes completo y queda un evento por línea', async () => {
  const id = randomUUID();
  const { rows } = await as(admin, (tx) => tx.query<{ n: number }>(guardar, [id, 'la-reina', 2026, 4, lineas]));
  expect(rows[0].n).toBe(2);
  const saved = await as(admin, (tx) => tx.query(
    `SELECT categoria, monto, periodo::text, estado, revision, origen, created_by
     FROM public.gestion_locales_gastos_fijos WHERE request_id = $1 ORDER BY linea`, [id]));
  expect(saved.rows).toEqual([
    { categoria: 'ARRIENDO', monto: 1209000, periodo: '2026-04-01', estado: 'registrado', revision: 1, origen: 'modulo', created_by: 'admin-prueba' },
    { categoria: 'SUELDOS', monto: 3282000, periodo: '2026-04-01', estado: 'registrado', revision: 1, origen: 'modulo', created_by: 'admin-prueba' },
  ]);
  const events = await as(admin, (tx) => tx.query(
    `SELECT e.event_type FROM public.gestion_locales_gasto_fijo_events e
     JOIN public.gestion_locales_gastos_fijos g ON g.id = e.gasto_fijo_id WHERE g.request_id = $1`, [id]));
  expect(events.rows).toEqual([{ event_type: 'created' }, { event_type: 'created' }]);
});

test('un reintento idéntico no duplica; uno distinto con el mismo requestId falla', async () => {
  const id = randomUUID();
  await as(admin, (tx) => tx.query(guardar, [id, 'pv', 2026, 4, lineas]));
  const again = await as(admin, (tx) => tx.query<{ n: number }>(guardar, [id, 'pv', 2026, 4, lineas]));
  expect(again.rows[0].n).toBe(2);
  const count = await as(admin, (tx) => tx.query<{ c: number }>(
    'SELECT count(*)::int AS c FROM public.gestion_locales_gastos_fijos WHERE request_id = $1', [id]));
  expect(count.rows[0].c).toBe(2);
  await expect(as(admin, (tx) => tx.query(guardar, [id, 'pv', 2026, 5, lineas])))
    .rejects.toMatchObject({ code: '23505' });
});

test('el mismo requestId con otro monto, categoría o nota falla en vez de darse por guardado', async () => {
  const id = randomUUID();
  await as(admin, (tx) => tx.query(guardar, [id, 'bilbao', 2026, 6, lineas]));
  for (const cambio of [{ monto: 3282001 }, { categoria: 'AGUA' }, { nota: 'Mayo' }]) {
    const otras = JSON.stringify([
      { categoria: ' ARRIENDO ', monto: 1209000, nota: null },
      { categoria: 'SUELDOS', monto: 3282000, nota: 'Abril', ...cambio },
    ]);
    await expect(as(admin, (tx) => tx.query(guardar, [id, 'bilbao', 2026, 6, otras])))
      .rejects.toMatchObject({ code: '23505' });
  }
});

test('un reintento idéntico después de corregir el mes devuelve la cantidad guardada', async () => {
  const id = randomUUID();
  await as(admin, (tx) => tx.query(guardar, [id, 'bilbao', 2026, 7, lineas]));
  const { rows: [row] } = await as(admin, (tx) => tx.query<{ id: string }>(
    'SELECT id FROM public.gestion_locales_gastos_fijos WHERE request_id = $1 AND linea = 1', [id]));
  await as(admin, (tx) => tx.query(accion, [row.id, 1, 'corregir', 'Era de agosto',
    JSON.stringify({ categoria: 'ARRIENDO', monto: 1209000, anio: 2026, mes: 8, nota: null })]));
  const again = await as(admin, (tx) => tx.query<{ n: number }>(guardar, [id, 'bilbao', 2026, 7, lineas]));
  expect(again.rows[0].n).toBe(2);
});

test('guardar es todo o nada: una línea inválida no deja ninguna', async () => {
  const id = randomUUID();
  const malas = JSON.stringify([{ categoria: 'ENEL', monto: 10 }, { categoria: 'AGUA', monto: 0 }]);
  await expect(as(admin, (tx) => tx.query(guardar, [id, 'bilbao', 2026, 4, malas]))).rejects.toMatchObject({ code: '22023' });
  const count = await as(admin, (tx) => tx.query<{ c: number }>(
    'SELECT count(*)::int AS c FROM public.gestion_locales_gastos_fijos WHERE request_id = $1', [id]));
  expect(count.rows[0].c).toBe(0);
});

test('un perfil local no lee, no guarda ni actúa, aunque el destino sea su sucursal', async () => {
  await as(admin, (tx) => tx.query(guardar, [randomUUID(), 'la-reina', 2026, 3, lineas]));
  expect((await as(reina, (tx) => tx.query('SELECT id FROM public.gestion_locales_gastos_fijos'))).rows).toEqual([]);
  expect((await as(reina, (tx) => tx.query('SELECT id FROM public.gestion_locales_gasto_fijo_events'))).rows).toEqual([]);
  await expect(as(reina, (tx) => tx.query(guardar, [randomUUID(), 'la-reina', 2026, 3, lineas])))
    .rejects.toMatchObject({ code: '42501' });
  const { rows: [row] } = await as(admin, (tx) => tx.query<{ id: string }>(
    "SELECT id FROM public.gestion_locales_gastos_fijos WHERE destino = 'la-reina' LIMIT 1"));
  await expect(as(reina, (tx) => tx.query(accion, [row.id, 1, 'anular', 'No corresponde', null])))
    .rejects.toMatchObject({ code: '42501' });
  expect((await as(null, (tx) => tx.query('SELECT id FROM public.gestion_locales_gastos_fijos'))).rows).toEqual([]);
});

test('el lector de servicio solo lee gastos registrados y no ve eventos ni puede escribir', async () => {
  const id = randomUUID();
  await as(admin, (tx) => tx.query(guardar, [id, 'indirecto', 2026, 2, lineas]));
  const read = await as(lector, (tx) => tx.query(
    "SELECT destino FROM public.gestion_locales_gastos_fijos WHERE request_id = $1", [id]));
  expect(read.rows).toHaveLength(2);
  expect((await as(lector, (tx) => tx.query('SELECT id FROM public.gestion_locales_gasto_fijo_events'))).rows).toEqual([]);
  await expect(as(lector, (tx) => tx.query(guardar, [randomUUID(), 'pv', 2026, 2, lineas])))
    .rejects.toMatchObject({ code: '42501' });
  const { rows: [row] } = await as(admin, (tx) => tx.query<{ id: string }>(
    'SELECT id FROM public.gestion_locales_gastos_fijos WHERE request_id = $1 AND linea = 1', [id]));
  await as(admin, (tx) => tx.query(accion, [row.id, 1, 'anular', 'Repetido', null]));
  const visibles = 'SELECT linea, estado FROM public.gestion_locales_gastos_fijos WHERE request_id = $1 ORDER BY linea';
  expect((await as(lector, (tx) => tx.query(visibles, [id]))).rows).toEqual([{ linea: 2, estado: 'registrado' }]);
  expect((await as(admin, (tx) => tx.query(visibles, [id]))).rows).toEqual([
    { linea: 1, estado: 'anulado' }, { linea: 2, estado: 'registrado' },
  ]);
  // El propósito de lectura no abre otras tablas del módulo.
  expect((await as(lector, (tx) => tx.query('SELECT id FROM public.gestion_locales_facturas'))).rows).toEqual([]);
});

test('corregir, anular y restaurar suben la revisión y auditan con motivo', async () => {
  const id = randomUUID();
  await as(admin, (tx) => tx.query(guardar, [id, 'pt', 2026, 4, JSON.stringify([{ categoria: 'ENEL', monto: 100 }])]));
  const { rows: [row] } = await as(admin, (tx) => tx.query<{ id: string }>(
    'SELECT id FROM public.gestion_locales_gastos_fijos WHERE request_id = $1', [id]));
  await as(admin, (tx) => tx.query(accion, [row.id, 1, 'corregir', 'Monto real',
    JSON.stringify({ categoria: 'ENEL', monto: 150, anio: 2026, mes: 3, nota: null })]));
  await expect(as(admin, (tx) => tx.query(accion, [row.id, 1, 'anular', 'Repetido', null])))
    .rejects.toThrow(/stale/);
  await as(admin, (tx) => tx.query(accion, [row.id, 2, 'anular', 'Repetido', null]));
  await expect(as(admin, (tx) => tx.query(accion, [row.id, 3, 'anular', 'Otra vez', null])))
    .rejects.toThrow(/invalid_state/);
  await as(admin, (tx) => tx.query(accion, [row.id, 3, 'restaurar', 'Era válido', null]));
  const final = await as(admin, (tx) => tx.query(
    'SELECT monto, mes, estado, revision FROM public.gestion_locales_gastos_fijos WHERE id = $1', [row.id]));
  expect(final.rows).toEqual([{ monto: 150, mes: 3, estado: 'registrado', revision: 4 }]);
  const events = await as(admin, (tx) => tx.query<{ event_type: string; reason: string | null }>(
    'SELECT event_type, reason FROM public.gestion_locales_gasto_fijo_events WHERE gasto_fijo_id = $1 ORDER BY created_at', [row.id]));
  expect(events.rows.map((e) => e.event_type)).toEqual(['created', 'corregir', 'anular', 'restaurar']);
  await expect(as(admin, (tx) => tx.query(accion, [row.id, 4, 'anular', '  ', null]))).rejects.toMatchObject({ code: '22023' });
});

test('el resumen suma solo lo registrado dentro del filtro', async () => {
  const id = randomUUID();
  await as(admin, (tx) => tx.query(guardar, [id, 'produccion', 2025, 12, JSON.stringify([
    { categoria: 'HORNO', monto: 1000 }, { categoria: 'ENEL', monto: 500 }, { categoria: 'GAS', monto: 300 },
  ])]));
  const { rows: [anulada] } = await as(admin, (tx) => tx.query<{ id: string }>(
    'SELECT id FROM public.gestion_locales_gastos_fijos WHERE request_id = $1 AND linea = 3', [id]));
  await as(admin, (tx) => tx.query(accion, [anulada.id, 1, 'anular', 'No corresponde', null]));
  const { rows } = await as(admin, (tx) => tx.query<{ cantidad: number; total: string }>(
    "SELECT cantidad::int, total::text FROM public.gestion_locales_gastos_fijos_resumen('produccion', '2025-12-01', '2025-12-01', NULL)"));
  expect(rows).toEqual([{ cantidad: 2, total: '1500' }]);
  const soloEnel = await as(admin, (tx) => tx.query<{ total: string }>(
    "SELECT total::text FROM public.gestion_locales_gastos_fijos_resumen('produccion', NULL, NULL, 'enel')"));
  expect(soloEnel.rows[0].total).toBe('500');
});

test('el resumen se puede llamar sin parámetros o con solo algunos, como lo hace PostgREST', async () => {
  await as(admin, (tx) => tx.query(guardar, [randomUUID(), 'pv', 2024, 1, JSON.stringify([{ categoria: 'ENEL', monto: 40 }])]));
  const resumen = (args: string) => as(admin, (tx) => tx.query<{ cantidad: number; total: string }>(
    `SELECT cantidad::int, total::text FROM public.gestion_locales_gastos_fijos_resumen(${args})`));
  const esperado = async (where: string) => (await as(admin, (tx) => tx.query(
    `SELECT count(*)::int AS cantidad, COALESCE(sum(monto), 0)::text AS total
     FROM public.gestion_locales_gastos_fijos WHERE estado = 'registrado' AND ${where}`))).rows;
  expect((await resumen('')).rows).toEqual(await esperado('true'));
  expect((await resumen("p_destino => 'pv'")).rows).toEqual(await esperado("destino = 'pv'"));
});

const catalogo = `SELECT valor, estado FROM public.gestion_locales_catalogos
  WHERE catalogo = 'categoria_gasto_fijo' AND lower(valor) = lower($1)`;

test('la semilla de CONFG deja las categorías aprobadas', async () => {
  const { rows } = await as(admin, (tx) => tx.query(catalogo, ['LEYES SOCIALES']));
  expect(rows).toEqual([{ valor: 'LEYES SOCIALES', estado: 'aprobado' }]);
});

test('guardar un gasto con una categoría nueva la crea aprobada, y aprueba una pendiente', async () => {
  await as(admin, (tx) => tx.query(guardar, [randomUUID(), 'pv', 2026, 6, JSON.stringify([{ categoria: 'Mantención vitrina', monto: 9 }])]));
  expect((await as(admin, (tx) => tx.query(catalogo, ['mantención vitrina']))).rows)
    .toEqual([{ valor: 'Mantención vitrina', estado: 'aprobado' }]);
  await as(admin, (tx) => tx.query("SELECT public.gestion_locales_catalogo_crear('categoria_gasto_fijo', 'Gas licuado')"));
  expect((await as(admin, (tx) => tx.query(catalogo, ['Gas licuado']))).rows[0]).toMatchObject({ estado: 'pendiente' });
  await as(admin, (tx) => tx.query(guardar, [randomUUID(), 'pv', 2026, 6, JSON.stringify([{ categoria: 'gas  licuado', monto: 9 }])]));
  expect((await as(admin, (tx) => tx.query(catalogo, ['Gas licuado']))).rows[0]).toMatchObject({ estado: 'aprobado' });
});

test('el catálogo nuevo admite edición y desactivación desde Catálogos', async () => {
  const { rows: [nuevo] } = await as(admin, (tx) => tx.query<{ id: string }>(
    "SELECT public.gestion_locales_catalogo_guardar('categoria_gasto_fijo', 'Seguro incendio', 'Alta', NULL, NULL, NULL, false) AS id"));
  await as(admin, (tx) => tx.query('SELECT public.gestion_locales_catalogo_disponibilidad($1, 1, false)', [nuevo.id]));
  expect((await as(admin, (tx) => tx.query(catalogo, ['Seguro incendio']))).rows[0]).toMatchObject({ estado: 'inactivo' });
  await expect(as(admin, (tx) => tx.query(
    "SELECT public.gestion_locales_catalogo_guardar('categoria_gasto_fijo', $1, 'Alta', NULL, NULL, NULL, false)", ['x'.repeat(121)])))
    .rejects.toMatchObject({ code: '22023' });
});

test('los eventos aparecen en el historial solo para admin', async () => {
  const id = randomUUID();
  await as(admin, (tx) => tx.query(guardar, [id, 'bilbao', 2026, 7, JSON.stringify([{ categoria: 'ENEL', monto: 77 }])]));
  const sql = "SELECT modulo, branch, referencia FROM public.gestion_locales_historial WHERE modulo = 'gastos-fijos' AND referencia = 'ENEL · 2026-07'";
  expect((await as(admin, (tx) => tx.query(sql))).rows).toEqual([{ modulo: 'gastos-fijos', branch: 'bilbao', referencia: 'ENEL · 2026-07' }]);
  expect((await as(recordsClaims({ username: 'b', role: 'local', branch: 'bilbao' }), (tx) => tx.query(sql))).rows).toEqual([]);
});

test('la importación inserta con origen importacion, es idempotente y no la puede llamar authenticated', async () => {
  const filas = JSON.stringify([
    { destino: 'la-reina', categoria: 'ARRIENDO', monto: 1208100, anio: 2026, mes: 3, clave: 'LAREINA:2' },
    { destino: 'indirecto', categoria: 'PARCELA', monto: 1137460, anio: 2026, mes: 4, clave: 'GASTOINDIRECTO:2' },
  ]);
  await db.exec('SET ROLE migration_owner');
  try {
    expect((await db.query<{ n: number }>("SELECT gestion_locales_private.gastos_fijos_importar($1::jsonb, 'importacion-planilla') AS n", [filas])).rows[0].n).toBe(2);
    expect((await db.query<{ n: number }>("SELECT gestion_locales_private.gastos_fijos_importar($1::jsonb, 'importacion-planilla') AS n", [filas])).rows[0].n).toBe(0);
  } finally {
    await db.exec('RESET ROLE');
  }
  const { rows } = await as(admin, (tx) => tx.query(
    "SELECT destino, origen FROM public.gestion_locales_gastos_fijos WHERE origen = 'importacion' ORDER BY destino"));
  expect(rows).toEqual([{ destino: 'indirecto', origen: 'importacion' }, { destino: 'la-reina', origen: 'importacion' }]);
  await expect(as(admin, (tx) => tx.query("SELECT gestion_locales_private.gastos_fijos_importar('[]'::jsonb, 'x')")))
    .rejects.toThrow(/permission denied/);
});

test('un perfil local no ve ni crea categorías de gasto fijo, y los demás catálogos siguen igual', async () => {
  const local = recordsClaims({ username: 'b', role: 'local', branch: 'bilbao' });
  const alta = 'SELECT public.gestion_locales_catalogo_guardar($1, $2, \'Alta\', NULL, NULL, NULL, false) AS id';
  const eventos = 'SELECT estado FROM public.gestion_locales_catalogo_events WHERE catalogo_id = $1';
  const crear = async (catalogo: string, valor: string) =>
    (await as(admin, (tx) => tx.query<{ id: string }>(alta, [catalogo, valor]))).rows[0].id;
  const categoria = await crear('categoria_gasto_fijo', 'Categoría reservada');
  const proveedor = await crear('proveedor', 'Proveedor visible');
  const eliminado = await crear('proveedor', 'Proveedor eliminado');
  await as(admin, (tx) => tx.query('SELECT public.gestion_locales_catalogo_eliminar($1, 1)', [eliminado]));

  expect((await as(local, (tx) => tx.query(
    "SELECT id FROM public.gestion_locales_catalogos WHERE catalogo = 'categoria_gasto_fijo'"))).rows).toEqual([]);
  expect((await as(admin, (tx) => tx.query(eventos, [categoria]))).rows).toHaveLength(1);
  expect((await as(local, (tx) => tx.query(eventos, [categoria]))).rows).toEqual([]);
  await expect(as(local, (tx) => tx.query("SELECT public.gestion_locales_catalogo_crear('categoria_gasto_fijo', 'X')")))
    .rejects.toMatchObject({ code: '42501' });

  expect((await as(local, (tx) => tx.query(
    'SELECT valor FROM public.gestion_locales_catalogos WHERE id = $1', [proveedor]))).rows)
    .toEqual([{ valor: 'Proveedor visible' }]);
  expect((await as(local, (tx) => tx.query(eventos, [proveedor]))).rows).toHaveLength(1);
  expect((await as(local, (tx) => tx.query(eventos, [eliminado]))).rows).toHaveLength(2);
});
