import { describe, expect, test } from 'vitest';
import { invoiceListQuery, parseInvoiceFilters, type InvoiceFilters } from './invoice-filters';

function parse(query: string) {
  return parseInvoiceFilters(new URLSearchParams(query));
}

describe('parseInvoiceFilters', () => {
  test('sin parámetros devuelve filtros vacíos sobre el vencimiento', () => {
    expect(parse('')).toEqual({
      dateField: 'vencimiento', desde: null, hasta: null, numero: null, monto: null, proveedor: null,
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

  test('acepta nombres de proveedor con tildes y signos y recorta espacios', () => {
    const proveedor = 'Panadería (Sur), Ltda. & Cía.';
    expect(parse('proveedor=' + encodeURIComponent(`  ${proveedor}  `))).toMatchObject({ proveedor });
  });

  test('rechaza un proveedor demasiado largo o con caracteres de control', () => {
    expect(parse('proveedor=' + 'A'.repeat(241))).toBeNull();
    expect(parse('proveedor=A%00B')).toBeNull();
  });
});

const sinFiltros: InvoiceFilters = {
  dateField: 'vencimiento', desde: null, hasta: null, numero: null, monto: null, proveedor: null,
};

describe('invoiceListQuery', () => {
  test('sin filtros mantiene la consulta actual', () => {
    const query = invoiceListQuery('bilbao', 1, false, false, null);
    expect(query.get('branch')).toBe('eq.bilbao');
    expect(query.get('offset')).toBe('0');
    expect(query.get('order')).toBe('fecha_emision.desc,created_at.desc,id.desc');
    expect(query.get('fecha_emision')).toBeNull();
  });

  test('el rango sobre el vencimiento usa fecha_emision', () => {
    const query = invoiceListQuery(null, 1, false, false,
      { ...sinFiltros, desde: '2026-10-01', hasta: '2026-10-31' });
    expect(query.getAll('fecha_emision')).toEqual(['gte.2026-10-01', 'lte.2026-10-31']);
  });

  test('el rango sobre el ingreso usa fecha', () => {
    const query = invoiceListQuery(null, 1, false, false,
      { ...sinFiltros, dateField: 'ingreso', desde: '2026-10-01' });
    expect(query.getAll('fecha')).toEqual(['gte.2026-10-01']);
    expect(query.get('fecha_emision')).toBeNull();
  });

  test('el número busca por coincidencia parcial y el monto por igualdad', () => {
    const query = invoiceListQuery(null, 1, false, false,
      { ...sinFiltros, numero: 'A-12', monto: 450000 });
    expect(query.get('numero_factura')).toBe('ilike.*A-12*');
    expect(query.get('total_factura')).toBe('eq.450000');
  });

  test('los filtros conviven con la vista de pendientes y la paginación', () => {
    const query = invoiceListQuery('bilbao', 2, true, false, { ...sinFiltros, monto: 1000, proveedor: 'Pan (Sur). A*_%' });
    expect(query.get('solicitud')).toBe('not.is.null');
    expect(query.get('total_factura')).toBe('eq.1000');
    expect(query.get('proveedor')).toBe(String.raw`imatch.Pan \(Sur\)\. A\*_%`);
    expect(query.get('offset')).toBe('50');
  });

  test('el selector de facturas para traspasos sigue acotando a gastos registrados', () => {
    const query = invoiceListQuery('bilbao', 1, false, true, null);
    expect(query.get('tipo')).toBe('eq.GASTO');
    expect(query.get('estado')).toBe('eq.registrada');
  });
});
