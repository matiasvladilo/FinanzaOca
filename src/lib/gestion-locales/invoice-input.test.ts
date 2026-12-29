import { expect, test } from 'vitest';
import { validateInvoiceInput } from './invoice-input';

const invoice = {
  fecha: '2026-11-12',
  tipo: 'gasto',
  proveedor: ' Proveedor de prueba ',
  totalFactura: 1_000_000,
  fechaEmision: '2026-10-30',
  numeroFactura: '0000872',
  numeroCheque: '00004',
};

test('conserva el monto original y los ceros iniciales de los folios', () => {
  const result = validateInvoiceInput({
    ...invoice, medioPago: ' cheque ', subtipo: 'otro documento', montoTraspaso: 400_000, mes: 3, creadoPor: 'otro',
  });
  expect(result).toEqual({
    ok: true,
    invoice: {
      ...invoice,
      tipo: 'GASTO',
      proveedor: 'Proveedor de prueba',
      mes: 10,
      subtipo: 'Factura',
      medioPago: 'Cheque',
      informacionPago: null,
    },
  });
});

test.each([undefined, '', ' \t '])('requiere el número cuando se paga por cheque: %s', (numeroCheque) => {
  expect(validateInvoiceInput({ ...invoice, medioPago: 'Cheque', numeroCheque })).toMatchObject({
    ok: false, errors: { numeroCheque: 'Ingresa el número de cheque.' },
  });
});

test.each(['Transferencia', 'Tarjeta', null])('omite el número de cheque con medio %s', (medioPago) => {
  expect(validateInvoiceInput({ ...invoice, medioPago })).toMatchObject({
    ok: true, invoice: { subtipo: 'Factura', medioPago, numeroCheque: null },
  });
});

test('informa un medio de pago desconocido', () => {
  expect(validateInvoiceInput({ ...invoice, medioPago: 'otro' })).toMatchObject({
    ok: false, errors: { medioPago: expect.any(String) },
  });
});

test.each([0, -1, 100.75, Infinity, Number.MAX_SAFE_INTEGER + 1, '1000', null])(
  'rechaza un monto que no sea un entero positivo seguro: %s',
  (totalFactura) => {
    expect(validateInvoiceInput({ ...invoice, totalFactura })).toMatchObject({
      ok: false,
      errors: { totalFactura: expect.any(String) },
    });
  },
);

test('informa las fechas inexistentes y los datos requeridos inválidos', () => {
  expect(validateInvoiceInput({
    ...invoice, fecha: '2026-02-29', fechaEmision: '2026-04-31', tipo: 'traspaso', proveedor: ' ',
  })).toMatchObject({
    ok: false,
    errors: { fecha: expect.any(String), fechaEmision: expect.any(String), tipo: expect.any(String), proveedor: expect.any(String) },
  });
});

test('admite ingresos, fechas bisiestas y campos opcionales omitidos', () => {
  expect(validateInvoiceInput({
    fecha: '2024-02-29', fechaEmision: '2024-02-29', tipo: 'INGRESO', proveedor: 'Emisor', totalFactura: 100,
  })).toMatchObject({
    ok: true,
    invoice: { tipo: 'INGRESO', mes: 2, fechaEmision: '2024-02-29', numeroFactura: null, numeroCheque: null },
  });
});

test('requiere fecha de emisión para imputar el mes financiero', () => {
  expect(validateInvoiceInput({ ...invoice, fechaEmision: '' })).toMatchObject({
    ok: false,
    errors: { fechaEmision: expect.any(String) },
  });
});

test('informa campos demasiado largos antes de intentar el guardado', () => {
  expect(validateInvoiceInput({ ...invoice, proveedor: 'A'.repeat(241), numeroFactura: '1'.repeat(101) })).toMatchObject({
    ok: false, errors: { proveedor: expect.any(String), numeroFactura: expect.any(String) },
  });
});

test('rechaza folios numéricos en vez de convertirlos y perder ceros iniciales', () => {
  expect(validateInvoiceInput({ ...invoice, numeroFactura: 872 })).toMatchObject({
    ok: false,
    errors: { numeroFactura: expect.any(String) },
  });
});

test('sin tipo, la factura se registra como gasto', () => {
  const { tipo: _omitido, ...sinTipo } = invoice;
  expect(validateInvoiceInput(sinTipo)).toMatchObject({ ok: true, invoice: { tipo: 'GASTO' } });
});

test('un tipo explícito se respeta, para no reescribir correcciones', () => {
  expect(validateInvoiceInput({ ...invoice, tipo: 'INGRESO' })).toMatchObject({
    ok: true, invoice: { tipo: 'INGRESO' },
  });
});

test('un tipo presente pero inválido sigue siendo un error', () => {
  expect(validateInvoiceInput({ ...invoice, tipo: 'OTRO' })).toMatchObject({
    ok: false, errors: { tipo: expect.any(String) },
  });
});

test('rechaza un número de cheque con letras', () => {
  expect(validateInvoiceInput({ ...invoice, medioPago: 'Cheque', numeroCheque: 'AB123' })).toMatchObject({
    ok: false, errors: { numeroCheque: expect.any(String) },
  });
});

test('conserva los ceros iniciales de un cheque numérico', () => {
  expect(validateInvoiceInput({ ...invoice, medioPago: 'Cheque', numeroCheque: '00004' })).toMatchObject({
    ok: true, invoice: { numeroCheque: '00004' },
  });
});
