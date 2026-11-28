import { describe, expect, test } from 'vitest';
import { parseInvoiceFilters } from './invoice-filters';

function parse(query: string) {
  return parseInvoiceFilters(new URLSearchParams(query));
}

describe('parseInvoiceFilters', () => {
  test('sin parámetros devuelve filtros vacíos sobre el vencimiento', () => {
    expect(parse('')).toEqual({
      dateField: 'vencimiento', desde: null, hasta: null, numero: null, monto: null,
    });
  });

  test('acepta un rango completo sobre la fecha de ingreso', () => {
    expect(parse('campoFecha=ingreso&desde=2026-10-01&hasta=2026-10-31')).toMatchObject({
      dateField: 'ingreso', desde: '2026-10-01', hasta: '2026-10-31',
    });
  });

  test('acepta un solo extremo del rango', () => {
    expect(parse('desde=2026-10-01')).toMatchObject({ desde: '2026-10-01', hasta: null });
    expect(parse('hasta=2026-10-31')).toMatchObject({ desde: null, hasta: '2026-10-31' });
  });

  test('acepta un rango de un solo día', () => {
    expect(parse('desde=2026-10-05&hasta=2026-10-05')).toMatchObject({
      desde: '2026-10-05', hasta: '2026-10-05',
    });
  });

  test('rechaza un rango invertido', () => {
    expect(parse('desde=2026-10-31&hasta=2026-10-01')).toBeNull();
  });

  test('rechaza fechas que no existen en el calendario', () => {
    expect(parse('desde=2026-02-30')).toBeNull();
    expect(parse('desde=ayer')).toBeNull();
  });

  test('rechaza un campo de fecha desconocido', () => {
    expect(parse('campoFecha=creacion')).toBeNull();
  });

  test('acepta un número de factura con los caracteres de un folio', () => {
    expect(parse('numero=A-123/4.5')).toMatchObject({ numero: 'A-123/4.5' });
  });

  test('rechaza comodines y comas en el número de factura', () => {
    for (const valor of ['%', '_', '*', 'A,B', 'A%B', "A'B", 'A B']) {
      expect(parse('numero=' + encodeURIComponent(valor))).toBeNull();
    }
  });

  test('rechaza un número de factura de más de 100 caracteres', () => {
    expect(parse('numero=' + 'A'.repeat(101))).toBeNull();
    expect(parse('numero=' + 'A'.repeat(100))).toMatchObject({ numero: 'A'.repeat(100) });
  });

  test('acepta un monto entero positivo', () => {
    expect(parse('monto=450000')).toMatchObject({ monto: 450000 });
  });

  test('rechaza montos fuera del rango de la columna', () => {
    for (const valor of ['0', '-1', '1.5', 'mil', '9007199254740992']) {
      expect(parse('monto=' + encodeURIComponent(valor))).toBeNull();
    }
  });

  test('ignora los filtros vacíos en vez de rechazarlos', () => {
    expect(parse('numero=&monto=&desde=')).toMatchObject({ numero: null, monto: null, desde: null });
  });
});
