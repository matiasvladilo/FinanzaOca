import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cuadre, filasDesdePestanas, parseMontoPlanilla, procesar, revisarPestanas, rutaPermitida, sqlImportacion } from './importar-gastos-fijos.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const enc = ['LOCAL', 'CATEGORIA', 'MONTO', 'MES', 'AÑO'];
const pestanas = {
  LAREINA: [enc, ['LAREINA', ' ARRIENDO ', '$1.208.100', '3', '2026'], ['LAREINA', 'SUELDOS', '$3.282.000', '3', '2026']],
  GASTOINDIRECTO: [enc, ['GASTO INDIRECTO', 'ELECTRICO', '$129.290', '4', '2026'], ['GASTO INDIRECTO', 'ELECTRICO', '', '4', '2026']],
  PV: [enc], PT: [enc], BILBAO: [enc], PRODUCCION: [enc],
};

test('parsea montos con formato de la planilla', () => {
  assert.equal(parseMontoPlanilla('$1.208.100'), 1208100);
  assert.equal(parseMontoPlanilla('8937'), 8937);
  assert.equal(parseMontoPlanilla(''), null);
  assert.equal(parseMontoPlanilla('$0'), null);
  assert.equal(parseMontoPlanilla('12,5'), null);
});

test('el destino sale de la pestaña y cada fila tiene una clave basada en su contenido', () => {
  const { filas, excluidas } = filasDesdePestanas(pestanas);
  assert.deepEqual(filas.map(({ destino, categoria, monto, anio, mes, clave }) => ({ destino, categoria, monto, anio, mes, clave })), [
    { destino: 'la-reina', categoria: 'ARRIENDO', monto: 1208100, anio: 2026, mes: 3, clave: 'LAREINA|2026-3|arriendo|1208100|1' },
    { destino: 'la-reina', categoria: 'SUELDOS', monto: 3282000, anio: 2026, mes: 3, clave: 'LAREINA|2026-3|sueldos|3282000|1' },
    { destino: 'indirecto', categoria: 'ELECTRICO', monto: 129290, anio: 2026, mes: 4, clave: 'GASTOINDIRECTO|2026-4|electrico|129290|1' },
  ]);
  assert.deepEqual(excluidas, [{
    pestana: 'GASTOINDIRECTO', fila: 3, motivo: 'monto inválido',
    crudo: { categoria: 'ELECTRICO', monto: '', mes: '4', anio: '2026' }, peligrosa: false,
  }]);
});

test('la clave no cambia si la planilla se reordena, y filas idénticas reciben números distintos', () => {
  const dup = [enc, ['X', 'LUZ', '1000', '5', '2026'], ['X', 'LUZ', '1000', '5', '2026'], ['X', 'AGUA', '500', '5', '2026']];
  const original = filasDesdePestanas({ ...pestanas, PV: dup }).filas.filter((f) => f.destino === 'pv').map((f) => f.clave);
  assert.deepEqual(original, ['PV|2026-5|luz|1000|1', 'PV|2026-5|luz|1000|2', 'PV|2026-5|agua|500|1']);
  const reordenado = [enc, ['X', 'AGUA', '500', '5', '2026'], ['X', 'LUZ', '1000', '5', '2026'], ['X', 'LUZ', '1000', '5', '2026']];
  const claves = filasDesdePestanas({ ...pestanas, PV: reordenado }).filas.filter((f) => f.destino === 'pv').map((f) => f.clave);
  assert.deepEqual(claves.sort(), original.sort());
});

test('una fila excluida lleva sus valores crudos y marca si perdió monto', () => {
  const malas = [enc,
    ['X', 'A', '-500000', '3', '2026'],
    ['X', 'B', '1,208,100', '3', '2026'],
    ['X', 'C', '999999', 'marzo', '2026'],
    ['X', 'D', '$0', '3', '2026'],
    ['X', 'E', '', '3', '2026'],
    ['X', 'F'.repeat(121), '100', '3', '2026'],
  ];
  const { filas, excluidas: todas } = filasDesdePestanas({ ...pestanas, PV: malas });
  assert.equal(filas.filter((f) => f.destino === 'pv').length, 0);
  const excluidas = todas.filter((e) => e.pestana === 'PV');
  assert.deepEqual(excluidas.map((e) => [e.fila, e.motivo, e.crudo.monto, e.peligrosa]), [
    [2, 'monto inválido', '-500000', true],
    [3, 'monto inválido', '1,208,100', true],
    [4, 'mes o año inválido', '999999', true],
    [5, 'monto inválido', '$0', false],
    [6, 'monto inválido', '', false],
    [7, 'categoría mayor a 120 caracteres', '100', true],
  ]);
});

test('el cuadre compara total por destino y mes contra la planilla cruda', () => {
  const { filas } = filasDesdePestanas(pestanas);
  assert.ok(cuadre(pestanas, filas).every((c) => c.ok));
  const conFaltante = cuadre(pestanas, filas.slice(1));
  assert.deepEqual(conFaltante.find((c) => !c.ok), { destino: 'la-reina', periodo: '2026-03', planilla: 4490100, importar: 3282000, ok: false });
});

