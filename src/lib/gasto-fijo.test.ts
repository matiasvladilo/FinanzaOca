// src/lib/gasto-fijo.test.ts
// @vitest-environment node
import { afterEach, expect, test, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const sheets = vi.hoisted(() => ({ readSheet: vi.fn() }));
vi.mock('@/lib/google-sheets', () => sheets);
const store = vi.hoisted(() => ({ readGastosFijosRegistrados: vi.fn() }));
vi.mock('@/lib/gestion-locales/gasto-fijo-store', () => store);

const encabezado = ['LOCAL', 'CATEGORIA', 'MONTO', 'MES', 'AÑO'];
const hojas: Record<string, string[][]> = {
  LAREINA: [encabezado, ['LAREINA', 'ARRIENDO', '$1.208.100', '3', '2026'], ['LAREINA', 'SUELDOS', '$3.282.000', '3', '2026'], ['LAREINA', 'ARRIENDO', '$1.209.000', '5', '2026']],
  PV: [encabezado, ['PV', 'ENEL', '$100', '3', '2026']],
  PT: [encabezado], BILBAO: [encabezado], PRODUCCION: [encabezado],
  GASTOINDIRECTO: [encabezado, ['GASTO INDIRECTO', 'ELECTRICO', '$129.290', '4', '2026'], ['GASTO INDIRECTO', 'ELECTRICO', '$57.200', '4', '2026']],
};
const filasSupabase = [
  { destino: 'la-reina', categoria: 'ARRIENDO', monto: 1208100 },
  { destino: 'la-reina', categoria: 'SUELDOS', monto: 3282000 },
  { destino: 'pv', categoria: 'ENEL', monto: 100 },
  { destino: 'indirecto', categoria: 'ELECTRICO', monto: 129290 },
  { destino: 'indirecto', categoria: 'ELECTRICO', monto: 57200 },
];

afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); vi.clearAllMocks(); });

async function cargar(fuente: 'sheets' | 'supabase') {
  vi.stubEnv('SHEET_GASTO_FIJO_ID', 'hoja-de-prueba');
  vi.stubEnv('GASTO_FIJO_FUENTE', fuente);
  sheets.readSheet.mockImplementation(async (_id: string, rango: string) => hojas[rango.split('!')[0]] ?? []);
  store.readGastosFijosRegistrados.mockResolvedValue(filasSupabase);
  const mod = await import('./gasto-fijo');
  return {
    fijo: await mod.fetchGastoFijoForReport('2026-03-01', '2026-04-30'),
    indirecto: await mod.fetchGastoIndirectoForReport('2026-03-01', '2026-04-30'),
  };
}

test('las dos fuentes devuelven exactamente lo mismo para los mismos datos', async () => {
  const desdeSheets = await cargar('sheets');
  const desdeSupabase = await cargar('supabase');
  expect(desdeSupabase).toEqual(desdeSheets);
  expect(desdeSheets.fijo).toEqual({
    porLocal: [
      { local: 'La Reina', total: 4490100, categorias: [{ categoria: 'SUELDOS', monto: 3282000 }, { categoria: 'ARRIENDO', monto: 1208100 }] },
      { local: 'PV', total: 100, categorias: [{ categoria: 'ENEL', monto: 100 }] },
    ],
    totalGeneral: 4490200,
  });
  expect(desdeSheets.indirecto).toEqual({ categorias: [{ categoria: 'ELECTRICO', monto: 186490 }], total: 186490 });
  expect(store.readGastosFijosRegistrados).toHaveBeenCalledWith({ anio: 2026, mes: 3 }, { anio: 2026, mes: 4 });
});

test('sin GASTO_FIJO_FUENTE se lee la planilla', async () => {
  vi.stubEnv('SHEET_GASTO_FIJO_ID', 'hoja-de-prueba');
  sheets.readSheet.mockImplementation(async (_id: string, rango: string) => hojas[rango.split('!')[0]] ?? []);
  const mod = await import('./gasto-fijo');
  await mod.fetchGastoFijoForReport('2026-03-01', '2026-03-31');
  expect(sheets.readSheet).toHaveBeenCalled();
  expect(store.readGastosFijosRegistrados).not.toHaveBeenCalled();
});

test('con la planilla, cada informe lee solo sus pestañas (no duplica la cuota de Sheets)', async () => {
  vi.stubEnv('SHEET_GASTO_FIJO_ID', 'hoja-de-prueba');
  sheets.readSheet.mockResolvedValue([]);
  const mod = await import('./gasto-fijo');
  await mod.fetchGastoFijoForReport('2026-03-01', '2026-03-31');
  expect(sheets.readSheet.mock.calls.map(([, rango]) => rango)).toEqual(
    ['LAREINA!A1:ZZ', 'PV!A1:ZZ', 'PT!A1:ZZ', 'BILBAO!A1:ZZ', 'PRODUCCION!A1:ZZ'],
  );
  sheets.readSheet.mockClear();
  await mod.fetchGastoIndirectoForReport('2026-03-01', '2026-03-31');
  expect(sheets.readSheet.mock.calls.map(([, rango]) => rango)).toEqual(['GASTOINDIRECTO!A1:ZZ']);
});
