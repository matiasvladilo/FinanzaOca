import { afterEach, describe, expect, test, vi } from 'vitest';
import { NextRequest } from 'next/server';

// route.ts importa '@/lib/google-sheets' (tira 'server-only' bajo vitest) y
// clientes Supabase — se mockean para poder importar calcularVentasPorMes sin
// ejecutar I/O real, mismo criterio que src/app/api/ventas/route.test.ts.
vi.mock('@/lib/google-sheets', () => ({
  readSheet: vi.fn(),
  getProduccionConfig: vi.fn(() => null),
}));
vi.mock('@/lib/supabase', () => ({ getSupabaseClient: vi.fn() }));
vi.mock('@/lib/supabase-controlpan', () => ({ getControlPanClient: vi.fn() }));
vi.mock('@/lib/auth-api', () => ({ requireAuth: vi.fn() }));
vi.mock('@/lib/gestion-locales/analysis-store', () => ({
  loadAnalysisRows: vi.fn(), loadMermaAnalysisRows: vi.fn(),
}));
vi.mock('server-only', () => ({}));

import { GET } from './route';
// Las funciones puras viven en ./handler desde que la ruta quedó como
// re-export: el test las importa de ahí, no de './route'.
import {
  calcularKpiVentas,
  calcularRentabilidad,
  calcularVentasExternasPorMes,
  calcularVentasPorMes,
  fetchControlPan,
  fetchProduccionForReport,
  prorratearGastoProduccion,
} from './handler';
import { getControlPanClient } from '@/lib/supabase-controlpan';
import { getSupabaseClient } from '@/lib/supabase';
import { requireAuth } from '@/lib/auth-api';
import { readSheet } from '@/lib/google-sheets';
import { loadAnalysisRows, loadMermaAnalysisRows } from '@/lib/gestion-locales/analysis-store';
import { SESSION_COOKIE } from '@/lib/session-cookies';

afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks(); });

function previewRequest(query: string) {
  vi.stubEnv('NODE_ENV', 'development');
  vi.stubEnv('GESTION_LOCALES_ENV', 'local-isolated');
  vi.stubEnv('GESTION_LOCALES_STAGING_RELAY', '1');
  vi.stubEnv('GESTION_LOCALES_ANALISIS_FICTICIO', '1');
  vi.stubEnv('GESTION_LOCALES_CORTE_GASTOS', '{"produccion":"2026-09-01","bilbao":"2026-09-01"}');
  vi.mocked(requireAuth).mockResolvedValue({ user: { username: 'admin-test', role: 'admin' } });
  vi.mocked(loadAnalysisRows).mockResolvedValue({
    invoices: [{ id: 'factura-prod', branch: 'produccion', fecha_emision: '2026-09-04', tipo: 'INGRESO', proveedor: 'Amasadora',
      total_factura: 150000, medio_pago: null, subtipo: 'Factura' }],
    transfers: [{ id: 'traspaso-prod', origen: 'produccion', destino: 'bilbao', fecha_imputacion: '2026-09-05', monto: 50000, factura_id: 'factura-prod' }],
  });
  vi.mocked(loadMermaAnalysisRows).mockResolvedValue([
    { id: 'merma-prod', branch: 'produccion', fecha: '2026-09-05', monto: 20000, producto: 'Marraqueta', tipo: 'Panadería' },
  ]);
  const req = new NextRequest(`http://127.0.0.1:3100/api/produccion-data?${query}`);
  req.cookies.set(SESSION_COOKIE, 'sesion-admin');
  return req;
}

