import assert from 'node:assert/strict';
import test from 'node:test';
import { simularLoteProveedores } from './simular-lote-proveedores.mjs';

const grupos = [{ canonico: 'Comercial Sur', variantes: [' COMERCIAL  SUR ', 'Com. Sur'] }];

test('aprueba el canónico antes de fusionar y simula una segunda corrida sin operaciones', () => {
  const primero = simularLoteProveedores(grupos, []);
  assert.deepEqual(primero.conflictos, []);
  assert.deepEqual(primero.operaciones.map(({ accion, valor }) => [accion, valor]), [
    ['crear', 'Comercial Sur'], ['aprobar', 'Comercial Sur'], ['crear', 'Com. Sur'], ['fusionar', 'Com. Sur'],
  ]);
  const despues = primero.catalogoSimulado;
  assert.equal(despues[1].fusionadoEn, despues[0].id);
  assert.deepEqual(simularLoteProveedores(grupos, despues).operaciones, []);
});

test('rechaza que una variante pertenezca a dos grupos confirmados', () => {
  const resultado = simularLoteProveedores([...grupos, { canonico: 'Proveedor Norte', variantes: ['com. sur'] }], []);
  assert.equal(resultado.conflictos.length, 1);
  assert.deepEqual(resultado.operaciones, []);
});

test('bloquea variantes descartadas con otro destino y conserva el catálogo', () => {
  const catalogo = [
    { id: 'norte', valor: 'Norte', estado: 'aprobado', fusionadoEn: null },
    { id: 'alias', valor: 'Com. Sur', estado: 'descartado', fusionadoEn: 'norte' },
  ];
  const resultado = simularLoteProveedores(grupos, catalogo);
  assert.equal(resultado.conflictos.length, 1);
  assert.deepEqual(resultado.operaciones, []);
  assert.deepEqual(resultado.catalogoSimulado, catalogo);
});

test('reutiliza el canónico aprobado y fusiona una variante pendiente', () => {
  const catalogo = [
    { id: 'principal', valor: 'COMERCIAL SUR', estado: 'aprobado', fusionadoEn: null },
    { id: 'variante', valor: 'Com. Sur', estado: 'pendiente', fusionadoEn: null },
  ];
  const resultado = simularLoteProveedores(grupos, catalogo);
  assert.deepEqual(resultado.conflictos, []);
  assert.deepEqual(resultado.operaciones, [{ accion: 'fusionar', valor: 'Com. Sur', destino: 'COMERCIAL SUR' }]);
  assert.equal(resultado.catalogoSimulado[1].fusionadoEn, 'principal');
  assert.equal(catalogo[1].estado, 'pendiente');
});
