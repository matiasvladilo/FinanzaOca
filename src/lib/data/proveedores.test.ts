import { describe, expect, test } from 'vitest';

import { claveProveedor, cruzarProveedores, parsearProveedoresSheet } from './proveedores';

const HEADER = ['Producto', 'Código', 'Proveedor', 'Precio'];

// Identificadores internos de ConectOca (products.id): UUID, no SKU. El cruce
// va por acá justamente porque los 379 productos elegibles lo tienen y 88 no
// tienen SKU.
const ID_A = '3f2a9c10-1111-4aaa-8bbb-000000000001';
const ID_B = '8b41d7e2-2222-4aaa-8bbb-000000000002';
const ID_C = 'c0ffee00-3333-4aaa-8bbb-000000000003';

describe('parsearProveedoresSheet', () => {
  test('lee una fila simple y la clavea por el identificador interno', () => {
    const { pares, filasSinCodigo, filasSinProveedor } = parsearProveedoresSheet([
      HEADER,
      ['Coca cola Zero 1.5lt', ID_A, 'Alvi', '9000'],
    ]);
    expect(pares).toEqual([{ productoId: ID_A, proveedor: 'Alvi', precio: 9000 }]);
    expect(filasSinCodigo).toBe(0);
    expect(filasSinProveedor).toBe(0);
  });

  test('un producto puede tener varios proveedores', () => {
    const { pares } = parsearProveedoresSheet([
      HEADER,
      ['Coca cola Zero', ID_A, 'Alvi', '9000'],
      ['Coca cola Zero', ID_A, 'Don Joaquín', '8700'],
    ]);
    expect(pares).toHaveLength(2);
    expect(pares.map(p => p.proveedor)).toEqual(['Alvi', 'Don Joaquín']);
  });

  test('encuentra el header aunque haya filas de título arriba', () => {
    const { pares } = parsearProveedoresSheet([
      ['PROVEEDORES POR PRODUCTO'],
      [],
      HEADER,
      ['Galleta', ID_B, 'Alvi', '650'],
    ]);
    expect(pares).toHaveLength(1);
  });

  test('no importa el orden de las columnas', () => {
    const { pares } = parsearProveedoresSheet([
      ['Precio', 'Proveedor', 'Código', 'Producto'],
      ['650', 'Alvi', ID_B, 'Galleta'],
    ]);
    expect(pares).toEqual([{ productoId: ID_B, proveedor: 'Alvi', precio: 650 }]);
  });

  test('el encabezado se reconoce en cualquier caja de mayúsculas', () => {
    // findHeader normaliza internamente; esto lo deja comprobado en vez de
    // pasarle variantes redundantes.
    const { pares } = parsearProveedoresSheet([
      ['PRODUCTO', 'CODIGO', 'PROVEEDOR', 'PRECIO'],
      ['Galleta', ID_B, 'Alvi', '650'],
    ]);
    expect(pares).toEqual([{ productoId: ID_B, proveedor: 'Alvi', precio: 650 }]);
  });

  test('el precio acepta separador de miles y signo peso', () => {
    const { pares } = parsearProveedoresSheet([
      HEADER,
      ['X', ID_A, 'Alvi', '$12.500'],
    ]);
    expect(pares[0].precio).toBe(12500);
  });

  test('un precio vacío deja el par con precio null, no con cero', () => {
    // Saber que Alvi lo tiene ya sirve para filtrar, aunque no se haya cargado
    // el precio. Un 0 mentiría: diría que sale gratis.
    const { pares, filasSinCodigo, filasSinProveedor } = parsearProveedoresSheet([
      HEADER,
      ['X', ID_A, 'Alvi', ''],
    ]);
    expect(pares).toEqual([{ productoId: ID_A, proveedor: 'Alvi', precio: null }]);
    expect(filasSinCodigo).toBe(0);
    expect(filasSinProveedor).toBe(0);
  });

  test('un precio escrito como 0 literal da null, no 0', () => {
    // parseMonto('0') devuelve 0 igual que para lo que no sabe parsear. Un 0
    // no es un precio: nadie compra gratis. Tiene que verse como desconocido.
    const { pares } = parsearProveedoresSheet([
      HEADER,
      ['X', ID_A, 'Alvi', '0'],
      ['Y', ID_B, 'Alvi', '$0'],
    ]);
    expect(pares.map(p => p.precio)).toEqual([null, null]);
  });

  test('una fila con proveedor y sin código es dato roto y se cuenta aparte', () => {
    const { pares, filasSinCodigo, filasSinProveedor } = parsearProveedoresSheet([
      HEADER,
      ['Sin código', '', 'Alvi', '100'],
      ['Buena', ID_A, 'Alvi', '100'],
    ]);
    expect(pares).toHaveLength(1);
    expect(pares[0].productoId).toBe(ID_A);
    expect(filasSinCodigo).toBe(1);
    expect(filasSinProveedor).toBe(0);
  });

  test('una fila con código y sin proveedor NO es un error: es carga pendiente', () => {
    // La planilla se entrega pre-cargada con los 379 productos. El día 1 estas
    // son las 379 filas y contarlas como inválidas mostraba un error que no
    // existe.
    const { pares, filasSinCodigo, filasSinProveedor } = parsearProveedoresSheet([
      HEADER,
      ['Pendiente 1', ID_A, '', ''],
      ['Pendiente 2', ID_B, '', ''],
      ['Cargada', ID_C, 'Alvi', '100'],
    ]);
    expect(pares).toHaveLength(1);
    expect(filasSinProveedor).toBe(2);
    expect(filasSinCodigo).toBe(0);
  });

  test('las filas totalmente vacías no cuentan en ninguno de los dos conteos', () => {
    // Una planilla real tiene filas en blanco al final; avisar de ellas sería
    // ruido, no información.
    const { pares, filasSinCodigo, filasSinProveedor } = parsearProveedoresSheet([
      HEADER,
      ['X', ID_A, 'Alvi', '100'],
      [],
      ['', '', '', ''],
    ]);
    expect(pares).toHaveLength(1);
    expect(filasSinCodigo).toBe(0);
    expect(filasSinProveedor).toBe(0);
  });

  test('recorta espacios del código y del proveedor', () => {
    const { pares } = parsearProveedoresSheet([
      HEADER,
      ['X', `  ${ID_A}  `, '  Alvi  ', '100'],
    ]);
    expect(pares[0]).toEqual({ productoId: ID_A, proveedor: 'Alvi', precio: 100 });
  });

  test('el código se normaliza a minúsculas: el UUID es indiferente a la caja', () => {
    const { pares } = parsearProveedoresSheet([
      HEADER,
      ['X', ID_A.toUpperCase(), 'Alvi', '100'],
    ]);
    expect(pares[0].productoId).toBe(ID_A);
  });

  test('el mismo código con el mismo proveedor dos veces deja la última', () => {
    // Pasa al corregir un precio sin borrar la fila vieja. Gana la de más
    // abajo, que es la que el usuario escribió después.
    const { pares } = parsearProveedoresSheet([
      HEADER,
      ['X', ID_A, 'Alvi', '100'],
      ['X', ID_A, 'Alvi', '120'],
    ]);
    expect(pares).toEqual([{ productoId: ID_A, proveedor: 'Alvi', precio: 120 }]);
  });

  test('"Alvi" y "ALVI" en productos distintos son el MISMO proveedor', () => {
    // Si no se unificaran, el combo mostraría dos opciones y elegir una dejaría
    // el otro producto afuera del pedido en silencio.
    const { pares } = parsearProveedoresSheet([
      HEADER,
      ['A', ID_A, 'Alvi', '100'],
      ['B', ID_B, 'ALVI', '200'],
      ['C', ID_C, 'alvi  ', '300'],
    ]);
    expect(pares.map(p => p.proveedor)).toEqual(['Alvi', 'Alvi', 'Alvi']);
    expect(new Set(pares.map(p => p.proveedor)).size).toBe(1);
  });

  test('el mismo proveedor escrito distinto en el mismo producto no se duplica', () => {
    const { pares } = parsearProveedoresSheet([
      HEADER,
      ['A', ID_A, 'Don Joaquín', '100'],
      ['A', ID_A, 'DON  JOAQUÍN', '120'],
    ]);
    expect(pares).toEqual([{ productoId: ID_A, proveedor: 'Don Joaquín', precio: 120 }]);
  });

  test('una pestaña vacía o sin header no rompe', () => {
    expect(parsearProveedoresSheet([]))
      .toEqual({ pares: [], filasSinCodigo: 0, filasSinProveedor: 0 });
    expect(parsearProveedoresSheet([['nada', 'que', 'ver']]))
      .toEqual({ pares: [], filasSinCodigo: 0, filasSinProveedor: 0 });
  });
});