test('Producción preview cuenta una factura tipo INGRESO como costo y proveedor', async () => {
  const req = previewRequest('fechaDesde=2026-09-01&fechaHasta=2026-09-30');
  const result = await GET(req);

  expect(result.status).toBe(200);
  expect(result.headers.get('Cache-Control')).toBe('private, no-store');
  expect(await result.json()).toMatchObject({
    origenVentas: 'ficticio',
    // totalVentas es solo la venta externa; el volumen (interna + externa)
    // viaja aparte en volumenProducido, que es lo que miden los ratios.
    kpi: { totalCostos: 100000, totalMerma: 20000, totalVentas: 80000, volumenProducido: 1180000, rentabilidad: 90 },
    gastosPorMes: [{ key: '2026-09', monto: 100000 }],
    topProveedoresProd: [{ nombre: 'Amasadora', monto: 150000 }],
  });
  expect(loadAnalysisRows).toHaveBeenCalledWith('sesion-admin', 'produccion', '2026-09-01', false);
  expect(loadMermaAnalysisRows).toHaveBeenCalledWith('sesion-admin', 'produccion', '2026-09-01', false);
  expect(readSheet).not.toHaveBeenCalled();
  expect(getSupabaseClient).not.toHaveBeenCalled();
  expect(getControlPanClient).not.toHaveBeenCalled();
});

test('Producción preview protects the lightweight months endpoint and avoids legacy I/O', async () => {
  const req = previewRequest('soloMeses=1');
  vi.mocked(requireAuth).mockResolvedValueOnce({ user: { username: 'local-test', role: 'local', sucursal: 'Bilbao' } });

  expect((await GET(req)).status).toBe(403);
  expect(loadAnalysisRows).not.toHaveBeenCalled();
  expect(await (await GET(req)).json()).toMatchObject({ ok: true, meses: expect.arrayContaining(['2026-09']), origenVentas: 'ficticio' });
  expect(getSupabaseClient).not.toHaveBeenCalled();
});

test('la cuenta de Producción consulta con el permiso de solo lectura para su sucursal', async () => {
  const req = previewRequest('fechaDesde=2026-09-01&fechaHasta=2026-09-30');
  vi.mocked(requireAuth).mockResolvedValueOnce({ user: { username: 'produccion-test', role: 'produccion' } });

  expect((await GET(req)).status).toBe(200);
  expect(loadAnalysisRows).toHaveBeenCalledWith('sesion-admin', 'produccion', '2026-09-01', true);
  expect(loadMermaAnalysisRows).toHaveBeenCalledWith('sesion-admin', 'produccion', '2026-09-01', true);
});

test('el informe de Producción atribuye una factura tipo INGRESO como costo de su fecha', async () => {
  previewRequest('');
  const cutovers = { produccion: '2026-09-01', bilbao: '2026-09-01' };

  expect(await fetchProduccionForReport('2026-09-01', '2026-09-30', { session: 'sesion-admin', cutovers })).toMatchObject({
    // Mismo criterio: totalVentas = venta externa; el volumen queda en ventasConectOca.
    totalPedidos: 1, totalVentas: 80000, ventasConectOca: 1100000, gastos: 100000,
    porDia: [{ fecha: '2026-09-04', ventas: 1180000, gastos: 150000 }, { fecha: '2026-09-05', ventas: 0, gastos: -50000 }],
  });
});

test('Producción fails closed in isolation when the fixture preview is unconfigured', async () => {
  const req = previewRequest('soloMeses=1');
  vi.stubEnv('GESTION_LOCALES_ANALISIS_FICTICIO', undefined);
  expect((await GET(req)).status).toBe(503);
  expect(getSupabaseClient).not.toHaveBeenCalled();
});

// Simula el query builder de Supabase: thenable en cada paso de la cadena,
// igual que el real. Sin .range() explícito, PostgREST igual corta en 1000
// filas por defecto — por eso el mock también trunca a eso cuando .range()
// nunca se llamó, para poder reproducir la pérdida de filas del bug real.
function makeTableMock(rows: Array<Record<string, unknown>>) {
  let rango: [number, number] | null = null;
  const builder: Record<string, unknown> = {
    select: () => builder,
    gte: () => builder,
    lte: () => builder,
    eq: () => builder,
    order: () => builder,
    range: (from: number, to: number) => { rango = [from, to]; return builder; },
    then: (resolve: (v: { data: unknown[]; error: null }) => void) => {
      const [from, to] = rango ?? [0, 999];
      resolve({ data: rows.slice(from, to + 1), error: null });
    },
  };
  return builder;
}

function makeControlPanClientMock(tablas: Record<string, Array<Record<string, unknown>>>) {
  return { from: (tabla: string) => makeTableMock(tablas[tabla] ?? []) } as unknown as ReturnType<typeof getControlPanClient>;
}

