import { describe, expect, test } from 'vitest';
import type { CatalogoEntrada } from './catalogo-contract';
import { buscarEquivalente, claveAproximada } from './catalogo-equivalencia';

const entrada = (id: string, valor: string, estado: CatalogoEntrada['estado'], fusionadoEn: string | null = null) =>
  ({ id, catalogo: 'proveedor', valor, estado, fusionadoEn, revision: 1, creadoPor: 'x' }) as CatalogoEntrada;

describe('claveAproximada', () => {
  test('ignora mayúsculas y espacios repetidos, igual que el índice único', () => {
    expect(claveAproximada('  Coca   Cola ')).toBe(claveAproximada('coca cola'));
  });

  test('ignora las tildes', () => {
    expect(claveAproximada('Producción')).toBe(claveAproximada('Produccion'));
    expect(claveAproximada('Panadería')).toBe(claveAproximada('PANADERIA'));
  });

  test('ignora la s del plural', () => {
    expect(claveAproximada('PALTAS')).toBe(claveAproximada('PALTA'));
    expect(claveAproximada('Empanadas')).toBe(claveAproximada('empanada'));
  });

  test('solo quita la s final, no la terminación es', () => {
    // «Vertientes» es «Vertiente» más una s. Quitar «es» daría «vertient» y
    // dejaría de emparejarlas, que es el error que hay que evitar.
    expect(claveAproximada('Tres Vertientes')).toBe(claveAproximada('TRES VERTIENTE'));
  });

  test('no vacía un valor de una sola letra', () => {
    expect(claveAproximada('s')).toBe('s');
  });

  test('no empareja nombres que solo comparten el principio', () => {
    expect(claveAproximada('Molinos del Sur')).not.toBe(claveAproximada('Molinos'));
    expect(claveAproximada('Chiper')).not.toBe(claveAproximada('Chipe'));
  });
});

describe('buscarEquivalente', () => {
  const catalogo = [
    entrada('1', 'PALTA', 'aprobado'),
    entrada('2', 'Produccion', 'aprobado'),
    entrada('3', 'Producción', 'descartado', '2'),
    entrada('4', 'Descartado suelto', 'descartado', null),
    // El caso real: «Aceituna» se fusionó dentro de «Deleite aceitunas», que
    // no se le parece. Quien escriba «aceitunas» tiene que llegar al destino.
    entrada('5', 'Deleite aceitunas', 'aprobado'),
    entrada('6', 'Aceituna', 'descartado', '5'),
  ];

  test('encuentra la entrada aprobada que difiere en el plural', () => {
    expect(buscarEquivalente(catalogo, 'paltas')?.valor).toBe('PALTA');
  });

  test('encuentra la entrada aprobada que difiere en la tilde', () => {
    expect(buscarEquivalente(catalogo, 'Produccion ')?.valor).toBe('Produccion');
  });

  test('a través de una variante fusionada devuelve su destino', () => {
    // No la variante descartada: hay que llegar a la entrada que el selector
    // ofrece de verdad.
    expect(buscarEquivalente(catalogo, 'aceitunas')?.valor).toBe('Deleite aceitunas');
    expect(buscarEquivalente(catalogo, 'ACEITUNA')?.valor).toBe('Deleite aceitunas');
  });

  test('una descartada sin destino no propone nada: se decidió que no va', () => {
    expect(buscarEquivalente(catalogo, 'descartados sueltos')).toBe(null);
  });

  test('devuelve null cuando el nombre es realmente nuevo', () => {
    expect(buscarEquivalente(catalogo, 'Molinos del Sur')).toBe(null);
  });

  test('no se confunde entre catálogos distintos', () => {
    const mezcla = [{ ...entrada('9', 'PALTA', 'aprobado'), catalogo: 'producto_merma' } as CatalogoEntrada];
    expect(buscarEquivalente(mezcla, 'paltas')?.valor).toBe('PALTA');
  });
});
