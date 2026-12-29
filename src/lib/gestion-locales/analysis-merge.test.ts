import { expect, test } from 'vitest';
import type { RegistroFactura } from '@/app/api/ventas/handler';
import type { AnalysisInvoice, AnalysisTransfer } from './analysis-store';
import { mergeAnalysisExpenses, parseExpenseCutovers } from './analysis-merge';

const cutovers = { 'la-reina': '2026-09-01', bilbao: '2026-09-03' } as const;
const sheet = (sucursal: string, fecha: string, monto: number): RegistroFactura => ({
  id: 1, sucursal, fecha, mes: Number(fecha.slice(5, 7)), anio: 2026,
  tipo: 'GASTO', subtipo: 'Factura', proveedor: 'Proveedor de planilla', medioPago: 'Cheque', monto,
});
const invoice = (id: string, branch: AnalysisInvoice['branch'], fecha_emision: string, total_factura: number): AnalysisInvoice => ({
  id, branch, fecha_emision, total_factura, tipo: 'GASTO', proveedor: 'Proveedor nuevo', medio_pago: 'Cheque', subtipo: 'Factura',
});
const transfer = (id: string, fecha_imputacion: string, overrides: Partial<AnalysisTransfer> = {}): AnalysisTransfer => ({
  id, fecha_imputacion, origen: 'la-reina', destino: 'bilbao', monto: 400000, factura_id: null, ...overrides,
});

test('valida cortes inclusivos por cada sucursal, incluida Producción', () => {
  expect(parseExpenseCutovers(undefined)).toBeNull();
  expect(parseExpenseCutovers(JSON.stringify(cutovers))).toEqual(cutovers);
  expect(parseExpenseCutovers('{"produccion":"2026-09-01"}')).toEqual({ produccion: '2026-09-01' });
  for (const invalid of ['{}', 'null', '[]', '{"unknown":"2026-09-01"}', '{"bilbao":"2026-02-31"}']) {
    expect(() => parseExpenseCutovers(invalid)).toThrow();
  }
});

test('mantiene Producción en su vista y distribuye ambos lados del traspaso entre vistas', () => {
  const produccionCutovers = { ...cutovers, produccion: '2026-09-04' };
  const invoices = [invoice('produccion', 'produccion', '2026-09-04', 1000000)];
  const transfers = [
    transfer('antes-del-corte', '2026-09-03', { origen: 'produccion' }),
    transfer('vigente', '2026-09-04', { origen: 'produccion' }),
  ];

  const retail = mergeAnalysisExpenses([], invoices, transfers, produccionCutovers, null);
  const production = mergeAnalysisExpenses([], invoices, transfers, produccionCutovers, 'produccion', { includeProduction: true });
  expect(retail.map(({ sucursal, monto }) => ({ sucursal, monto }))).toEqual([{ sucursal: 'Bilbao', monto: 400000 }]);
  expect(production.map(({ sucursal, monto }) => ({ sucursal, monto }))).toEqual([
    { sucursal: 'Producción', monto: 1000000 }, { sucursal: 'Producción', monto: -400000 },
  ]);
  expect([...retail, ...production].reduce((total, row) => total + row.monto, 0)).toBe(1000000);
});

test('el corte es exclusivo entre las fuentes y conserva toda la planilla de un local pendiente', () => {
  const rows = mergeAnalysisExpenses(
    [sheet('La Reina', '2026-08-31', 250000), sheet('La Reina', '2026-09-01', 999999),
      sheet('Bilbao', '2026-09-02', 120000), sheet('Bilbao', '2026-09-03', 888888), sheet('PV', '2026-09-04', 80000)],
    [invoice('old', 'la-reina', '2026-08-31', 990000), invoice('new-origin', 'la-reina', '2026-09-01', 1000000),
      invoice('new-target', 'bilbao', '2026-09-03', 300000), invoice('disabled', 'pv', '2026-09-04', 90000)],
    [], cutovers, null,
  );
  expect(rows.map(({ sucursal, monto, origenDatos }) => ({ sucursal, monto, origenDatos }))).toEqual([
    { sucursal: 'La Reina', monto: 250000, origenDatos: 'sheets' },
    { sucursal: 'La Reina', monto: 1000000, origenDatos: 'supabase' },
    { sucursal: 'Bilbao', monto: 120000, origenDatos: 'sheets' },
    { sucursal: 'Bilbao', monto: 300000, origenDatos: 'supabase' },
    { sucursal: 'PV', monto: 80000, origenDatos: 'sheets' },
  ]);
});

test('aplica ambos lados desde el corte del último local sin duplicar un traspaso', () => {
  const movimientos = [
    transfer('historico', '2026-08-31'), transfer('un-local-activo', '2026-09-02'),
    transfer('vigente', '2026-09-03'), transfer('vigente', '2026-09-03'),
    transfer('sin-corte', '2026-09-05', { destino: 'produccion' }),
  ];
  const all = mergeAnalysisExpenses([], [], movimientos, cutovers, null);
  expect(all.map(({ sucursal, fecha, monto, proveedor, medioPago, origenDatos }) => ({ sucursal, fecha, monto, proveedor, medioPago, origenDatos }))).toEqual([
    { sucursal: 'Bilbao', fecha: '2026-09-03', monto: 400000, proveedor: '', medioPago: '', origenDatos: 'traspaso' },
    { sucursal: 'La Reina', fecha: '2026-09-03', monto: -400000, proveedor: '', medioPago: '', origenDatos: 'traspaso' },
  ]);
  expect(all.reduce((total, row) => total + row.monto, 0)).toBe(0);
  expect(mergeAnalysisExpenses([sheet('La Reina', '2026-08-31', 1)], [invoice('other', 'la-reina', '2026-09-03', 1)],
    movimientos, cutovers, 'bilbao')).toEqual([all[0]]);
});
