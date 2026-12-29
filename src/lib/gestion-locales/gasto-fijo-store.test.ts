// @vitest-environment node
import { beforeEach, expect, test, vi } from 'vitest';
import { GASTO_FIJO_COLUMNS } from './gasto-fijo-contract';
import type { GastoFijoFiltros } from './gasto-fijo-input';
import { openGastoFijoStore, readGastosFijosRegistrados } from './gasto-fijo-store';
import { openRecordsRelay } from './records-staging';

vi.mock('server-only', () => ({}));
const relay = vi.hoisted(() => ({ call: vi.fn(), readRows: vi.fn() }));
vi.mock('./records-staging', () => ({
  openRecordsRelay: vi.fn(async () => relay),
  RecordsStoreError: class extends Error {},
}));

const sinFiltros: GastoFijoFiltros = { destino: null, desde: null, hasta: null, categoria: null, pagina: 1 };

beforeEach(() => {
  vi.clearAllMocks();
  relay.readRows.mockResolvedValue([]);
});

/** Ruta y parámetros de la consulta número `n`. */
function consulta(n = 0) {
  const [path, query] = relay.readRows.mock.calls[n] as [string, URLSearchParams];
  return { path, query: Object.fromEntries(query) };
}

test('el resumen manda solo los parámetros con valor', async () => {
  const store = await openGastoFijoStore('sesion');
  await store.resumen(sinFiltros);
  expect(consulta(0)).toEqual({ path: '/resumen', query: {} });
  await store.resumen({ ...sinFiltros, destino: 'pv', hasta: { anio: 2026, mes: 4 } });
  expect(consulta(1).query).toEqual({ p_destino: 'pv', p_hasta: '2026-04-01' });
  await store.resumen({ ...sinFiltros, desde: { anio: 2026, mes: 1 }, categoria: 'IVA 19%' });
  expect(consulta(2).query).toEqual({ p_desde: '2026-01-01', p_categoria: 'IVA 19%' });
});

test('el listado arma los filtros de destino, período y categoría', async () => {
  const store = await openGastoFijoStore('sesion');
  const base = { select: GASTO_FIJO_COLUMNS, order: 'periodo.desc,destino.asc,categoria.asc,id.asc', limit: '51', offset: '0' };
  await store.list(sinFiltros);
  expect(consulta(0)).toEqual({ path: '', query: base });
  await store.list({ destino: 'pv', desde: { anio: 2026, mes: 1 }, hasta: { anio: 2026, mes: 4 }, categoria: 'ENEL', pagina: 2 });
  expect(consulta(1).query).toEqual({
    ...base, offset: '50', destino: 'eq.pv', and: '(periodo.gte.2026-01-01,periodo.lte.2026-04-01)', categoria: 'ilike.ENEL',
  });
  await store.list({ ...sinFiltros, desde: { anio: 2026, mes: 2 } });
  expect(consulta(2).query.periodo).toBe('gte.2026-02-01');
  await store.list({ ...sinFiltros, hasta: { anio: 2026, mes: 3 } });
  expect(consulta(3).query.periodo).toBe('lte.2026-03-01');
});

test('los comodines de la categoría se buscan como texto, igual que en el total', async () => {
  const store = await openGastoFijoStore('sesion');
  const patron = async (categoria: string) => {
    relay.readRows.mockClear();
    await store.list({ ...sinFiltros, categoria });
    return consulta().query.categoria;
  };
  expect(await patron('IVA 19%')).toBe('ilike.IVA 19\\%');
  expect(await patron('A_B\\')).toBe('ilike.A\\_B\\\\');
  // PostgREST convierte * en %: se cambia por el comodín de un solo carácter.
  expect(await patron('PAN*QUESO')).toBe('ilike.PAN_QUESO');
});

test('la lectura de informes usa un select fijo y pagina hasta una página vacía', async () => {
  const fila = { destino: 'pv', categoria: 'ENEL', monto: 1 };
  relay.readRows
    .mockResolvedValueOnce(Array(1000).fill(fila))
    .mockResolvedValueOnce(Array(1000).fill(fila))
    .mockResolvedValueOnce([fila]);  // el beforeEach deja vacías las siguientes
  const filas = await readGastosFijosRegistrados({ anio: 2026, mes: 1 }, { anio: 2026, mes: 4 });
  expect(filas).toHaveLength(2001);
  expect(openRecordsRelay).toHaveBeenCalledWith(undefined, '/gastos-fijos', 'gasto-fijo-lectura');
  expect(relay.readRows).toHaveBeenCalledTimes(4);
  [0, 1000, 2000, 2001].forEach((offset, n) => expect(consulta(n)).toEqual({ path: '', query: {
    select: 'destino,categoria,monto', estado: 'eq.registrado',
    and: '(periodo.gte.2026-01-01,periodo.lte.2026-04-01)', order: 'id.asc', limit: '1000', offset: String(offset),
  } }));
  expect(relay.call).not.toHaveBeenCalled();
});

test('con un max_rows menor que el límite no cuenta de menos', async () => {
  const fila = { destino: 'pv', categoria: 'ENEL', monto: 1 };
  relay.readRows
    .mockResolvedValueOnce(Array(500).fill(fila))
    .mockResolvedValueOnce(Array(200).fill(fila));
  expect(await readGastosFijosRegistrados({ anio: 2026, mes: 1 }, { anio: 2026, mes: 4 })).toHaveLength(700);
  expect([0, 1, 2].map((n) => consulta(n).query.offset)).toEqual(['0', '500', '700']);
});
