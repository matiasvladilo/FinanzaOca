import { describe, expect, test, vi } from 'vitest';
import { esMesActualChile, esMesFuturoChile, mesLocalDesdeInstante, modoGastosEfectivo } from './date-utils';

describe('esMesActualChile', () => {
  test('devuelve true para el mes y año actuales (hora de Chile)', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-15T12:00:00Z')); // mediodía UTC = 08:00 en Chile (UTC-4), sigue siendo 15/set
    expect(esMesActualChile('2026-09')).toBe(true);
    vi.useRealTimers();
  });

  test('devuelve false para un mes pasado', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-15T12:00:00Z'));
    expect(esMesActualChile('2026-08')).toBe(false);
    vi.useRealTimers();
  });

  test('devuelve false para un mes futuro', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-15T12:00:00Z'));
    expect(esMesActualChile('2026-10')).toBe(false);
    vi.useRealTimers();
  });
});

describe('esMesFuturoChile', () => {
  test('devuelve true para un mes futuro', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-15T12:00:00Z'));
    expect(esMesFuturoChile('2026-10')).toBe(true);
    vi.useRealTimers();
  });

  test('devuelve false para el mes actual', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-15T12:00:00Z'));
    expect(esMesFuturoChile('2026-09')).toBe(false);
    vi.useRealTimers();
  });

  test('devuelve false para un mes pasado', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-15T12:00:00Z'));
    expect(esMesFuturoChile('2026-08')).toBe(false);
    vi.useRealTimers();
  });
});

describe('mesLocalDesdeInstante', () => {
  test('el primer instante de septiembre en Chile da "2026-09"', () => {
    // 2026-09-01T04:00:00.000Z = 2026-09-01 00:00:00 en Chile (UTC-4 en esa fecha,
    // mismo límite que limitesUtcDelRango('2026-09-01','2026-09-30').desdeISO)
    expect(mesLocalDesdeInstante('2026-09-01T04:00:00.000Z')).toBe('2026-09');
  });

  test('el último instante de septiembre en Chile sigue dando "2026-09" aunque ya sea octubre en UTC', () => {
    // 2026-10-01T02:59:59.999Z = 2026-09-30 23:59:59.999 en Chile (UTC-3 tras el
    // cambio de horario) — este es exactamente el caso que agrupaba mal antes:
    // .slice(0,7) sobre el string UTC da "2026-10", pero el pedido es de septiembre.
    expect(mesLocalDesdeInstante('2026-10-01T02:59:59.999Z')).toBe('2026-09');
  });

  test('el primer instante de octubre en Chile da "2026-10"', () => {
    // 2026-10-01T03:00:00.000Z = 2026-10-01 00:00:00 en Chile
    expect(mesLocalDesdeInstante('2026-10-01T03:00:00.000Z')).toBe('2026-10');
  });

  test('input inválido o vacío devuelve string vacío', () => {
    expect(mesLocalDesdeInstante('')).toBe('');
    expect(mesLocalDesdeInstante('no-es-una-fecha')).toBe('');
  });
});

describe('modoGastosEfectivo', () => {
  // 11/12/2026 — el escenario real del bug: facturas ya cargadas con
  // vencimiento en enero 2027 que no se veían en ninguna pantalla.
  function enDiciembre2026<T>(fn: () => T): T {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-11T12:00:00Z'));
    try { return fn(); } finally { vi.useRealTimers(); }
  }

  test('un mes futuro fuerza "total" aunque el toggle diga "hastaHoy"', () => {
    enDiciembre2026(() => {
      expect(modoGastosEfectivo('2027-01', 'hastaHoy')).toBe('total');
      expect(modoGastosEfectivo('2027-01', 'total')).toBe('total');
    });
  });

  test('el mes en curso respeta lo que eligió el usuario', () => {
    enDiciembre2026(() => {
      expect(modoGastosEfectivo('2026-12', 'total')).toBe('total');
      expect(modoGastosEfectivo('2026-12', 'hastaHoy')).toBe('hastaHoy');
    });
  });

  test('un mes cerrado siempre es "hastaHoy" — ya venció todo, da lo mismo', () => {
    enDiciembre2026(() => {
      expect(modoGastosEfectivo('2026-11', 'total')).toBe('hastaHoy');
      expect(modoGastosEfectivo('2025-01', 'total')).toBe('hastaHoy');
    });
  });

  test('sin mes de referencia (rango de días) cae en "hastaHoy"', () => {
    enDiciembre2026(() => {
      expect(modoGastosEfectivo('', 'total')).toBe('hastaHoy');
      expect(modoGastosEfectivo('2026-12-11', 'total')).toBe('hastaHoy');
    });
  });
});
