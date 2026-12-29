// src/app/registros/gastos-fijos/gasto-fijo-ui.test.ts
import { expect, test } from 'vitest';
import { borradorDesdeMes, categoriasRepetidas, lineaVacia, montoDesdeTexto, totalBorrador } from './gasto-fijo-ui';

test('trae el mes anterior como borrador, sin notas', () => {
  const borrador = borradorDesdeMes([
    { categoria: 'ARRIENDO', monto: 1209000, nota: 'abril' },
    { categoria: 'ENEL', monto: 1051818, nota: null },
  ]);
  expect(borrador.map(({ categoria, monto, nota }) => ({ categoria, monto, nota }))).toEqual([
    { categoria: 'ARRIENDO', monto: '1209000', nota: '' },
    { categoria: 'ENEL', monto: '1051818', nota: '' },
  ]);
  expect(new Set(borrador.map((l) => l.clave)).size).toBe(2);
});

test('suma el borrador ignorando montos vacíos o inválidos', () => {
  expect(totalBorrador([{ ...lineaVacia(), monto: '1.000' }, { ...lineaVacia(), monto: '250' }, lineaVacia()])).toBe(1250);
});

test('marca las categorías que ya existen en el mes, sin importar mayúsculas ni espacios', () => {
  expect(categoriasRepetidas([{ ...lineaVacia(), categoria: ' enel ' }, { ...lineaVacia(), categoria: 'AGUA' }], [{ categoria: 'ENEL' }]))
    .toEqual(new Set(['enel']));
});

test.each([
  ['1209000', 1209000], ['1.209.000', 1209000], ['$ 1.209.000', 1209000], [' $1209000 ', 1209000],
  ['1209000.00', null], ['12.5', null], ['1.2090.00', null], ['1 209 000', null], ['1209,5', null], ['0', null], ['', null],
])('monto escrito %j → %s', (texto, esperado) => {
  expect(montoDesdeTexto(texto)).toBe(esperado);
});
