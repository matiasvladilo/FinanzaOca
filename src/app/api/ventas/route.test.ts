// @vitest-environment node
import { NextRequest } from 'next/server';
import { afterEach, describe, expect, test, vi } from 'vitest';

// route.ts importa '@/lib/google-sheets', que hace `import 'server-only'` —
// ese paquete tira siempre bajo vitest (no hay bundler de Next.js que lo
// resuelva a la variante no-op). Se mockea acá, igual que
// src/app/api/asistente/chat/route.test.ts mockea sus propias dependencias
// de servidor, para poder importar `agregarGastos`/`RegistroFactura` de
// route.ts sin ejecutar código real de Google Sheets.
vi.mock('@/lib/google-sheets', () => ({
  readSheet: vi.fn(),
  getLocalesConfig: vi.fn(() => []),
}));
vi.mock('@/lib/gestion-locales/analysis-store', () => ({ loadAnalysisRows: vi.fn() }));
vi.mock('@/lib/data/cache', () => ({ withCacheSWR: (_key: string, loader: () => Promise<unknown>) => loader() }));

import { loadAnalysisRows } from '@/lib/gestion-locales/analysis-store';
import { signSession } from '@/lib/session';
import { SESSION_COOKIE } from '@/lib/session-cookies';
import { GET } from './route';
import { agregarGastos, type RegistroFactura } from './handler';

function factura(overrides: Partial<RegistroFactura>): RegistroFactura {
  return {
    id: 1, sucursal: 'PV', tipo: 'GASTO', subtipo: '',
    proveedor: 'Proveedor Test', medioPago: 'Transferencia',
    monto: 1000, fecha: '2026-09-01', mes: 9, anio: 2026,
    ...overrides,
  };
}

describe('agregarGastos', () => {
  test('suma totalGastos sobre el array recibido, sea GASTO o INGRESO', () => {
    const gastos = [
      factura({ monto: 1000, tipo: 'GASTO' }),
      factura({ monto: 500, tipo: 'INGRESO' }),
    ];
    const r = agregarGastos(gastos, 2026);
    expect(r.kpi.totalGastos).toBe(1500); // GASTO+INGRESO: ver agregarGastos en handler.ts
    expect(r.kpi.totalTransacciones).toBe(2);
  });

  test('hastaHoy excluye fechas futuras y finDeMes las incluye — mismo helper, arrays distintos', () => {
    const hoyISO = '2026-09-15';
    const todas = [
      factura({ monto: 1000, fecha: '2026-09-01', mes: 9, anio: 2026 }),
      factura({ monto: 2000, fecha: '2026-09-28', mes: 9, anio: 2026 }), // futuro respecto a hoyISO
    ];
    const hastaHoy = agregarGastos(todas.filter(r => r.fecha <= hoyISO), 2026);
    const finDeMes = agregarGastos(todas, 2026);
    expect(hastaHoy.kpi.totalGastos).toBe(1000);
    expect(finDeMes.kpi.totalGastos).toBe(3000);
    // El conteo acompaña al monto: contar una factura que no se suma deja la
    // tarjeta diciendo "2 transacciones" sobre un total de una sola.
    expect(hastaHoy.kpi.totalTransacciones).toBe(1);
    expect(finDeMes.kpi.totalTransacciones).toBe(2);
  });

  test('sin fechas futuras, ambas vistas coinciden (mes cerrado)', () => {
    const hoyISO = '2026-09-30';
    const todas = [
      factura({ monto: 1000, fecha: '2026-08-05', mes: 8, anio: 2026 }),
      factura({ monto: 2000, fecha: '2026-08-20', mes: 8, anio: 2026 }),
    ];
    const hastaHoy = agregarGastos(todas.filter(r => r.fecha <= hoyISO), 2026);
    const finDeMes = agregarGastos(todas, 2026);
    expect(hastaHoy.kpi.totalGastos).toBe(finDeMes.kpi.totalGastos);
    expect(hastaHoy.gastosPorMes).toEqual(finDeMes.gastosPorMes);
  });

  test('gastosPorMes y porSucursal se calculan sobre el array recibido', () => {
    const gastos = [
      factura({ sucursal: 'PV', monto: 100, mes: 9, anio: 2026 }),
      factura({ sucursal: 'Bilbao', monto: 200, mes: 9, anio: 2026 }),
    ];
    const r = agregarGastos(gastos, 2026);
    expect(r.gastosPorMes['2026-09']).toBe(300);
    expect(r.porSucursal['PV'].gastos).toBe(100);
    expect(r.porSucursal['Bilbao'].gastos).toBe(200);
  });

  test('descarta años absurdos de gastosPorMes (typeo de fecha)', () => {
    const gastos = [factura({ monto: 999, mes: 1, anio: 2099 })];
    const r = agregarGastos(gastos, 2026);
    expect(r.gastosPorMes['2099-01']).toBeUndefined();
    expect(r.gastosPorMesSucursal['PV']?.['2099-01']).toBeUndefined();
  });

  // En diciembre se cargan facturas que vencen en enero del año siguiente. Son
  // el caso normal del negocio (facturas a 30-60 días), no un typeo: tienen que
  // aparecer en gastosPorMes, porque de ahí sale la lista de meses elegibles
  // del selector de período en /ventas.
  test('conserva el año siguiente en gastosPorMes (vencimientos de enero)', () => {
    const gastos = [
      factura({ monto: 1000, fecha: '2026-12-05', mes: 12, anio: 2026 }),
      factura({ monto: 2000, fecha: '2027-01-09', mes: 1,  anio: 2027 }),
    ];
    const r = agregarGastos(gastos, 2026);
    expect(r.gastosPorMes['2026-12']).toBe(1000);
    expect(r.gastosPorMes['2027-01']).toBe(2000);
    expect(r.gastosPorMesSucursal['PV']['2027-01']).toBe(2000);
    expect(r.chartData.map(c => c.gastos)).toEqual([1000, 2000]);
  });
});

afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });

async function previewRequest(role: 'admin' | 'local', sucursal?: string) {
  const req = new NextRequest('http://127.0.0.1:3100/api/ventas');
  req.cookies.set(SESSION_COOKIE, (await signSession({ role, sucursal, username: 'usuario-prueba' }))!);
  return req;
}

function analysisEnvironment(nodeEnv = 'development') {
  vi.stubEnv('NODE_ENV', nodeEnv);
  vi.stubEnv('SESSION_SECRET', 'secreto-exclusivo-para-pruebas-ventas');
  vi.stubEnv('GESTION_LOCALES_ENV', 'local-isolated');
  vi.stubEnv('GESTION_LOCALES_STAGING_RELAY', '1');
  vi.stubEnv('GESTION_LOCALES_ANALISIS_FICTICIO', '1');
  vi.stubEnv('GESTION_LOCALES_CORTE_GASTOS', '{"la-reina":"2026-09-01","bilbao":"2026-09-03"}');
  const origin = { id: 'factura-1', branch: 'la-reina', fecha_emision: '2026-09-04', tipo: 'GASTO',
    total_factura: 1000000, proveedor: 'Factura de La Reina', medio_pago: 'Cheque', subtipo: 'Factura' } as const;
  vi.mocked(loadAnalysisRows).mockResolvedValue({
    invoices: [origin, { ...origin, id: 'factura-2', branch: 'bilbao', total_factura: 300000, proveedor: 'Factura de Bilbao' },
      { ...origin, id: 'ingreso', tipo: 'INGRESO', total_factura: 10000 },
      { ...origin, id: 'future', fecha_emision: '2099-11-22', total_factura: 1000 }],
    transfers: [{ id: 'movimiento', origen: 'la-reina', destino: 'bilbao', fecha_imputacion: '2026-09-04', monto: 400000, factura_id: 'factura-1' }],
  });
}

