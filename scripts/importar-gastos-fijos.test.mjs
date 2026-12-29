import test from 'node:test';
import assert from 'node:assert/strict';
import { cuadre, filasDesdePestanas, parseMontoPlanilla, rutaPermitida, sqlImportacion } from './importar-gastos-fijos.mjs';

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

test('el destino sale de la pestaña y cada fila tiene una clave estable', () => {
  const { filas, excluidas } = filasDesdePestanas(pestanas);
  assert.deepEqual(filas.map(({ destino, categoria, monto, anio, mes, clave }) => ({ destino, categoria, monto, anio, mes, clave })), [
    { destino: 'la-reina', categoria: 'ARRIENDO', monto: 1208100, anio: 2026, mes: 3, clave: 'LAREINA:2' },
    { destino: 'la-reina', categoria: 'SUELDOS', monto: 3282000, anio: 2026, mes: 3, clave: 'LAREINA:3' },
    { destino: 'indirecto', categoria: 'ELECTRICO', monto: 129290, anio: 2026, mes: 4, clave: 'GASTOINDIRECTO:2' },
  ]);
  assert.deepEqual(excluidas, [{ pestana: 'GASTOINDIRECTO', fila: 3, motivo: 'monto inválido' }]);
});

test('el cuadre compara total por destino y mes contra la planilla cruda', () => {
  const { filas } = filasDesdePestanas(pestanas);
  assert.ok(cuadre(pestanas, filas).every((c) => c.ok));
  const conFaltante = cuadre(pestanas, filas.slice(1));
  assert.deepEqual(conFaltante.find((c) => !c.ok), { destino: 'la-reina', periodo: '2026-03', planilla: 4490100, importar: 3282000, ok: false });
});

test('genera un SQL que llama a la función privada en una transacción, con comillas escapadas', () => {
  const sql = sqlImportacion([{ destino: 'pv', categoria: "D'ANDREA", monto: 5, anio: 2026, mes: 1, clave: 'PV:2' }]);
  assert.match(sql, /^BEGIN;/);
  assert.match(sql, /gestion_locales_private\.gastos_fijos_importar\('\[.*D''ANDREA.*\]'::jsonb, 'importacion-planilla'\)/s);
  assert.match(sql, /COMMIT;\s*$/);
});

test('rechaza escribir el SQL dentro del repositorio', () => {
  assert.equal(rutaPermitida('/Users/x/proyecto/datos.sql', '/Users/x/proyecto'), false);
  assert.equal(rutaPermitida('/Users/x/.supabase/gastos.sql', '/Users/x/proyecto'), true);
});
