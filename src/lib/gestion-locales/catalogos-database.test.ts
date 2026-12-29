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

function guardar(claims: Claims, campos: {
  catalogo: string; valor: string; motivo: string; id?: string; revision?: number; tipo?: string | null;
}) {
  return asRole(claims, (tx) => tx.query<{ id: string }>(
    'SELECT public.gestion_locales_catalogo_guardar($1, $2, $3, $4, $5, $6, $7) AS id',
    [campos.catalogo, campos.valor, campos.motivo, campos.id ?? null, campos.revision ?? null,
      campos.tipo ?? null, campos.tipo !== undefined]));
}

test('el alta administrativa queda aprobada y registra autor, nombre y motivo', async () => {
  const alta = { catalogo: 'proveedor', valor: '  Trigal  Nuevo  ', motivo: 'Proveedor incorporado' };
  await expect(guardar(bilbao, alta)).rejects.toMatchObject({ code: '42501' });
  const id = (await guardar(admin, alta)).rows[0].id;
  const registro = await asRole(admin, (tx) => tx.query(
    'SELECT valor, estado, created_by, revision FROM public.gestion_locales_catalogos WHERE id = $1', [id]));
  expect(registro.rows).toEqual([{ valor: 'Trigal Nuevo', estado: 'aprobado', created_by: 'admin-prueba', revision: 1 }]);
  const eventos = await asRole(admin, (tx) => tx.query(
    'SELECT valor_anterior, valor_nuevo, actor, reason FROM public.gestion_locales_catalogo_events WHERE catalogo_id = $1', [id]));
  expect(eventos.rows).toEqual([{ valor_anterior: null, valor_nuevo: 'Trigal Nuevo', actor: 'admin-prueba', reason: 'Proveedor incorporado' }]);
});

test('renombrar conserva el ID y deja un alias sin reescribir la factura registrada', async () => {
  const id = (await guardar(admin, { catalogo: 'proveedor', valor: 'Trigal Anterior', motivo: 'Alta' })).rows[0].id;
  const requestId = '0f5c79b1-8c37-4cdf-94ea-7bd091d07029';
  await asRole(bilbao, (tx) => tx.query(
    `INSERT INTO public.gestion_locales_facturas
       (branch, fecha, fecha_emision, tipo, proveedor, total_factura, request_id)
     VALUES ('bilbao', '2026-10-05', '2026-10-20', 'GASTO', 'Trigal Anterior', 1000, $1)`, [requestId]));
  const edicion = { id, catalogo: 'proveedor', revision: 1, valor: 'Trigal Actual', motivo: 'Corrige la razón social' };
  await expect(guardar(bilbao, edicion)).rejects.toMatchObject({ code: '42501' });
  expect((await guardar(admin, edicion)).rows[0].id).toBe(id);
  await expect(guardar(admin, { ...edicion, valor: 'Trigal Desactualizado' })).rejects.toMatchObject({ code: 'P0001' });

  const catalogo = await asRole(admin, (tx) => tx.query(
    "SELECT valor, estado, fusionado_en FROM public.gestion_locales_catalogos WHERE id = $1 OR fusionado_en = $1", [id]));
  expect(catalogo.rows).toEqual(expect.arrayContaining([
    { valor: 'Trigal Actual', estado: 'aprobado', fusionado_en: null },
    { valor: 'Trigal Anterior', estado: 'descartado', fusionado_en: id },
  ]));
  const factura = await asRole(bilbao, (tx) => tx.query(
    'SELECT proveedor FROM public.gestion_locales_facturas WHERE request_id = $1', [requestId]));
  expect(factura.rows).toEqual([{ proveedor: 'Trigal Anterior' }]);
  const auditoria = await asRole(admin, (tx) => tx.query(
    'SELECT valor_anterior, valor_nuevo FROM public.gestion_locales_catalogo_events WHERE catalogo_id = $1 AND valor_anterior IS NOT NULL', [id]));
  expect(auditoria.rows).toEqual([{ valor_anterior: 'Trigal Anterior', valor_nuevo: 'Trigal Actual' }]);
});

test('crea y modifica productos con tipo aprobado sin perder sus relaciones al renombrar el tipo', async () => {
  const tipo = (await guardar(admin, { catalogo: 'tipo_merma', valor: 'Tipo Especial', motivo: 'Alta' })).rows[0].id;
  const producto = (await guardar(admin, { catalogo: 'producto_merma', valor: 'Integral Especial', motivo: 'Alta', tipo })).rows[0].id;
  await guardar(admin, { catalogo: 'tipo_merma', valor: 'Otro Tipo Especial', motivo: 'Error de digitación', id: tipo, revision: 1 });
  expect(await perteneceA(producto)).toBe(tipo);
  await guardar(admin, { catalogo: 'producto_merma', valor: 'Pan Especial', motivo: 'Abre a todos los tipos', id: producto, revision: 1, tipo: null });
  expect(await perteneceA(producto)).toBeNull();
});

