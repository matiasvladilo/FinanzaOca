import { expect, test } from 'vitest';
import { mesAnterior, parsePeriodo, periodoKey } from './gasto-fijo-contract';
import { validarCargaMes, validarCorreccion, validarFiltrosGastoFijo } from './gasto-fijo-input';

const requestId = '56166200-942b-4fd5-9f73-3312a7950111';

test('período: parsea, formatea y retrocede un mes cruzando el año', () => {
  expect(parsePeriodo('2026-04')).toEqual({ anio: 2026, mes: 4 });
  expect(parsePeriodo('2026-13')).toBeNull();
  expect(parsePeriodo('2019-12')).toBeNull();
  expect(parsePeriodo('2026-4')).toBeNull();
  expect(periodoKey({ anio: 2026, mes: 4 })).toBe('2026-04');
  expect(mesAnterior({ anio: 2026, mes: 1 })).toEqual({ anio: 2025, mes: 12 });
});

test('acepta una carga válida y normaliza categoría y nota', () => {
  const result = validarCargaMes({
    destino: 'la-reina', periodo: '2026-04', requestId,
    lineas: [
      { categoria: '  leyes   sociales ', monto: 1281591, nota: '  ' },
      { categoria: 'ARRIENDO', monto: 1209000, nota: 'Abril' },
    ],
  });
  expect(result).toEqual({ ok: true, carga: {
    destino: 'la-reina', anio: 2026, mes: 4, requestId,
    lineas: [
      { categoria: 'leyes sociales', monto: 1281591, nota: null },
      { categoria: 'ARRIENDO', monto: 1209000, nota: 'Abril' },
    ],
  } });
});

test('acepta el destino indirecto y rechaza destinos desconocidos', () => {
  const base = { periodo: '2026-04', requestId, lineas: [{ categoria: 'PARCELA', monto: 1 }] };
  expect(validarCargaMes({ ...base, destino: 'indirecto' }).ok).toBe(true);
  expect(validarCargaMes({ ...base, destino: 'Gasto Indirecto' })).toMatchObject({ ok: false, errors: { destino: expect.any(String) } });
});

test('rechaza montos no enteros, ceros, categorías vacías o largas, y señala la línea', () => {
  const result = validarCargaMes({
    destino: 'pv', periodo: '2026-04', requestId,
    lineas: [
      { categoria: 'ENEL', monto: 0 },
      { categoria: ' ', monto: 10 },
      { categoria: 'x'.repeat(121), monto: 10 },
      { categoria: 'AGUA', monto: 10.5 },
    ],
  });
  expect(result).toEqual({ ok: false, errors: {
    lineas: { 0: { monto: expect.any(String) }, 1: { categoria: expect.any(String) },
      2: { categoria: expect.any(String) }, 3: { monto: expect.any(String) } },
  } });
});

test('exige entre 1 y 60 líneas y un requestId uuid', () => {
  const linea = { categoria: 'ENEL', monto: 10 };
  expect(validarCargaMes({ destino: 'pv', periodo: '2026-04', requestId, lineas: [] }))
    .toMatchObject({ ok: false, errors: { formulario: expect.any(String) } });
  expect(validarCargaMes({ destino: 'pv', periodo: '2026-04', requestId, lineas: Array(61).fill(linea) }))
    .toMatchObject({ ok: false, errors: { formulario: expect.any(String) } });
  expect(validarCargaMes({ destino: 'pv', periodo: '2026-04', requestId: 'x', lineas: [linea] }))
    .toMatchObject({ ok: false, errors: { formulario: expect.any(String) } });
});

test('valida la corrección con los mismos límites', () => {
  expect(validarCorreccion({ categoria: ' ENEL ', monto: 5, periodo: '2026-03', nota: null }))
    .toEqual({ ok: true, cambios: { categoria: 'ENEL', monto: 5, anio: 2026, mes: 3, nota: null } });
  expect(validarCorreccion({ categoria: 'ENEL', monto: -1, periodo: '2026-03' }).ok).toBe(false);
});

test('filtros: acepta vacíos, valida destino, rango y categoría', () => {
  expect(validarFiltrosGastoFijo(new URLSearchParams())).toEqual({ destino: null, desde: null, hasta: null, categoria: null, pagina: 1 });
  expect(validarFiltrosGastoFijo(new URLSearchParams('destino=bilbao&desde=2026-03&hasta=2026-04&categoria=ENEL&pagina=2')))
    .toEqual({ destino: 'bilbao', desde: { anio: 2026, mes: 3 }, hasta: { anio: 2026, mes: 4 }, categoria: 'ENEL', pagina: 2 });
  expect(validarFiltrosGastoFijo(new URLSearchParams('desde=2026-05&hasta=2026-04'))).toBeNull();
  expect(validarFiltrosGastoFijo(new URLSearchParams('destino=marte'))).toBeNull();
  expect(validarFiltrosGastoFijo(new URLSearchParams('pagina=0'))).toBeNull();
});
