import { describe, expect, test } from 'vitest';
import type { CatalogoEntrada } from './catalogo-contract';
import { productosDelTipo } from './catalogo-pertenencia';

const tipo = (id: string, valor: string, estado: CatalogoEntrada['estado'] = 'aprobado') =>
  ({ id, catalogo: 'tipo_merma', valor, estado, fusionadoEn: null, perteneceA: null, revision: 1, creadoPor: 'x' }) as CatalogoEntrada;
const producto = (id: string, valor: string, perteneceA: string | null) =>
  ({ id, catalogo: 'producto_merma', valor, estado: 'aprobado', fusionadoEn: null, perteneceA, revision: 1, creadoPor: 'x' }) as CatalogoEntrada;

const tipos = [tipo('v', 'Verdura'), tipo('p', 'Produccion'), tipo('f', 'Fruta')];
const productos = [
  producto('1', 'Tomate', 'v'),
  producto('2', 'QUEQUE', 'p'),
  producto('3', 'Naranja', 'f'),
  producto('4', 'Otros', null),
];

describe('productosDelTipo', () => {
  test('sin tipo elegido ofrece todos', () => {
    expect(productosDelTipo(productos, tipos, '').map((e) => e.valor))
      .toEqual(['Tomate', 'QUEQUE', 'Naranja', 'Otros']);
  });

  test('con un tipo ofrece los suyos y los que no tienen tipo asignado', () => {
    // Los sin asignar se siguen ofreciendo para que nada quede inalcanzable
    // mientras se completan las pertenencias.
    expect(productosDelTipo(productos, tipos, 'Verdura').map((e) => e.valor))
      .toEqual(['Tomate', 'Otros']);
  });

  test('empareja el tipo ignorando mayúsculas, espacios y tildes', () => {
    expect(productosDelTipo(productos, tipos, '  producción ').map((e) => e.valor))
      .toEqual(['QUEQUE', 'Otros']);
  });

  test('un tipo que no está en el catálogo no esconde nada', () => {
    // Si alguien escribe un tipo nuevo, el campo no puede quedarse sin
    // productos que ofrecer.
    expect(productosDelTipo(productos, tipos, 'Inventado').map((e) => e.valor))
      .toEqual(['Tomate', 'QUEQUE', 'Naranja', 'Otros']);
  });

  test('no mezcla productos de otro tipo', () => {
    expect(productosDelTipo(productos, tipos, 'Fruta').map((e) => e.valor))
      .toEqual(['Naranja', 'Otros']);
  });
});

describe('productosDelTipo con tipos ya fusionados', () => {
  const conFusion = [
    tipo('vf', 'Verdura/Fruta'),
    { ...tipo('v', 'Verdura', 'descartado'), fusionadoEn: 'vf' } as CatalogoEntrada,
    { ...tipo('x', 'Obsoleto', 'descartado'), fusionadoEn: null } as CatalogoEntrada,
  ];
  const conFusionProductos = [producto('1', 'Tomate', 'vf'), producto('2', 'Otros', null)];

  test('un tipo fusionado ofrece los productos de su destino', () => {
    // Si alguien escribe el nombre viejo a mano, tiene que ver lo mismo que
    // con el nombre nuevo, no una lista casi vacía.
    expect(productosDelTipo(conFusionProductos, conFusion, 'Verdura').map((e) => e.valor))
      .toEqual(['Tomate', 'Otros']);
  });

  test('un tipo descartado sin destino no esconde nada', () => {
    expect(productosDelTipo(conFusionProductos, conFusion, 'Obsoleto').map((e) => e.valor))
      .toEqual(['Tomate', 'Otros']);
  });
});
