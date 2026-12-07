import { describe, expect, test } from 'vitest';

import {
  DIAS_COBERTURA_DEFAULT,
  VENTANA_VELOCIDAD_DIAS,
  calcularReposicion,
  calcularVelocidadDiaria,
} from './reposicion';

describe('calcularVelocidadDiaria', () => {
  test('reparte las unidades vendidas sobre los días de la ventana', () => {
    expect(calcularVelocidadDiaria(300, 30)).toBe(10);
  });

  test('un producto sin ventas tiene velocidad cero', () => {
    expect(calcularVelocidadDiaria(0, 30)).toBe(0);
  });

  test('una ventana de cero días da cero en vez de Infinity', () => {
    expect(calcularVelocidadDiaria(300, 0)).toBe(0);
  });

  test('unidades negativas por dato corrupto dan cero, no una velocidad negativa', () => {
    expect(calcularVelocidadDiaria(-50, 30)).toBe(0);
  });
});

describe('calcularReposicion', () => {
  test('dice cuántos días de stock quedan al ritmo actual', () => {
    // 100 de stock, se venden 10 por día → 10 días
    const { diasRestantes } = calcularReposicion(100, 10, DIAS_COBERTURA_DEFAULT);
    expect(diasRestantes).toBe(10);
  });

  test('sugiere lo que falta para llegar a la cobertura buscada', () => {
    // Quiere 10 días cubiertos a 10 por día = 100; tiene 30 → pedir 70
    const { sugerido } = calcularReposicion(30, 10, 10);
    expect(sugerido).toBe(70);
  });

  test('no sugiere nada si el stock ya cubre el objetivo', () => {
    const { sugerido } = calcularReposicion(500, 10, 10);
    expect(sugerido).toBe(0);
  });

  test('redondea hacia arriba: no se piden fracciones de unidad', () => {
    // 10 días × 3,5 por día = 35; tiene 2,2 → faltan 32,8 → pedir 33
    const { sugerido } = calcularReposicion(2.2, 3.5, 10);
    expect(sugerido).toBe(33);
  });

  test('un producto sin ventas no tiene días restantes ni sugerido', () => {
    // Sin velocidad no hay forma de proyectar: se informa null en vez de
    // Infinity, para que la solapa lo mande a "sin movimiento" en lugar de
    // ensuciar el orden por urgencia.
    expect(calcularReposicion(50, 0, 10)).toEqual({ diasRestantes: null, sugerido: 0 });
  });

  test('stock en cero da cero días restantes y pide la cobertura completa', () => {
    expect(calcularReposicion(0, 10, 10)).toEqual({ diasRestantes: 0, sugerido: 100 });
  });

  test('un stock negativo por dato corrupto se trata como cero', () => {
    expect(calcularReposicion(-20, 10, 10)).toEqual({ diasRestantes: 0, sugerido: 100 });
  });

  test('una cobertura de cero días no sugiere pedir nada', () => {
    expect(calcularReposicion(10, 10, 0).sugerido).toBe(0);
  });

  test('las constantes son las acordadas en el spec', () => {
    expect(VENTANA_VELOCIDAD_DIAS).toBe(30);
    expect(DIAS_COBERTURA_DEFAULT).toBe(10);
  });
});

import {
  SIN_PROVEEDOR,
  TODAS_LAS_CATEGORIAS,
  TODOS_LOS_PROVEEDORES,
  costoUnitarioMostrado,
  filtrarPorCategoriaYProveedor,
} from './reposicion';

const fila = (categoria: string | null, proveedores: { proveedor: string; precio: number | null }[]) =>
  ({ categoria, proveedores });

describe('filtrarPorCategoriaYProveedor', () => {
  const filas = [
    fila('Abarrotes',       [{ proveedor: 'Alvi', precio: 100 }]),
    fila('Abarrotes',       [{ proveedor: 'Jumbo', precio: 120 }]),
    fila('Bebidas y Aguas', [{ proveedor: 'Alvi', precio: 900 }]),
    fila('Lácteos',         []),
    fila(null,              [{ proveedor: 'Alvi', precio: 50 }]),
  ];

  test('sin filtros devuelve todo', () => {
    expect(filtrarPorCategoriaYProveedor(filas, TODAS_LAS_CATEGORIAS, TODOS_LOS_PROVEEDORES))
      .toHaveLength(5);
  });

  test('filtra por categoría', () => {
    expect(filtrarPorCategoriaYProveedor(filas, 'Abarrotes', TODOS_LOS_PROVEEDORES))
      .toHaveLength(2);
  });

  test('filtra por proveedor', () => {
    const r = filtrarPorCategoriaYProveedor(filas, TODAS_LAS_CATEGORIAS, 'Alvi');
    expect(r).toHaveLength(3);
  });

  test('los dos filtros se combinan', () => {
    const r = filtrarPorCategoriaYProveedor(filas, 'Abarrotes', 'Alvi');
    expect(r).toHaveLength(1);
    expect(r[0].proveedores[0].proveedor).toBe('Alvi');
  });

  test('"sin proveedor" deja solo los que no tienen ninguno cargado', () => {
    const r = filtrarPorCategoriaYProveedor(filas, TODAS_LAS_CATEGORIAS, SIN_PROVEEDOR);
    expect(r).toHaveLength(1);
    expect(r[0].categoria).toBe('Lácteos');
  });

  test('un producto sin categoría no aparece al filtrar por una categoría', () => {
    expect(filtrarPorCategoriaYProveedor(filas, 'Abarrotes', TODOS_LOS_PROVEEDORES)
      .every(f => f.categoria === 'Abarrotes')).toBe(true);
  });

  test('el filtro no distingue mayúsculas: "ALVI" trae los de "Alvi"', () => {
    // Es tipeo humano en una planilla. Si el filtro comparara por igualdad de
    // texto, el pedido a ese proveedor saldría incompleto en silencio.
    expect(filtrarPorCategoriaYProveedor(filas, TODAS_LAS_CATEGORIAS, 'ALVI'))
      .toHaveLength(3);
    expect(filtrarPorCategoriaYProveedor(
      [fila('Abarrotes', [{ proveedor: 'ALVI', precio: 100 }])],
      TODAS_LAS_CATEGORIAS, 'Alvi',
    )).toHaveLength(1);
  });

  test('un proveedor que nadie tiene devuelve lista vacía, no todo', () => {
    expect(filtrarPorCategoriaYProveedor(filas, TODAS_LAS_CATEGORIAS, 'Inexistente')).toEqual([]);
  });

  test('no muta el array de entrada', () => {
    const copia = [...filas];
    filtrarPorCategoriaYProveedor(filas, 'Abarrotes', 'Alvi');
    expect(filas).toEqual(copia);
  });
});