function order(overrides: Partial<{ created_at: string; total: number }>) {
  return { created_at: '2026-09-01T12:00:00.000Z', total: 1000, ...overrides };
}
function item(overrides: Partial<{ created_at: string; product_id: string; quantity: number; price: number }>) {
  return { created_at: '2026-09-01T12:00:00.000Z', product_id: 'pan', quantity: 1, price: 1000, ...overrides };
}

const productCategoryMap = { pan: 'Panadería', bebida: 'Bebidas y Aguas' };
const categoriasExcluidas = new Set(['Bebidas y Aguas']);

describe('calcularVentasPorMes', () => {
  test('el total de un mes no cambia según qué otros meses se incluyan en el array', () => {
    const ordersSept = [order({ created_at: '2026-09-05T10:00:00.000Z', total: 100000 })];
    const itemsSept = [
      item({ created_at: '2026-09-05T10:00:00.000Z', product_id: 'pan', quantity: 1, price: 80000 }),
      item({ created_at: '2026-09-05T10:00:00.000Z', product_id: 'bebida', quantity: 1, price: 20000 }),
    ];
    const soloSept = calcularVentasPorMes(ordersSept, itemsSept, productCategoryMap, categoriasExcluidas, {});

    const ordersAmplio = [
      ...ordersSept,
      order({ created_at: '2026-01-10T10:00:00.000Z', total: 5000000 }),
    ];
    const itemsAmplio = [
      ...itemsSept,
      item({ created_at: '2026-01-10T10:00:00.000Z', product_id: 'bebida', quantity: 1, price: 4000000 }),
    ];
    const rangoAmplio = calcularVentasPorMes(ordersAmplio, itemsAmplio, productCategoryMap, categoriasExcluidas, {});

    const sept1 = soloSept.find(v => v.key === '2026-09');
    const sept2 = rangoAmplio.find(v => v.key === '2026-09');
    expect(sept1?.ventas).toBe(80000); // 100000 - 20000 de bebidas, ambos de septiembre
    expect(sept2?.ventas).toBe(sept1?.ventas); // no debe cambiar por agregar enero al array
  });

  test('bebidas se restan del mes real del ítem, no del mes del pedido si difiriera', () => {
    // Horarios de mediodía UTC a propósito (no medianoche exacta): a
    // medianoche UTC, con el offset de Chile (-3/-4), la fecha local cae en
    // el día anterior — mediodía UTC siempre mapea al mismo día en Chile.
    const orders = [order({ created_at: '2026-09-15T15:00:00.000Z', total: 50000 })];
    const items = [
      item({ created_at: '2026-09-15T15:00:00.000Z', product_id: 'pan', quantity: 1, price: 30000 }),
      item({ created_at: '2026-10-15T15:00:00.000Z', product_id: 'bebida', quantity: 1, price: 20000 }),
    ];
    const resultado = calcularVentasPorMes(orders, items, productCategoryMap, categoriasExcluidas, {});
    expect(resultado.find(v => v.key === '2026-09')?.ventas).toBe(50000); // sin bebidas que restar en sept
    // La bebida de octubre no genera un mes "2026-10" en ventasMesMap (no hay pedido ese mes),
    // así que se descarta silenciosamente: no aparece ni infla ningún mes.
    expect(resultado.find(v => v.key === '2026-10')).toBeUndefined();
  });

  test('pan externo se suma al mes correspondiente', () => {
    const orders = [order({ created_at: '2026-09-15T15:00:00.000Z', total: 50000 })];
    const items = [item({ created_at: '2026-09-15T15:00:00.000Z', product_id: 'pan', quantity: 1, price: 50000 })];
    const resultado = calcularVentasPorMes(orders, items, productCategoryMap, categoriasExcluidas, { '2026-09': 10000 });
    expect(resultado.find(v => v.key === '2026-09')?.ventas).toBe(60000);
  });

  test('pedidos sin created_at válido se descartan', () => {
    const orders = [order({ created_at: '' }), order({ created_at: '2026-09-01T00:00:00.000Z', total: 1000 })];
    const resultado = calcularVentasPorMes(orders, [], productCategoryMap, categoriasExcluidas, {});
    expect(resultado).toHaveLength(1);
    expect(resultado[0].pedidos).toBe(1);
  });

  test('un pedido de último día de mes en Chile se agrupa en ese mes aunque su created_at UTC ya sea el mes siguiente', () => {
    // 2026-10-01T02:59:59.999Z = 2026-09-30 23:59:59.999 en Chile (UTC-3 en esa
    // fecha) — el caso real que se perdía: .slice(0,7) sobre el string UTC daba
    // "2026-10", pero el pedido es de septiembre.
    const orders = [
      order({ created_at: '2026-09-05T10:00:00.000Z', total: 100000 }),
      order({ created_at: '2026-10-01T02:59:59.999Z', total: 50000 }),
    ];
    const resultado = calcularVentasPorMes(orders, [], productCategoryMap, categoriasExcluidas, {});
    expect(resultado.find(v => v.key === '2026-09')?.ventas).toBe(150000);
    expect(resultado.find(v => v.key === '2026-09')?.pedidos).toBe(2);
    expect(resultado.find(v => v.key === '2026-10')).toBeUndefined();
  });
});

