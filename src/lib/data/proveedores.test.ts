import { describe, expect, test } from 'vitest';

import { cruzarProveedores, parsearProveedoresSheet } from './proveedores';

const HEADER = ['Producto', 'Código', 'Proveedor', 'Precio'];

describe('parsearProveedoresSheet', () => {
  test('lee una fila simple', () => {
    const { pares, filasInvalidas } = parsearProveedoresSheet([
      HEADER,
      ['Coca cola Zero 1.5lt', '7801610305560', 'Alvi', '9000'],
    ]);
    expect(pares).toEqual([{ sku: '7801610305560', proveedor: 'Alvi', precio: 9000 }]);
    expect(filasInvalidas).toBe(0);
  });

  test('un producto puede tener varios proveedores', () => {
    const { pares } = parsearProveedoresSheet([
      HEADER,
      ['Coca cola Zero', '7801610305560', 'Alvi', '9000'],
      ['Coca cola Zero', '7801610305560', 'Don Joaquín', '8700'],
    ]);
    expect(pares).toHaveLength(2);
    expect(pares.map(p => p.proveedor)).toEqual(['Alvi', 'Don Joaquín']);
  });

  test('encuentra el header aunque haya filas de título arriba', () => {
    const { pares } = parsearProveedoresSheet([
      ['PROVEEDORES POR PRODUCTO'],
      [],
      HEADER,
      ['Galleta', '7613032443191', 'Alvi', '650'],
    ]);
    expect(pares).toHaveLength(1);
  });

  test('no importa el orden de las columnas', () => {
    const { pares } = parsearProveedoresSheet([
      ['Precio', 'Proveedor', 'Código', 'Producto'],
      ['650', 'Alvi', '7613032443191', 'Galleta'],
    ]);
    expect(pares).toEqual([{ sku: '7613032443191', proveedor: 'Alvi', precio: 650 }]);
  });

  test('el precio acepta separador de miles y signo peso', () => {
    const { pares } = parsearProveedoresSheet([
      HEADER,
      ['X', '111', 'Alvi', '$12.500'],
    ]);
    expect(pares[0].precio).toBe(12500);
  });

  test('un precio vacío deja el par con precio null, no con cero', () => {
    // Saber que Alvi lo tiene ya sirve para filtrar, aunque no se haya cargado
    // el precio. Un 0 mentiría: diría que sale gratis.
    const { pares, filasInvalidas } = parsearProveedoresSheet([
      HEADER,
      ['X', '111', 'Alvi', ''],
    ]);
    expect(pares).toEqual([{ sku: '111', proveedor: 'Alvi', precio: null }]);
    expect(filasInvalidas).toBe(0);
  });

  test('una fila sin código o sin proveedor se descarta y se cuenta', () => {
    const { pares, filasInvalidas } = parsearProveedoresSheet([
      HEADER,
      ['Sin código', '', 'Alvi', '100'],
      ['Sin proveedor', '222', '', '100'],
      ['Buena', '333', 'Alvi', '100'],
    ]);
    expect(pares).toHaveLength(1);
    expect(pares[0].sku).toBe('333');
    expect(filasInvalidas).toBe(2);
  });

  test('las filas totalmente vacías no cuentan como inválidas', () => {
    // Una planilla real tiene filas en blanco al final; avisar de ellas sería
    // ruido, no información.
    const { pares, filasInvalidas } = parsearProveedoresSheet([
      HEADER,
      ['X', '111', 'Alvi', '100'],
      [],
      ['', '', '', ''],
    ]);
    expect(pares).toHaveLength(1);
    expect(filasInvalidas).toBe(0);
  });

  test('recorta espacios del código y del proveedor', () => {
    const { pares } = parsearProveedoresSheet([
      HEADER,
      ['X', '  111  ', '  Alvi  ', '100'],
    ]);
    expect(pares[0]).toEqual({ sku: '111', proveedor: 'Alvi', precio: 100 });
  });

  test('el mismo código con el mismo proveedor dos veces deja la última', () => {
    // Pasa al corregir un precio sin borrar la fila vieja. Gana la de más
    // abajo, que es la que el usuario escribió después.
    const { pares } = parsearProveedoresSheet([
      HEADER,
      ['X', '111', 'Alvi', '100'],
      ['X', '111', 'Alvi', '120'],
    ]);
    expect(pares).toEqual([{ sku: '111', proveedor: 'Alvi', precio: 120 }]);
  });

  test('una pestaña vacía o sin header no rompe', () => {
    expect(parsearProveedoresSheet([])).toEqual({ pares: [], filasInvalidas: 0 });
    expect(parsearProveedoresSheet([['nada', 'que', 'ver']])).toEqual({ pares: [], filasInvalidas: 0 });
  });
});

describe('cruzarProveedores', () => {
  const catalogo = [
    { id: 'a', sku: '111' },
    { id: 'b', sku: '222' },
    { id: 'c', sku: null },
  ];

  test('cuelga los proveedores del producto que corresponde', () => {
    const { catalogo: salida } = cruzarProveedores(catalogo, [
      { sku: '111', proveedor: 'Alvi', precio: 100 },
    ]);
    expect(salida.find(p => p.id === 'a')!.proveedores).toEqual([{ proveedor: 'Alvi', precio: 100 }]);
    expect(salida.find(p => p.id === 'b')!.proveedores).toEqual([]);
  });

  test('ordena los proveedores del más barato al más caro', () => {
    const { catalogo: salida } = cruzarProveedores(catalogo, [
      { sku: '111', proveedor: 'Alvi', precio: 9000 },
      { sku: '111', proveedor: 'Don Joaquín', precio: 8700 },
    ]);
    expect(salida.find(p => p.id === 'a')!.proveedores.map(x => x.proveedor))
      .toEqual(['Don Joaquín', 'Alvi']);
  });

  test('los proveedores sin precio van al final, no primeros', () => {
    // Ordenar con null como 0 los pondría arriba y harían parecer que son la
    // opción más barata.
    const { catalogo: salida } = cruzarProveedores(catalogo, [
      { sku: '111', proveedor: 'SinPrecio', precio: null },
      { sku: '111', proveedor: 'Alvi', precio: 9000 },
    ]);
    expect(salida.find(p => p.id === 'a')!.proveedores.map(x => x.proveedor))
      .toEqual(['Alvi', 'SinPrecio']);
  });

  test('cuenta los pares cuyo código no existe en el catálogo', () => {
    const { sinMatch } = cruzarProveedores(catalogo, [
      { sku: '111', proveedor: 'Alvi', precio: 100 },
      { sku: '999', proveedor: 'Alvi', precio: 100 },
      { sku: '888', proveedor: 'Alvi', precio: 100 },
    ]);
    expect(sinMatch).toBe(2);
  });

  test('un producto sin sku nunca cruza y queda sin proveedores', () => {
    const { catalogo: salida } = cruzarProveedores(catalogo, [
      { sku: '', proveedor: 'Alvi', precio: 100 },
    ]);
    expect(salida.find(p => p.id === 'c')!.proveedores).toEqual([]);
  });

  test('sin pares, todos los productos quedan con lista vacía y nada sin cruce', () => {
    const { catalogo: salida, sinMatch } = cruzarProveedores(catalogo, []);
    expect(salida.every(p => p.proveedores.length === 0)).toBe(true);
    expect(sinMatch).toBe(0);
  });

  test('conserva los campos originales del producto', () => {
    const { catalogo: salida } = cruzarProveedores([{ id: 'a', sku: '111', nombre: 'X' }], []);
    expect(salida[0]).toMatchObject({ id: 'a', sku: '111', nombre: 'X' });
  });
});
