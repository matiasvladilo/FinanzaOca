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