describe('fetchControlPan', () => {
  test('suma las 1200 filas de "salidas" sin perder las que exceden la página de 1000 de PostgREST', async () => {
    const salidas = Array.from({ length: 1200 }, (_, i) => ({
      local: 'CLINICA', kg: 1, deuda: 1000, fecha: '2026-09-15', id: i,
    }));
    vi.mocked(getControlPanClient).mockReturnValue(makeControlPanClientMock({ salidas, pagos: [], locales: [] }));

    const resultado = await fetchControlPan(new Date(2025, 10, 1), new Date(2026, 9, 31));

    expect(resultado?.kpi.totalDeudaGenerada).toBe(1200 * 1000);
    expect(resultado?.deudaPorMes['2026-09']).toBe(1200 * 1000);
  });

  test('suma los pagos de más de 1000 filas igual que las salidas', async () => {
    const pagos = Array.from({ length: 1500 }, (_, i) => ({ local: 'CLINICA', monto: 100, fecha: '2026-09-15', id: i }));
    vi.mocked(getControlPanClient).mockReturnValue(makeControlPanClientMock({ salidas: [], pagos, locales: [] }));

    const resultado = await fetchControlPan(new Date(2025, 10, 1), new Date(2026, 9, 31));

    expect(resultado?.kpi.totalPagado).toBe(1500 * 100);
  });
});

describe('calcularKpiVentas', () => {
  // Valores de control reales de Noviembre 2026 verificados en el navegador.
  const VENTAS_INTERNAS = 17_747_075;
  const PAN_EXTERNO = 516_680;

  test('totalVentas es solo la venta externa, nunca incluye la intercompañía', () => {
    const kpi = calcularKpiVentas(VENTAS_INTERNAS, PAN_EXTERNO);
    expect(kpi.totalVentas).toBe(PAN_EXTERNO);
  });

  test('volumenProducido es la suma de la venta interna y la externa', () => {
    const kpi = calcularKpiVentas(VENTAS_INTERNAS, PAN_EXTERNO);
    expect(kpi.volumenProducido).toBe(VENTAS_INTERNAS + PAN_EXTERNO);
  });

  test('ventasInternas se devuelve tal cual, sin mezclarse con los otros dos campos', () => {
    const kpi = calcularKpiVentas(VENTAS_INTERNAS, PAN_EXTERNO);
    expect(kpi.ventasInternas).toBe(VENTAS_INTERNAS);
    // Los tres son distintos entre sí: si alguien intercambia dos campos en la
    // respuesta del handler, al menos uno de estos asserts cae.
    expect(kpi.ventasInternas).not.toBe(kpi.totalVentas);
    expect(kpi.volumenProducido).not.toBe(kpi.totalVentas);
    expect(kpi.volumenProducido).not.toBe(kpi.ventasInternas);
  });

  test('sin pan externo la venta real del grupo es cero aunque se haya producido', () => {
    const kpi = calcularKpiVentas(VENTAS_INTERNAS, 0);
    expect(kpi.totalVentas).toBe(0);
    expect(kpi.volumenProducido).toBe(VENTAS_INTERNAS);
  });
});

