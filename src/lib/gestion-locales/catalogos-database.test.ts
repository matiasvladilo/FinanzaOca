// @vitest-environment node
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite, type Transaction } from '@electric-sql/pglite';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { recordsClaims } from './authorization';

const admin = recordsClaims({ username: 'admin-prueba', role: 'admin' });
const bilbao = recordsClaims({ username: 'bilbao-prueba', role: 'local', branch: 'bilbao' });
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
  for (const file of readdirSync(migrations).sort()) {
    if (file.endsWith('.sql')) await db.exec(readFileSync(new URL(file, migrations), 'utf8'));
  }
  await db.exec('RESET ROLE');
}, 30000);

afterAll(async () => { await db?.close(); });

type Claims = object | null;

function asRole<T>(claims: Claims, query: (tx: Transaction) => Promise<T>, role = 'authenticated') {
  return db.transaction(async (tx) => {
    await tx.exec(`SET LOCAL ROLE ${role}`);
    if (claims) await tx.query("SELECT set_config('request.jwt.claims', $1, true)", [JSON.stringify(claims)]);
    return query(tx);
  });
}

function crear(claims: Claims, catalogo: string, valor: string) {
  return asRole(claims, (tx) => tx.query<{ id: string }>(
    'SELECT public.gestion_locales_catalogo_crear($1, $2) AS id', [catalogo, valor]));
}

function resolver(claims: Claims, id: string, estado: string, destino: string | null, motivo: string) {
  return asRole(claims, (tx) => tx.query(
    'SELECT public.gestion_locales_catalogo_resolver($1, $2, $3, $4)', [id, estado, destino, motivo]));
}

test('un local crea una entrada y nace pendiente con su autor', async () => {
  const { rows } = await crear(bilbao, 'proveedor', '  Molinos del Sur  ');
  const leido = await asRole(bilbao, (tx) => tx.query<{ valor: string; estado: string; created_by: string }>(
    'SELECT valor, estado, created_by FROM public.gestion_locales_catalogos WHERE id = $1', [rows[0].id]));
  expect(leido.rows[0]).toMatchObject({
    valor: 'Molinos del Sur', estado: 'pendiente', created_by: 'bilbao-prueba',
  });
});

test('no se puede repetir un valor que solo difiere en mayúsculas o espacios', async () => {
  await crear(admin, 'proveedor', 'Coca Cola');
  await expect(crear(admin, 'proveedor', '  coca   cola ')).rejects.toThrow();
});

test('el mismo valor puede existir en dos catálogos distintos', async () => {
  await crear(admin, 'tipo_merma', 'Vencido');
  await expect(crear(admin, 'producto_merma', 'Vencido')).resolves.toBeDefined();
});

test('rechaza un catálogo desconocido y un valor vacío', async () => {
  await expect(crear(admin, 'inventado', 'Algo')).rejects.toThrow();
  await expect(crear(admin, 'proveedor', '   ')).rejects.toThrow();
});

test('un tipo de merma no puede superar los 120 caracteres aunque un proveedor sí', async () => {
  await expect(crear(admin, 'tipo_merma', 'A'.repeat(121))).rejects.toThrow();
  await expect(crear(admin, 'proveedor', 'A'.repeat(200))).resolves.toBeDefined();
});

test('solo un administrador resuelve una entrada', async () => {
  const { rows } = await crear(bilbao, 'proveedor', 'Lácteos del Valle');
  await expect(resolver(bilbao, rows[0].id, 'aprobado', null, 'Correcto')).rejects.toThrow();
  await expect(resolver(admin, rows[0].id, 'aprobado', null, 'Correcto')).resolves.toBeDefined();
});

test('se puede descartar sin fusionar, y fusionar deja la entrada apuntando al destino', async () => {
  const suelta = (await crear(bilbao, 'proveedor', 'asdkjh')).rows[0].id;
  await resolver(admin, suelta, 'descartado', null, 'Texto sin sentido');

  const buena = (await crear(admin, 'proveedor', 'Molinos Patagónicos')).rows[0].id;
  const variante = (await crear(bilbao, 'proveedor', 'molinos patagonicos SA')).rows[0].id;
  await resolver(admin, variante, 'descartado', buena, 'Mismo proveedor');

  const leido = await asRole(admin, (tx) => tx.query<{ estado: string; fusionado_en: string | null }>(
    'SELECT estado, fusionado_en FROM public.gestion_locales_catalogos WHERE id = ANY($1)', [[suelta, variante]]));
  expect(leido.rows).toEqual(expect.arrayContaining([
    { estado: 'descartado', fusionado_en: null },
    { estado: 'descartado', fusionado_en: buena },
  ]));
});

test('fusionar no toca los registros ya guardados', async () => {
  // Es la garantía central del diseño: una fusión de catálogo no es una
  // corrección aprobada de cada factura que usaba ese texto.
  const requestId = '99999999-8888-4777-8666-555555555555';
  await asRole(bilbao, (tx) => tx.query(
    `INSERT INTO public.gestion_locales_facturas
       (branch, fecha, fecha_emision, tipo, proveedor, total_factura, request_id)
     VALUES ('bilbao', '2026-10-05', '2026-10-20', 'GASTO', 'molinos del norte SA', 1000, $1)`,
    [requestId]));

  const buena = (await crear(admin, 'proveedor', 'Molinos del Norte SpA')).rows[0].id;
  const variante = (await crear(bilbao, 'proveedor', 'molinos del norte SA')).rows[0].id;
  await resolver(admin, variante, 'descartado', buena, 'Mismo proveedor');

  const factura = await asRole(bilbao, (tx) => tx.query<{ proveedor: string }>(
    'SELECT proveedor FROM public.gestion_locales_facturas WHERE request_id = $1', [requestId]));
  expect(factura.rows[0].proveedor).toBe('molinos del norte SA');
});

