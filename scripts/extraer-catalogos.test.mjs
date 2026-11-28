import test from 'node:test';
import assert from 'node:assert/strict';
import { agruparValores } from './extraer-catalogos.mjs';

test('agrupa variantes que solo difieren en mayúsculas o espacios', () => {
  const filas = [
    { proveedor: 'Molinos del Sur' },
    { proveedor: '  molinos   del sur ' },
    { proveedor: 'MOLINOS DEL SUR' },
    { proveedor: 'Lácteos del Valle' },
  ];
  const grupos = agruparValores(filas, 'proveedor');
  assert.equal(grupos.length, 2);
  assert.equal(grupos[0].apariciones, 3);
  assert.deepEqual(grupos[0].variantes.slice().sort(),
    ['  molinos   del sur ', 'MOLINOS DEL SUR', 'Molinos del Sur']);
});

test('elige como valor la variante más frecuente', () => {
  const filas = [
    { proveedor: 'coca cola' }, { proveedor: 'coca cola' }, { proveedor: 'Coca Cola' },
  ];
  assert.equal(agruparValores(filas, 'proveedor')[0].valor, 'coca cola');
});

test('descarta filas sin valor', () => {
  assert.deepEqual(agruparValores([{ proveedor: '' }, { proveedor: '   ' }, {}], 'proveedor'), []);
});

test('ordena por apariciones descendente', () => {
  const filas = [{ t: 'A' }, { t: 'B' }, { t: 'B' }];
  assert.deepEqual(agruparValores(filas, 't').map((grupo) => grupo.valor), ['B', 'A']);
});

test('no se cuelga con acentos ni mayúsculas distintas del mismo nombre', () => {
  const grupos = agruparValores([{ p: 'Panadería' }, { p: 'panadería' }], 'p');
  assert.equal(grupos.length, 1);
  assert.equal(grupos[0].apariciones, 2);
});