describe('calcularRentabilidad', () => {
  test('se calcula sobre el volumen producido, no sobre la venta externa', () => {
    const { volumenProducido } = calcularKpiVentas(17_747_075, 516_680);
    // Gasto real de Noviembre 2026; sobre el volumen da ~38%, sobre la venta
    // externa daría un número absurdamente negativo.
    expect(calcularRentabilidad(volumenProducido, 11_315_023, 0)).toBe(38);
  });

  test('la merma entra como costo', () => {
    expect(calcularRentabilidad(1000, 400, 100)).toBe(50);
  });

  test('sin volumen producido la rentabilidad es cero, no NaN ni Infinity', () => {
    expect(calcularRentabilidad(0, 11_315_023, 0)).toBe(0);
  });
});

describe('calcularVentasExternasPorMes', () => {
  test('devuelve un punto por mes con pan externo, ordenado por mes', () => {
    const resultado = calcularVentasExternasPorMes({ '2026-09': 517000, '2026-08': 430000 });
    expect(resultado.map(v => v.key)).toEqual(['2026-08', '2026-09']);
    expect(resultado.map(v => v.ventas)).toEqual([430000, 517000]);
  });

  test('cada punto trae la etiqueta de mes legible', () => {
    const resultado = calcularVentasExternasPorMes({ '2026-09': 517000 });
    expect(resultado[0].mes).toEqual(expect.any(String));
    expect(resultado[0].mes.length).toBeGreaterThan(0);
  });

  test('sin pan externo no hay ventas', () => {
    expect(calcularVentasExternasPorMes({})).toEqual([]);
  });
});

describe('prorratearGastoProduccion', () => {
  test('reparte el gasto en la misma proporción en que se repartió lo producido', () => {
    // 10% de lo producido se vendió afuera → 10% del costo suma al grupo.
    const { suma, referencial } = prorratearGastoProduccion(1_000_000, 100_000, 1_000_000);
    expect(suma).toBe(100_000);
    expect(referencial).toBe(900_000);
  });

  test('las dos partes siempre reconstruyen el gasto original', () => {
    const { suma, referencial } = prorratearGastoProduccion(11_315_023, 516_680, 18_263_755);
    expect(suma + referencial).toBeCloseTo(11_315_023, 6);
    // Noviembre 2026: ~2,8% de la producción se vendió afuera
    expect(Math.round(suma)).toBe(320_101);
  });

  test('sin venta externa no suma nada: todo el costo ya lo pagó el local', () => {
    const { suma, referencial } = prorratearGastoProduccion(1_000_000, 0, 1_000_000);
    expect(suma).toBe(0);
    expect(referencial).toBe(1_000_000);
  });

  test('si todo se vendió afuera, todo el costo suma', () => {
    const { suma, referencial } = prorratearGastoProduccion(1_000_000, 500_000, 500_000);
    expect(suma).toBe(1_000_000);
    expect(referencial).toBe(0);
  });

  test('sin volumen producido deja todo referencial en vez de inventar un reparto', () => {
    // Período con facturas cargadas pero sin ventas: el criterio conservador
    // es no sumar nada al total del grupo.
    const { suma, referencial } = prorratearGastoProduccion(1_000_000, 0, 0);
    expect(suma).toBe(0);
    expect(referencial).toBe(1_000_000);
  });

  test('sin gasto no hay nada que repartir', () => {
    expect(prorratearGastoProduccion(0, 500_000, 1_000_000)).toEqual({ suma: 0, referencial: 0 });
  });

  test('una venta externa mayor al volumen no puede hacer que suma supere el gasto', () => {
    // Dato inconsistente (pan externo cargado sin su produccion): se acota a 1.
    const { suma, referencial } = prorratearGastoProduccion(1_000_000, 900_000, 500_000);
    expect(suma).toBe(1_000_000);
    expect(referencial).toBe(0);
  });
});