describe('claveProveedor', () => {
  test('unifica caja y espacios, que es lo que tipea un humano', () => {
    expect(claveProveedor('  ALVI ')).toBe('alvi');
    expect(claveProveedor('Don  Joaquín')).toBe('don joaquín');
    expect(claveProveedor(null)).toBe('');
  });
});

describe('cruzarProveedores', () => {
  const catalogo = [
    { id: ID_A, sku: '111' },
    { id: ID_B, sku: null },
  ];

  test('cuelga los proveedores del producto que corresponde, por identificador', () => {
    const { catalogo: salida } = cruzarProveedores(catalogo, [
      { productoId: ID_A, proveedor: 'Alvi', precio: 100 },
    ]);
    expect(salida.find(p => p.id === ID_A)!.proveedores)
      .toEqual([{ proveedor: 'Alvi', precio: 100 }]);
    expect(salida.find(p => p.id === ID_B)!.proveedores).toEqual([]);
  });

  test('un producto sin SKU también cruza: el SKU ya no es la clave', () => {
    // Era el 23% del catálogo (88 de 379) que no podía tener proveedor.
    const { catalogo: salida, sinMatch } = cruzarProveedores(catalogo, [
      { productoId: ID_B, proveedor: 'Alvi', precio: 100 },
    ]);
    expect(salida.find(p => p.id === ID_B)!.proveedores)
      .toEqual([{ proveedor: 'Alvi', precio: 100 }]);
    expect(sinMatch).toBe(0);
  });

  test('un identificador sucio del lado de ConectOca igual cruza y no se cuenta sin match', () => {
    // Las dos puntas se normalizan con el mismo criterio. Si solo se
    // normalizara la planilla, esta fila se reportaría como "no coincide" y la
    // culpa caería sobre la planilla por un dato sucio del otro lado.
    const { catalogo: salida, sinMatch } = cruzarProveedores(
      [{ id: `  ${ID_A.toUpperCase()}  `, sku: '111' }],
      [{ productoId: ID_A, proveedor: 'Alvi', precio: 100 }],
    );
    expect(salida[0].proveedores).toEqual([{ proveedor: 'Alvi', precio: 100 }]);
    expect(sinMatch).toBe(0);
  });

  test('ordena los proveedores del más barato al más caro', () => {
    const { catalogo: salida } = cruzarProveedores(catalogo, [
      { productoId: ID_A, proveedor: 'Alvi', precio: 9000 },
      { productoId: ID_A, proveedor: 'Don Joaquín', precio: 8700 },
    ]);
    expect(salida.find(p => p.id === ID_A)!.proveedores.map(x => x.proveedor))
      .toEqual(['Don Joaquín', 'Alvi']);
  });

  test('los proveedores sin precio van al final, no primeros', () => {
    // Ordenar con null como 0 los pondría arriba y harían parecer que son la
    // opción más barata.
    const { catalogo: salida } = cruzarProveedores(catalogo, [
      { productoId: ID_A, proveedor: 'SinPrecio', precio: null },
      { productoId: ID_A, proveedor: 'Alvi', precio: 9000 },
    ]);
    expect(salida.find(p => p.id === ID_A)!.proveedores.map(x => x.proveedor))
      .toEqual(['Alvi', 'SinPrecio']);
  });

  test('cuenta los pares cuyo código no existe en el catálogo', () => {
    const { sinMatch } = cruzarProveedores(catalogo, [
      { productoId: ID_A, proveedor: 'Alvi', precio: 100 },
      { productoId: 'no-existe-1', proveedor: 'Alvi', precio: 100 },
      { productoId: 'no-existe-2', proveedor: 'Alvi', precio: 100 },
    ]);
    expect(sinMatch).toBe(2);
  });

  test('sin pares, todos los productos quedan con lista vacía y nada sin cruce', () => {
    const { catalogo: salida, sinMatch } = cruzarProveedores(catalogo, []);
    expect(salida.every(p => p.proveedores.length === 0)).toBe(true);
    expect(sinMatch).toBe(0);
  });

  test('conserva los campos originales del producto', () => {
    const { catalogo: salida } = cruzarProveedores([{ id: ID_A, sku: '111', nombre: 'X' }], []);
    expect(salida[0]).toMatchObject({ id: ID_A, sku: '111', nombre: 'X' });
  });
});