test('una entrada no se puede fusionar consigo misma', async () => {
  const { rows } = await crear(admin, 'proveedor', 'Vinos del Maipo');
  await expect(resolver(admin, rows[0].id, 'descartado', rows[0].id, 'Error')).rejects.toThrow();
});

test('fusionar deja constancia en el historial', async () => {
  const destino = (await crear(admin, 'tipo_merma', 'Corporativo')).rows[0].id;
  const origen = (await crear(bilbao, 'tipo_merma', 'corporativos')).rows[0].id;
  await resolver(admin, origen, 'descartado', destino, 'Mismo tipo');
  const eventos = await asRole(admin, (tx) => tx.query<{ actor: string; reason: string }>(
    'SELECT actor, reason FROM public.gestion_locales_catalogo_events WHERE catalogo_id = $1', [origen]));
  expect(eventos.rows).toContainEqual({ actor: 'admin-prueba', reason: 'Mismo tipo' });
});

test('el cliente no puede falsificar el autor ni escribir la tabla directo', async () => {
  await expect(asRole(bilbao, (tx) => tx.query(
    "INSERT INTO public.gestion_locales_catalogos (catalogo, valor, created_by) VALUES ('proveedor', 'X', 'otro')",
  ))).rejects.toThrow();
});

test('una sesión sin claims del módulo no ve ninguna entrada', async () => {
  // RLS filtra filas, no lanza: sin claims el resultado llega vacío aunque la
  // tabla tenga entradas. Por eso se compara contra lo que sí ve un local.
  const conClaims = await asRole(bilbao, (tx) => tx.query('SELECT id FROM public.gestion_locales_catalogos'));
  expect(conClaims.rows.length).toBeGreaterThan(0);

  const sinClaims = await asRole(null, (tx) => tx.query('SELECT id FROM public.gestion_locales_catalogos'));
  expect(sinClaims.rows).toHaveLength(0);
});

function asignarTipo(claims: Claims, id: string, tipo: string | null, motivo: string) {
  return asRole(claims, (tx) => tx.query(
    'SELECT public.gestion_locales_catalogo_asignar_tipo($1, $2, $3)', [id, tipo, motivo]));
}

function perteneceA(id: string) {
  return asRole(admin, (tx) => tx.query<{ pertenece_a: string | null }>(
    'SELECT pertenece_a FROM public.gestion_locales_catalogos WHERE id = $1', [id]),
  'migration_owner').then((r) => r.rows[0].pertenece_a);
}

test('un producto solo pertenece a un tipo de merma aprobado', async () => {
  const tipo = (await crear(admin, 'tipo_merma', 'Vencido PT')).rows[0].id;
  const proveedor = (await crear(admin, 'proveedor', 'Proveedor PT')).rows[0].id;
  const producto = (await crear(admin, 'producto_merma', 'Pan PT')).rows[0].id;

  // Pendiente todavía: colgar de un tipo sin aprobar lo dejaría fuera de lista.
  await expect(asignarTipo(admin, producto, tipo, 'x')).rejects.toThrow();
  await resolver(admin, tipo, 'aprobado', null, 'ok');
  await expect(asignarTipo(admin, producto, tipo, 'x')).resolves.toBeDefined();

  // Ni de un proveedor, ni asignado por quien no es administrador.
  await expect(asignarTipo(admin, producto, proveedor, 'x')).rejects.toThrow();
  await expect(asignarTipo(bilbao, producto, tipo, 'x')).rejects.toThrow();
  await expect(asignarTipo(admin, proveedor, tipo, 'x')).rejects.toThrow();
});

test('fusionar un tipo arrastra sus productos al destino', async () => {
  const fruta = (await crear(admin, 'tipo_merma', 'Fruta PT2')).rows[0].id;
  const mixto = (await crear(admin, 'tipo_merma', 'Verdura/Fruta PT2')).rows[0].id;
  const pera = (await crear(admin, 'producto_merma', 'Pera PT2')).rows[0].id;
  await resolver(admin, fruta, 'aprobado', null, 'ok');
  await resolver(admin, mixto, 'aprobado', null, 'ok');
  await asignarTipo(admin, pera, fruta, 'es fruta');

  await resolver(admin, fruta, 'descartado', mixto, 'se unifica con verdura');

  // Sin esto la pera quedaría colgando de un tipo descartado y no aparecería
  // al elegir ningún tipo.
  expect(await perteneceA(pera)).toBe(mixto);
});

test('no se descarta un tipo con productos si no hay destino que los reciba', async () => {
  const tipo = (await crear(admin, 'tipo_merma', 'Suelto PT3')).rows[0].id;
  const producto = (await crear(admin, 'producto_merma', 'Algo PT3')).rows[0].id;
  await resolver(admin, tipo, 'aprobado', null, 'ok');
  await asignarTipo(admin, producto, tipo, 'va acá');

  await expect(resolver(admin, tipo, 'descartado', null, 'ya no va')).rejects.toThrow();

  // Liberado el producto, el tipo sí se puede descartar.
  await asignarTipo(admin, producto, null, 'sin tipo');
  await expect(resolver(admin, tipo, 'descartado', null, 'ya no va')).resolves.toBeDefined();
});
