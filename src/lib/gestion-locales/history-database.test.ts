// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { recordsClaims } from './authorization';

const admin = recordsClaims({ username: 'admin-prueba', role: 'admin' });
const bilbao = recordsClaims({ username: 'bilbao-prueba', role: 'local', branch: 'bilbao' });
const reina = recordsClaims({ username: 'reina-prueba', role: 'local', branch: 'la-reina' });
const outsider = recordsClaims({ username: 'pt-prueba', role: 'local', branch: 'pt' });
let db: PGlite;

function query<T>(claims: object | null, sql: string, inputs: unknown[] = [], role: 'authenticated' | 'anon' | 'service_role' = 'authenticated') {
  return db.transaction(async (tx) => {
    await tx.exec(`SET LOCAL ROLE ${role}`);
    if (claims) await tx.query("SELECT set_config('request.jwt.claims', $1, true)", [JSON.stringify(claims)]);
    return (await tx.query<T>(sql, inputs)).rows;
  });
}
const history = 'SELECT modulo, branch, destino, actor, event_type FROM public.gestion_locales_historial ORDER BY modulo, event_type';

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
  `);
  const migrations = new URL('../../../supabase/migrations/', import.meta.url);
  for (const migration of readdirSync(migrations).filter(name => /^\d+_gestion_locales_.+\.sql$/.test(name)).sort()) {
    await db.exec(readFileSync(new URL(migration, migrations), 'utf8'));
  }
  await db.exec('RESET ROLE');
  await query(bilbao, `
    INSERT INTO public.gestion_locales_facturas
      (request_id, branch, fecha, fecha_emision, tipo, subtipo, proveedor, total_factura, medio_pago, informacion_pago)
    VALUES ($1,'bilbao','2026-01-04','2026-01-04','GASTO','Factura','Panadería de prueba',20000,'Transferencia','Dato para excluir')
  `, [randomUUID()]);
  await query(bilbao, "SELECT public.gestion_locales_traspaso_crear($1,'interno','bilbao','la-reina',5000,'2026-01-04',NULL,'Reparto de prueba')", [randomUUID()]);
  await query(reina, "SELECT public.gestion_locales_cierre_caja_crear($1,'la-reina','2026-01-04','Responsable de prueba',15000,20000,0)", [randomUUID()]);
  const [entry] = await query<{ id: string }>(bilbao, "SELECT public.gestion_locales_merma_crear($1,'bilbao','Pan de prueba','Vencimiento',2400,'2026-01-04') AS id", [randomUUID()]);
  await query(admin, "SELECT public.gestion_locales_merma_accion($1,'bilbao',1,'corregir','Revisión de inventario',$2::jsonb)", [
    entry.id, JSON.stringify({ producto: 'Pan de prueba', tipo: 'Vencimiento', monto: 1800, fecha: '2026-01-04' }),
  ]);
  await query(admin, "SELECT public.gestion_locales_periodo_cambiar('2025-12-01',true,'Fin del período')");
}, 15000);

afterAll(async () => { await db?.close(); });

test('la vista hereda RLS para cada tipo de evento y ambos participantes de un traspaso', async () => {
  const all = await query<{ modulo: string; actor: string }>(admin, history);
  expect(all.map(row => row.modulo)).toEqual(['cierre-caja', 'facturas', 'merma', 'merma', 'periodos', 'traspasos']);
  expect((await query<{ modulo: string }>(bilbao, history)).map(row => row.modulo)).toEqual(['facturas', 'merma', 'merma', 'traspasos']);
  expect((await query<{ modulo: string }>(reina, history)).map(row => row.modulo)).toEqual(['cierre-caja', 'traspasos']);
  expect(await query(outsider, history)).toEqual([]);
  expect(await query(null, history)).toEqual([]);
  await expect(query(admin, history, [], 'anon')).rejects.toMatchObject({ code: '42501' });
  await expect(query(admin, history, [], 'service_role')).rejects.toMatchObject({ code: '42501' });
});

test('consulta el día local del cambio con su motivo y valores anterior y nuevo', async () => {
  const rows = await query(bilbao, `
    SELECT referencia, reason, fecha = (created_at AT TIME ZONE 'America/Santiago')::date AS fecha_chile,
      anterior ->> 'monto' AS previo, actual ->> 'monto' AS nuevo, actual ? 'request_id' AS expone_request
    FROM public.gestion_locales_historial
    WHERE modulo = 'merma' AND event_type = 'corregir' AND estado = 'registrada' AND actor = 'admin-prueba'
  `);
  expect(rows).toEqual([{
    referencia: 'Pan de prueba', reason: 'Revisión de inventario', fecha_chile: true, previo: '2400', nuevo: '1800', expone_request: false,
  }]);
  expect(await query(bilbao, "SELECT actual ? 'informacion_pago' AS expone_pago FROM public.gestion_locales_historial WHERE modulo = 'facturas'"))
    .toEqual([{ expone_pago: false }]);
  expect(await query(admin, "SELECT has_table_privilege(current_user, 'public.gestion_locales_historial', 'DELETE') AS puede_borrar"))
    .toEqual([{ puede_borrar: false }]);
  await expect(query(admin, "DELETE FROM public.gestion_locales_historial WHERE modulo = 'facturas'")).rejects.toMatchObject({ code: '55000' });
});

test('el rol existente de Producción lee sus costos y mermas sin acceso al Historial ni a escrituras', async () => {
  const production = {
    role: 'authenticated',
    finanza_oca: { purpose: 'gestion-locales-analisis-produccion', actor: 'produccion-prueba', scope: 'produccion' },
  };
  await query(admin, `
    INSERT INTO public.gestion_locales_facturas
      (request_id, branch, fecha, fecha_emision, tipo, subtipo, proveedor, total_factura, medio_pago)
    VALUES ($1,'produccion','2026-01-04','2026-01-04','GASTO','Factura','Proveedor de prueba',45000,'Transferencia')
  `, [randomUUID()]);
  await query(admin, "SELECT public.gestion_locales_merma_crear($1,'produccion','Masa de prueba','Rotura',2500,'2026-01-04')", [randomUUID()]);
  await query(admin, "SELECT public.gestion_locales_traspaso_crear($1,'interno','produccion','bilbao',1000,'2026-01-04',NULL,'Prueba')", [randomUUID()]);
  expect(await query(production, 'SELECT branch FROM public.gestion_locales_facturas')).toEqual([{ branch: 'produccion' }]);
  expect(await query(production, 'SELECT branch FROM public.gestion_locales_mermas')).toEqual([{ branch: 'produccion' }]);
  expect(await query(production, 'SELECT origen, destino FROM public.gestion_locales_traspasos'))
    .toEqual([{ origen: 'produccion', destino: 'bilbao' }]);
  expect(await query(production, history)).toEqual([]);
  await expect(query(production, "SELECT public.gestion_locales_merma_crear($1,'produccion','Masa de prueba','Rotura',2500,'2026-01-04')", [randomUUID()]))
    .rejects.toMatchObject({ code: '42501' });
  await expect(query(production, `
    INSERT INTO public.gestion_locales_facturas
      (request_id, branch, fecha, fecha_emision, tipo, subtipo, proveedor, total_factura, medio_pago)
    VALUES ($1,'produccion','2026-01-04','2026-01-04','GASTO','Factura','Proveedor de prueba',45000,'Transferencia')
  `, [randomUUID()])).rejects.toMatchObject({ code: '42501' });
});

test('una anulación de caja aparece con motivo, cambio de estado y alcance de sucursal', async () => {
  const [entry] = await query<{ id: string }>(bilbao, "SELECT public.gestion_locales_cierre_caja_crear($1,'bilbao','2026-01-05','Responsable',5000,0,0) AS id", [randomUUID()]);
  await query(admin, "SELECT public.gestion_locales_cierre_caja_accion($1,'bilbao',1,'anular','Registro de prueba',NULL)", [entry.id]);
  const sql = `SELECT estado, reason, anterior ->> 'estado' AS previo, actual ->> 'estado' AS actual
    FROM public.gestion_locales_historial WHERE registro_id = $1 AND modulo = 'cierre-caja' AND event_type = 'anular'`;
  expect(await query(bilbao, sql, [entry.id])).toEqual([{
    estado: 'anulada', reason: 'Registro de prueba', previo: 'registrada', actual: 'anulada',
  }]);
  expect(await query(reina, sql, [entry.id])).toEqual([]);
});