test('recupera el nombre de un alias propio sin perder su ID ni los registros históricos', async () => {
  const catalogo = 'persona_retiro';
  const valor = 'Nombre de prueba original';
  const anterior = 'Nombre de prueba actual';
  const id = (await guardar(admin, { catalogo, valor: anterior, motivo: 'Alta' })).rows[0].id;
  const alias = (await crear(bilbao, catalogo, valor)).rows[0].id;
  await resolver(admin, alias, 'descartado', id, 'Misma persona');
  const retiro = await asRole(bilbao, (tx) => tx.query<{ id: string }>(
    "SELECT public.gestion_locales_merma_crear(gen_random_uuid(), 'bilbao', $1, 'Corporativo', 1000, '2026-12-14') AS id",
    [anterior]));

  const edicion = { id, catalogo, revision: 1, motivo: 'Edición' };
  const otro = (await guardar(admin, { catalogo, valor: 'Otra persona de prueba', motivo: 'Alta' })).rows[0].id;
  const aliasAjeno = (await crear(bilbao, catalogo, 'Otro alias de prueba')).rows[0].id;
  await resolver(admin, aliasAjeno, 'descartado', otro, 'Otra persona');
  await expect(guardar(admin, { ...edicion, valor: 'Otro alias de prueba' })).rejects.toMatchObject({ code: '23505' });

  expect((await guardar(admin, { ...edicion, valor: '  NOMBRE de prueba original  ' })).rows[0].id).toBe(id);
  const filas = await asRole(admin, (tx) => tx.query(
    'SELECT id, valor, estado, fusionado_en FROM public.gestion_locales_catalogos WHERE id IN ($1,$2)', [id, alias]));
  expect(filas.rows).toEqual(expect.arrayContaining([
    { id, valor: 'NOMBRE de prueba original', estado: 'aprobado', fusionado_en: null },
    { id: alias, valor: anterior, estado: 'descartado', fusionado_en: id },
  ]));
  expect(filas.rows).toHaveLength(2);
  const eventos = await asRole(admin, (tx) => tx.query(
    'SELECT catalogo_id, destino, valor_anterior, valor_nuevo FROM public.gestion_locales_catalogo_events WHERE catalogo_id IN ($1, $2) AND previo_estado <> \'nuevo\'', [id, alias]));
  expect(eventos.rows).toEqual(expect.arrayContaining([
    { catalogo_id: alias, destino: id, valor_anterior: null, valor_nuevo: null },
    { catalogo_id: alias, destino: id, valor_anterior: valor, valor_nuevo: anterior },
    { catalogo_id: id, destino: null, valor_anterior: anterior, valor_nuevo: 'NOMBRE de prueba original' },
  ]));
  const historial = await asRole(bilbao, (tx) => tx.query(
    'SELECT producto FROM public.gestion_locales_mermas WHERE id = $1', [retiro.rows[0].id]));
  expect(historial.rows).toEqual([{ producto: anterior }]);
});

test('editar una entrada pendiente conserva el estado y rechaza duplicados en la misma transacción', async () => {
  const id = (await crear(bilbao, 'persona_retiro', 'Retiro Original')).rows[0].id;
  await guardar(admin, { catalogo: 'persona_retiro', valor: 'Retiro Ya Existente', motivo: 'Alta' });
  const edicion = { catalogo: 'persona_retiro', id, revision: 1, motivo: 'Ajuste', valor: 'Retiro Corregido' };
  await expect(guardar(admin, { ...edicion, valor: 'retiro ya existente' })).rejects.toMatchObject({ code: '23505' });
  await guardar(admin, edicion);
  const registro = await asRole(admin, (tx) => tx.query(
    'SELECT valor, estado FROM public.gestion_locales_catalogos WHERE id = $1', [id]));
  expect(registro.rows).toEqual([{ valor: 'Retiro Corregido', estado: 'pendiente' }]);
});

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