test('genera un SQL de una transacción: importa y luego verifica el total dentro de la misma', () => {
  const sql = sqlImportacion([{ destino: 'pv', categoria: "D'ANDREA", monto: 5, anio: 2026, mes: 1, clave: 'PV|2026-1|d\'andrea|5|1' }]);
  assert.match(sql, /^BEGIN;/);
  assert.match(sql, /gestion_locales_private\.gastos_fijos_importar\('\[.*D''ANDREA.*\]'::jsonb, 'importacion-planilla'\)/s);
  const importa = sql.indexOf('gastos_fijos_importar');
  const verifica = sql.indexOf('DO $cuadre$');
  assert.ok(importa > 0 && verifica > importa);
  assert.match(sql, /totales_esperados jsonb := '\[\{"destino":"pv","anio":2026,"mes":1,"monto":5\}\]'::jsonb/);
  assert.match(sql, /origen = 'importacion'/);
  assert.match(sql, /RAISE EXCEPTION 'cuadre de gastos fijos fallido/);
  assert.match(sql, /END\n\$cuadre\$;\nCOMMIT;\n$/);
});

test('el SQL aborta antes del cuadre si un destino y mes ya tiene gastos del módulo', () => {
  const sql = sqlImportacion([{ destino: 'pv', categoria: 'LUZ', monto: 5, anio: 2026, mes: 1, clave: 'PV|2026-1|luz|5|1' }]);
  const conflicto = sql.indexOf("g.origen = 'modulo'");
  assert.ok(conflicto > sql.indexOf('DO $cuadre$'));
  assert.ok(conflicto < sql.indexOf('SELECT count(*) INTO diferencias'));
  assert.match(sql, /g\.destino = x ->> 'destino' AND g\.anio = \(x ->> 'anio'\)::integer AND g\.mes = \(x ->> 'mes'\)::integer/);
  assert.match(sql, /g\.destino \|\| ' ' \|\| g\.anio \|\| '-' \|\| lpad\(g\.mes::text, 2, '0'\) INTO conflicto/);
  assert.match(sql, /RAISE EXCEPTION 'importación de gastos fijos rechazada: % ya tiene gastos cargados en el módulo/);
});

function correr(t, hojas, aceptarExcluidas = false) {
  const log = t.mock.method(console, 'log', () => {});
  const error = t.mock.method(console, 'error', () => {});
  t.mock.method(console, 'table', () => {});
  const salida = join(mkdtempSync(join(tmpdir(), 'gf-procesar-')), 'gastos.sql');
  const codigo = procesar(hojas, salida, aceptarExcluidas);
  const texto = (m) => m.mock.calls.map((c) => c.arguments.join(' ')).join('\n');
  return { codigo, escrito: existsSync(salida), log: texto(log), error: texto(error) };
}

for (const [i, encabezado] of ['CATEGORIA', 'MONTO', 'MES', 'AÑO'].entries()) {
  test(`una pestaña con datos sin el encabezado ${encabezado} hace fallar la corrida, aun aceptando excluidas`, (t) => {
    const renombrado = enc.map((h) => (h === encabezado ? 'OTRO' : h));
    const hojas = { ...pestanas, PT: [renombrado, ['X', 'LUZ', '1000', '5', '2026']] };
    const r = correr(t, hojas, true);
    assert.equal(r.codigo, 1, String(i));
    assert.equal(r.escrito, false);
    assert.match(r.error, new RegExp(`PT tiene datos pero le falta el encabezado "${encabezado}"`));
  });
}

test('una pestaña sin ninguna fila se informa como vacía y no es un fallo', (t) => {
  const hojas = { ...pestanas, BILBAO: [], PT: [['SIN ENCABEZADOS'], ['', ' ']] };
  assert.deepEqual(revisarPestanas(hojas), { vacias: ['BILBAO'], faltantes: [] });
  const r = correr(t, hojas, true);
  assert.equal(r.codigo, 0);
  assert.equal(r.escrito, true);
  assert.match(r.log, /BILBAO: pestaña vacía/);
});

test('rechaza escribir la salida dentro del repositorio, de un worktree, o por enlace simbólico', () => {
  assert.equal(rutaPermitida('/Users/x/proyecto/datos.sql', '/Users/x/proyecto'), false);
  assert.equal(rutaPermitida('/Users/x/.supabase/gastos.sql', '/Users/x/proyecto'), true);
  assert.equal(rutaPermitida(join(REPO, 'datos.sql'), REPO), false);
  assert.equal(rutaPermitida(join(REPO, '..g.sql'), REPO), false);

  const otroCheckout = mkdtempSync(join(tmpdir(), 'gf-checkout-'));
  writeFileSync(join(otroCheckout, '.git'), 'gitdir: /elsewhere\n');
  mkdirSync(join(otroCheckout, 'sub'));
  assert.equal(rutaPermitida(join(otroCheckout, 'sub', 'gastos.sql'), REPO), false);

  const afuera = mkdtempSync(join(tmpdir(), 'gf-afuera-'));
  assert.equal(rutaPermitida(join(afuera, 'gastos.sql'), REPO), true);
  assert.equal(rutaPermitida(join(afuera, '..g.sql'), REPO), true);

  const enlace = join(afuera, 'enlace');
  symlinkSync(REPO, enlace);
  assert.equal(rutaPermitida(join(enlace, 'gastos.sql'), REPO), false);
});
