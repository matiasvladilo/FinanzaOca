import { describe, expect, test } from 'vitest';
import { aniosDisponibles, anioInicial } from './MonthMultiSelect';

describe('aniosDisponibles', () => {
  test('devuelve los años únicos, ordenados de más viejo a más nuevo', () => {
    const meses = ['2026-03', '2025-11', '2026-01', '2027-01', '2025-04'];
    expect(aniosDisponibles(meses)).toEqual(['2025', '2026', '2027']);
  });

  test('con la lista vacía devuelve una lista vacía', () => {
    expect(aniosDisponibles([])).toEqual([]);
  });

  test('ignora entradas que no tengan un año de cuatro dígitos', () => {
    expect(aniosDisponibles(['2026-05', '', 'basura'])).toEqual(['2026']);
  });
});

describe('anioInicial', () => {
  const meses = ['2025-11', '2026-01', '2026-12', '2027-01'];

  test('abre en el año del mes seleccionado más reciente', () => {
    expect(anioInicial(new Set(['2025-11']), meses)).toBe('2025');
    // Con selección en varios años manda el más reciente.
    expect(anioInicial(new Set(['2025-11', '2026-12']), meses)).toBe('2026');
  });

  test('sin selección abre en el año más reciente con datos', () => {
    expect(anioInicial(new Set(), meses)).toBe('2027');
  });

  test('sin meses disponibles no rompe: devuelve el año en curso', () => {
    const esperado = String(new Date().getFullYear());
    expect(anioInicial(new Set(), [])).toBe(esperado);
  });

  test('si lo seleccionado es de un año que ya no tiene datos, cae en el más reciente', () => {
    expect(anioInicial(new Set(['2019-06']), meses)).toBe('2027');
  });
});
