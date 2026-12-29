import assert from 'node:assert/strict';
import test from 'node:test';
import { revisarProveedores } from './revisar-proveedores.mjs';

test('agrupa mayúsculas y espacios y concilia las filas sin proveedor', () => {
  const result = revisarProveedores([
    { proveedor: 'Molinos Sur', origen: 'PV', fila: 2, monto: 1000 },
    { proveedor: '  molinos   sur ', origen: 'PT', fila: 3, monto: 2000 },
    { proveedor: '', origen: 'PT', fila: 4, monto: 3000 },
  ]);
  assert.equal(result.proveedores.length, 1);
  assert.equal(result.sinProveedor.apariciones, 1);
  assert.equal(result.proveedores[0].monto, 3000);
  assert.deepEqual(result.proveedores[0].variantes.map(v => v.origenes), [['PV'], ['PT']]);
});

test('sugiere diferencias de razón social y digitación sin unir sus registros', () => {
  const result = revisarProveedores([
    { proveedor: 'Lácteos del Valle SpA', monto: 4000 },
    { proveedor: 'Lacteos del Valle', monto: 3000 },
    { proveedor: 'Lacteos del Vaye', monto: 1000 },
    { proveedor: 'Lacteos del Vale', monto: 2000 },
  ]);
  assert.equal(result.proveedores.length, 4);
  assert(result.candidatos.some(c => c.evidencia === 'nombre normalizado' && c.monto === 7000));
  assert(result.candidatos.some(c => c.evidencia === 'posible error de escritura'));
  assert(result.candidatos.every(c => c.decision === 'pendiente'));
  assert.deepEqual(result.candidatos.map(c => c.monto), result.candidatos.map(c => c.monto).sort((a,b) => b-a));
});

test('usa RUT válidos y marca como conflicto las identidades distintas', () => {
  const result = revisarProveedores([
    { proveedor: 'Comercial Ejemplo', rut: '12.345.678-5', monto: 500 },
    { proveedor: 'Otra razón social', rut: '123456785', monto: 100 },
    { proveedor: 'Comercial Ejemplo Ltda.', rut: '11.111.111-1', monto: 200 },
    { proveedor: 'Valor sin verificación', rut: '12.345.678-6' },
  ]);
  assert.equal(result.candidatos.filter(c => c.evidencia === 'mismo RUT válido').length, 1);
  assert.equal(result.candidatos.filter(c => c.conflicto).length, 1);
  assert.equal(result.proveedores.length, 4);
});

test('propone revisar referencias internas sin mezclar panaderías externas', () => {
  const result = revisarProveedores([
    { proveedor: 'Panaderia' }, { proveedor: 'Panadería y Pastelería' },
    { proveedor: 'Panadería Las Flores' }, { proveedor: 'Distribuidoca' },
    { proveedor: 'Distribuidora Oca' }, { proveedor: 'Distribuidora Virgo' },
  ]);
  assert.equal(result.candidatos.filter(c => c.evidencia === 'posible referencia interna').length, 2);
  assert(!result.candidatos.some(c => [c.origen, c.destino].includes('Panadería Las Flores')));
  assert(!result.candidatos.some(c => [c.origen, c.destino].includes('Distribuidora Virgo')));
});

test('reconoce abreviaturas de distribuidora y conserva los nombres originales', () => {
  const result = revisarProveedores([
    { proveedor: 'DIST. Franklin' }, { proveedor: 'Distribuidora Franklin' },
    { proveedor: 'Distribuidora Oca' },
  ]);
  assert.equal(result.candidatos.length, 1);
  assert.equal(result.candidatos[0].evidencia, 'nombre normalizado');
  assert.deepEqual(new Set([result.candidatos[0].origen, result.candidatos[0].destino]),
    new Set(['DIST. Franklin', 'Distribuidora Franklin']));
});
