import test from 'node:test';
import assert from 'node:assert/strict';
import { agruparValores, extraerCatalogos } from './extraer-catalogos.mjs';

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

test('una fila corporativa anota a la persona que retiró, no un producto', () => {
  const filas = [
    { tipo: 'Verdura', producto: 'Limon' },
    { tipo: 'Corporativo', producto: 'marce' },
    { tipo: 'corporativo', producto: 'niko' },
    { tipo: 'Produccion', producto: 'Pan' },
  ];
  const { producto_merma: productos, persona_retiro: personas } = extraerCatalogos(filas);
  assert.deepEqual(productos.map((g) => g.valor).sort(), ['Limon', 'Pan']);
  assert.deepEqual(personas.map((g) => g.valor).sort(), ['marce', 'niko']);
});

test('reconoce el tipo corporativo con tilde y en cualquier caja', () => {
  const filas = [
    { tipo: 'CORPORATIVO', producto: 'a' },
    { tipo: ' Corporativó ', producto: 'b' },
    { tipo: 'corporativos', producto: 'c' },
  ];
  const { persona_retiro: personas } = extraerCatalogos(filas);
  assert.deepEqual(personas.map((g) => g.valor).sort(), ['a', 'b', 'c']);
});

test('el tipo de merma sale de todas las filas, corporativas incluidas', () => {
  const { tipo_merma: tipos } = extraerCatalogos([
    { tipo: 'Corporativo', producto: 'marce' },
    { tipo: 'Verdura', producto: 'Limon' },
  ]);
  assert.deepEqual(tipos.map((g) => g.valor).sort(), ['Corporativo', 'Verdura']);
});

test('los cuatro catálogos salen en la misma pasada', () => {
  const r = extraerCatalogos([{ proveedor: 'Chiper', tipo: 'Verdura', producto: 'Limon' }]);
  assert.deepEqual(Object.keys(r).sort(),
    ['persona_retiro', 'producto_merma', 'proveedor', 'tipo_merma']);
});