describe('costoUnitarioMostrado', () => {
  const dos = [
    { proveedor: 'Don Joaquín', precio: 8700 },
    { proveedor: 'Alvi', precio: 9000 },
  ];

  test('con un proveedor elegido usa el precio de ese proveedor', () => {
    expect(costoUnitarioMostrado(dos, 5000, 'Alvi')).toEqual({ costo: 9000, etiqueta: null });
  });

  test('sin filtro usa el más barato y dice de quién es', () => {
    expect(costoUnitarioMostrado(dos, 5000, TODOS_LOS_PROVEEDORES))
      .toEqual({ costo: 8700, etiqueta: 'Don Joaquín' });
  });

  test('con un solo proveedor cargado no se lo anuncia como el más barato', () => {
    // El spec pide la etiqueta cuando el producto tiene MÁS de un proveedor:
    // con uno solo no hubo ninguna comparación que anunciar.
    expect(costoUnitarioMostrado([{ proveedor: 'Alvi', precio: 9000 }], 5000, TODOS_LOS_PROVEEDORES))
      .toEqual({ costo: 9000, etiqueta: null });
  });

  test('con dos proveedores pero uno sin precio sí se marca al más barato', () => {
    // Hay dos cargados, así que la comparación existe: el que tiene precio es
    // la única opción costeable y conviene decir de quién es.
    expect(costoUnitarioMostrado(
      [{ proveedor: 'Alvi', precio: 9000 }, { proveedor: 'SinPrecio', precio: null }],
      5000, TODOS_LOS_PROVEEDORES,
    )).toEqual({ costo: 9000, etiqueta: 'Alvi' });
  });

  test('el proveedor elegido se compara sin distinguir mayúsculas', () => {
    expect(costoUnitarioMostrado(dos, 5000, 'alvi')).toEqual({ costo: 9000, etiqueta: null });
  });

  test('sin filtro y sin proveedores cae al último costo pagado', () => {
    expect(costoUnitarioMostrado([], 5000, TODOS_LOS_PROVEEDORES))
      .toEqual({ costo: 5000, etiqueta: null });
  });

  test('sin proveedores y sin último costo devuelve null, no cero', () => {
    expect(costoUnitarioMostrado([], null, TODOS_LOS_PROVEEDORES))
      .toEqual({ costo: null, etiqueta: null });
  });

  test('el proveedor elegido sin precio cargado da null, no el de otro', () => {
    // Si Alvi lo tiene pero no cargaste cuánto sale, el pedido a Alvi no se
    // puede costear. Mostrar el precio de Don Joaquín sería mentir.
    const r = costoUnitarioMostrado([{ proveedor: 'Alvi', precio: null }, ...dos], 5000, 'Alvi');
    expect(r).toEqual({ costo: null, etiqueta: null });
  });

  test('un proveedor elegido que este producto no tiene da null', () => {
    expect(costoUnitarioMostrado(dos, 5000, 'Jumbo')).toEqual({ costo: null, etiqueta: null });
  });

  test('sin filtro, si ningún proveedor tiene precio, cae al último costo', () => {
    const sinPrecios = [{ proveedor: 'Alvi', precio: null }];
    expect(costoUnitarioMostrado(sinPrecios, 5000, TODOS_LOS_PROVEEDORES))
      .toEqual({ costo: 5000, etiqueta: null });
  });

  test('con el filtro "sin proveedor" cae al último costo', () => {
    expect(costoUnitarioMostrado([], 5000, SIN_PROVEEDOR)).toEqual({ costo: 5000, etiqueta: null });
  });

  test('encuentra el más barato aunque esté desordenado (no en la primera posición)', () => {
    // Si alguien rompe la implementación y vuelve a usar [0], este test falla.
    const desordenados = [
      { proveedor: 'Caro', precio: 15000 },
      { proveedor: 'BaratoAquí', precio: 1000 },
      { proveedor: 'Intermedio', precio: 8000 },
    ];
    expect(costoUnitarioMostrado(desordenados, 5000, TODOS_LOS_PROVEEDORES))
      .toEqual({ costo: 1000, etiqueta: 'BaratoAquí' });
  });
});