test('el tablero recibe gastos ajustados diarios y mensuales y conserva facturas, pagos y fecha de corte', async () => {
  analysisEnvironment();
  const res = await GET(await previewRequest('admin'));
  expect(res.status).toBe(200);
  const data = await res.json();
  expect(data.gastosPorMes['2026-08']).toBe(370000);
  // La factura de tipo INGRESO (10.000, La Reina) suma como gasto igual que
  // cualquier otra: toda factura es un gasto y el lado inverso se representa
  // con un traspaso. Una fila equivalente de la planilla ya se contaba así.
  expect(data.gastosPorMes['2026-09']).toBe(1310000);
  expect(data.gastosPorMesSucursal['La Reina']['2026-09']).toBe(610000);
  expect(data.finDeMes.gastosPorMesSucursal.Bilbao['2026-09']).toBe(700000);
  expect(data.porMedioPago.Cheque).toBe(1680000);
  expect(data.registrosDiariosGastos.filter((row: { origenDatos: string }) => row.origenDatos === 'traspaso'))
    .toMatchObject([{ monto: 400000, proveedor: '' }, { monto: -400000, proveedor: '' }]);
  expect(data.registrosDiariosGastos.some((row: { monto: number }) => row.monto === 10000)).toBe(true);
  expect(data.ultimosRegistros.every((row: { origenDatos: string }) => row.origenDatos !== 'traspaso')).toBe(true);
  expect(data.kpi.totalGastos).toBe(1680000);
  expect(data.finDeMes.kpi.totalGastos).toBe(1681000);
});

test('la transición restringe la respuesta y la consulta a la sucursal de la sesión', async () => {
  analysisEnvironment();
  const req = await previewRequest('local', 'Bilbao');
  const res = await GET(req);
  expect(res.status).toBe(200);
  expect(loadAnalysisRows).toHaveBeenCalledWith(req.cookies.get(SESSION_COOKIE)?.value, 'bilbao', '2026-09-03');
  const body = await res.json();
  expect(Object.keys(body.gastosPorMesSucursal)).toEqual(['Bilbao']);
  expect(body.gastosPorMes['2026-09']).toBe(700000);
  expect(body.registrosDiariosGastos.every((row: { sucursal: string }) => row.sucursal === 'Bilbao')).toBe(true);
  expect(res.headers.get('Cache-Control')).toBe('private, no-store');
});

test('mantiene el flujo histórico fuera de la vista aislada y reporta fallas al activarla', async () => {
  analysisEnvironment('production');
  expect(await (await GET(await previewRequest('admin'))).json()).toEqual({ ok: true, registros: [], kpi: null, chartData: [] });
  expect(loadAnalysisRows).not.toHaveBeenCalled();

  vi.stubEnv('NODE_ENV', 'development');
  vi.mocked(loadAnalysisRows).mockRejectedValueOnce(new Error('private payload'));
  const failure = await GET(await previewRequest('admin'));
  expect(failure.status).toBe(503);
  expect(await failure.json()).toEqual({ ok: false, gastosEnTransicion: 'error', error: 'No se pudieron cargar los gastos de la transición.' });
});

test('un proveedor con nombre de clave heredada mantiene su importe numérico en el ranking', async () => {
  analysisEnvironment();
  vi.mocked(loadAnalysisRows).mockResolvedValueOnce({
    invoices: [{
      id: 'factura-nombre', branch: 'bilbao', fecha_emision: '2026-09-04', tipo: 'GASTO',
      total_factura: 310000, proveedor: 'Constructor', medio_pago: 'Transferencia', subtipo: 'Factura',
    }],
    transfers: [],
  });
  const data = await (await GET(await previewRequest('admin'))).json();
  expect(data.topProveedores).toContainEqual({ nombre: 'Constructor', monto: 310000 });
});

describe('conteo de transacciones', () => {
  test('no cuenta los ajustes de traspaso, que no son facturas', () => {
    const r = agregarGastos([
      factura({ monto: 1000 }),
      { ...factura({ monto: 500 }), origenDatos: 'traspaso' as const },
    ], 2026);
    expect(r.kpi.totalGastos).toBe(1500);
    expect(r.kpi.totalTransacciones).toBe(1);
  });
});
