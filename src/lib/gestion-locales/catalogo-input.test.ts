import { expect, test } from 'vitest';
import { validarCatalogoNombre, validarResolucion, validarValorCatalogo } from './catalogo-input';

const uuid = '11111111-2222-4333-8444-555555555555';

test('reconoce los cuatro catálogos y rechaza cualquier otro', () => {
  for (const nombre of ['proveedor', 'tipo_merma', 'persona_retiro', 'producto_merma']) {
    expect(validarCatalogoNombre(nombre)).toBe(nombre);
  }
  expect(validarCatalogoNombre('inventado')).toBeNull();
  expect(validarCatalogoNombre(7)).toBeNull();
});

test('normaliza los espacios del valor', () => {
  expect(validarValorCatalogo('proveedor', '  Molinos   del Sur ')).toBe('Molinos del Sur');
});

test('rechaza un valor vacío o que es solo espacios', () => {
  expect(validarValorCatalogo('proveedor', '')).toBeNull();
  expect(validarValorCatalogo('proveedor', '    ')).toBeNull();
  expect(validarValorCatalogo('proveedor', 7)).toBeNull();
});

test('aplica el límite de cada catálogo', () => {
  expect(validarValorCatalogo('tipo_merma', 'A'.repeat(120))).toHaveLength(120);
  expect(validarValorCatalogo('tipo_merma', 'A'.repeat(121))).toBeNull();
  expect(validarValorCatalogo('proveedor', 'A'.repeat(240))).toHaveLength(240);
  expect(validarValorCatalogo('proveedor', 'A'.repeat(241))).toBeNull();
});

test('acepta una resolución completa', () => {
  expect(validarResolucion({ id: uuid, estado: 'descartado', destino: uuid, motivo: ' Mismo proveedor ' }))
    .toEqual({ id: uuid, estado: 'descartado', destino: uuid, motivo: 'Mismo proveedor' });
});

test('acepta descartar sin destino', () => {
  expect(validarResolucion({ id: uuid, estado: 'descartado', motivo: 'Basura' }))
    .toMatchObject({ destino: null });
});

test('rechaza una resolución con estado inválido o con id mal formado', () => {
  expect(validarResolucion({ id: uuid, estado: 'descartado' })).toEqual({ id: uuid, estado: 'descartado', destino: null, motivo: 'Descarte de catálogo' });
  expect(validarResolucion({ id: uuid, estado: 'pendiente', motivo: 'X' })).toBeNull();
  expect(validarResolucion({ id: 'no-es-uuid', estado: 'aprobado', motivo: 'X' })).toBeNull();
  expect(validarResolucion({ id: uuid, estado: 'descartado', destino: 'no-es-uuid', motivo: 'X' })).toBeNull();
});

test('rechaza aprobar con destino: fusionar implica descartar', () => {
  expect(validarResolucion({ id: uuid, estado: 'aprobado', destino: uuid, motivo: 'X' })).toBeNull();
});