test.each(['proveedor', 'producto_merma'])('desactiva y reactiva %s conservando el ID y la auditoría', async (catalogo) => {
  const valor = 'Entrada Temporal';
  const id = (await guardar(admin, { catalogo, valor, motivo: 'Alta' })).rows[0].id;
  const cambiar = (claims: Claims, revision: number, activo: boolean) => asRole(claims, (tx) => tx.query(
    'SELECT public.gestion_locales_catalogo_disponibilidad($1, $2, $3)', [id, revision, activo]));
  await expect(cambiar(bilbao, 1, false)).rejects.toThrow(/forbidden/);
  await cambiar(admin, 1, false);
  await expect(cambiar(admin, 1, true)).rejects.toThrow(/stale/);
  await expect(resolver(admin, id, 'aprobado', null, 'Aprobar')).rejects.toThrow(/invalid_state/);

  const leido = () => asRole(bilbao, (tx) => tx.query(
    'SELECT valor, estado, revision FROM public.gestion_locales_catalogos WHERE id = $1', [id]));
  expect((await leido()).rows).toEqual([{ valor, estado: 'inactivo', revision: 2 }]);
  await cambiar(admin, 2, true);
  expect((await leido()).rows).toEqual([{ valor, estado: 'aprobado', revision: 3 }]);
  const audit = await asRole(admin, (tx) => tx.query(
    "SELECT previo_estado, estado, actor FROM public.gestion_locales_catalogo_events WHERE catalogo_id = $1 AND previo_estado <> 'nuevo' ORDER BY created_at", [id]));
  expect(audit.rows).toEqual([
    { previo_estado: 'aprobado', estado: 'inactivo', actor: 'admin-prueba' },
    { previo_estado: 'inactivo', estado: 'aprobado', actor: 'admin-prueba' },
  ]);
});

function eliminar(claims: Claims, id: string, revision: number) {
  return asRole(claims, (tx) => tx.query(
    'SELECT public.gestion_locales_catalogo_eliminar($1, $2)', [id, revision]));
}

test('elimina un producto y sus alias del catálogo, reutiliza el nombre y conserva la merma', async () => {
  const catalogo = 'producto_merma';
  const valor = 'Producto para eliminar';
  const nuevoNombre = 'Producto para retirar';
  const id = (await guardar(admin, { catalogo, valor, motivo: 'Alta' })).rows[0].id;
  await guardar(admin, { id, revision: 1, catalogo, valor: nuevoNombre, motivo: 'Edición' });
  const merma = await asRole(bilbao, (tx) => tx.query<{ id: string }>(
    "SELECT public.gestion_locales_merma_crear(gen_random_uuid(), 'bilbao', $1, 'Prueba', 1000, '2026-12-14') AS id", [valor]));

  await expect(eliminar(bilbao, id, 2)).rejects.toThrow(/forbidden/);
  await expect(eliminar(admin, id, 1)).rejects.toThrow(/stale/);
  await eliminar(admin, id, 2);
  await eliminar(admin, id, 2);
  await expect(resolver(admin, id, 'aprobado', null, 'Reabrir')).rejects.toThrow(/not_found/);
  const entradas = await asRole(bilbao, (tx) => tx.query(
    'SELECT id FROM public.gestion_locales_catalogos WHERE catalogo = $1 AND valor IN ($2, $3)', [catalogo, valor, nuevoNombre]));
  expect(entradas.rows).toEqual([]);
  for (const nombre of [valor, nuevoNombre]) {
    expect((await guardar(admin, { catalogo, valor: nombre, motivo: 'Alta' })).rows[0].id).not.toBe(id);
  }
  const historial = await asRole(bilbao, (tx) => tx.query(
    'SELECT producto FROM public.gestion_locales_mermas WHERE id = $1', [merma.rows[0].id]));
  expect(historial.rows).toEqual([{ producto: valor }]);
  const eventos = await asRole(admin, (tx) => tx.query(
    "SELECT actor, valor_anterior FROM public.gestion_locales_catalogo_events WHERE catalogo_id = $1 AND estado = 'eliminado'", [id]));
  expect(eventos.rows).toEqual([{ actor: 'admin-prueba', valor_anterior: nuevoNombre }]);
});

test('impide eliminar un tipo con productos asignados hasta que se retiren o cambien de tipo', async () => {
  const tipo = (await guardar(admin, { catalogo: 'tipo_merma', valor: 'Tipo para eliminar', motivo: 'Alta' })).rows[0].id;
  const producto = (await guardar(admin, { catalogo: 'producto_merma', valor: 'Producto dependiente', tipo, motivo: 'Alta' })).rows[0].id;
  await expect(eliminar(admin, tipo, 1)).rejects.toThrow(/invalid_state/);
  await eliminar(admin, producto, 1);
  await eliminar(admin, tipo, 1);
});
