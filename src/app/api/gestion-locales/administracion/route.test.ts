// @vitest-environment node
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { SessionUser } from '@/lib/auth';
import { signSession } from '@/lib/session';
import { SESSION_COOKIE } from '@/lib/session-cookies';

const read = vi.hoisted(() => vi.fn<(resource: string, query: URLSearchParams) => Promise<unknown[]>>());
vi.mock('server-only', () => ({}));
vi.mock('@/lib/gestion-locales/records-staging', () => ({
  RecordsStoreError: class extends Error {},
  openRecordsRelay: vi.fn(async (_session: string, resource: string) => ({
    readRows: (_path: string, query: URLSearchParams) => read(resource, query),
  })),
}));

const admin: SessionUser = { username: 'admin-prueba', role: 'admin' };
const local: SessionUser = { username: 'local-prueba', role: 'local', sucursal: 'Bilbao' };
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
beforeEach(() => {
  vi.stubEnv('SESSION_SECRET', 'secreto-de-pruebas-del-panel-administrativo');
  read.mockReset().mockResolvedValue([]);
});
afterEach(() => vi.unstubAllEnvs());

async function list(query = '', user: SessionUser | null = admin) {
  const req = new NextRequest('http://127.0.0.1:3100/api/gestion-locales/administracion' + query);
  if (user) req.cookies.set(SESSION_COOKIE, (await signSession(user))!);
  const { GET } = await import('./route');
  return GET(req);
}

test('exige sesión de administrador antes de tocar el relé', async () => {
  expect((await list('', null)).status).toBe(401);
  expect((await list('?vista=facturas', local)).status).toBe(403);
  expect(read).not.toHaveBeenCalled();
});

test('rechaza criterios ambiguos o ajenos a la vista', async () => {
  for (const query of [
    '?vista=por-revisar&pagina=2',
    '?vista=por-revisar&modulo=traspasos',
    '?vista=por-revisar&cursor=inv%C3%A1lido',
    '?vista=por-revisar&cursor=0000-01-01T00%3A00%3A00.000000Z%7Cfacturas%7C00000000-0000-4000-8000-000000000001',
    '?vista=por-revisar&desde=0001-01-01',
    '?vista=por-revisar&hasta=9999-12-31',
    '?vista=merma&estado=confirmado',
    '?vista=traspasos&destino=inexistente',
    '?vista=traspasos&origen=bilbao&origen=pt',
    '?vista=cierre-caja&desde=2026-12-20&hasta=2026-12-02',
    '?vista=cierre-caja&proveedor=Pan',
  ]) expect((await list(query)).status).toBe(400);
  expect(read).not.toHaveBeenCalled();
});

test('manda los filtros de las cuatro tablas al servidor antes de paginar', async () => {
  expect((await list('?vista=facturas&sucursal=bilbao&desde=2026-12-01&campoFecha=ingreso&numero=F-00&monto=12000&proveedor=Molino&estado=registrada')).status).toBe(200);
  expect(read.mock.lastCall?.[0]).toBe('/facturas');
  expect(Object.fromEntries(read.mock.lastCall![1])).toMatchObject({
    branch: 'eq.bilbao', fecha: 'gte.2026-12-01', numero_factura: 'imatch.F-00', total_factura: 'eq.12000',
    proveedor: 'imatch.Molino', estado: 'eq.registrada',
  });
  expect((await list('?vista=cierre-caja&desde=2026-12-01&hasta=2026-12-10&estado=anulada&pagina=2')).status).toBe(200);
  expect(read.mock.lastCall?.[0]).toBe('/cierres');
  expect(read.mock.lastCall?.[1].getAll('fecha')).toEqual(['gte.2026-12-01', 'lte.2026-12-10']);
  expect(Number(read.mock.lastCall?.[1].get('offset'))).toBeGreaterThan(0);
  expect((await list('?vista=merma&tipo=Pan&producto=Integral%20(Sur)&sucursal=pt')).status).toBe(200);
  expect(read.mock.lastCall?.[0]).toBe('/mermas');
  expect(Object.fromEntries(read.mock.lastCall![1])).toMatchObject({
    branch: 'eq.pt', tipo: 'imatch.Pan', producto: String.raw`imatch.Integral \(Sur\)`,
  });
  expect((await list('?vista=traspasos&sucursal=pv&origen=pt&destino=pv&estado=pendiente&hasta=2026-12-12')).status).toBe(200);
  expect(read.mock.lastCall?.[0]).toBe('/traspasos');
  expect(Object.fromEntries(read.mock.lastCall![1])).toMatchObject({
    or: '(origen.eq.pv,destino.eq.pv)', origen: 'eq.pt', destino: 'eq.pv', estado: 'eq.pendiente',
    fecha_imputacion: 'lte.2026-12-12',
  });
});

test('encuentra folios con los mismos signos y espacios aceptados por el formulario', async () => {
  const query = new URLSearchParams({ vista: 'facturas', numero: 'F_01 435.*' });
  expect((await list('?' + query)).status).toBe(200);
  expect(read.mock.lastCall?.[1].get('numero_factura')).toBe(String.raw`imatch.F_01 435\.\*`);
});

test('combina las solicitudes abiertas por instante y recupera su motivo auditado', async () => {
  const earlier = '2026-12-14T14:00:00.000123+00:00';
  const later = '2026-12-14T14:00:00.000384+00:00';
  read.mockImplementation(async (resource) => {
    if (resource === '/facturas') return [{ id: id(1), actualizadoEn: later, solicitud: 'anulacion' }];
    if (resource === '/cierres') return [{ id: id(2), actualizadoEn: earlier, solicitud: 'correccion' }];
    if (resource === '/mermas') return [{ id: id(3), actualizadoEn: later, solicitud: 'correccion' }];
    if (resource === '/historial') return [{
      modulo: 'cierre-caja', registroId: id(2), solicitadoEn: earlier, motivo: 'Cuadratura', solicitadoPor: 'local-prueba',
    }];
    return [];
  });
  const res = await list('?sucursal=bilbao&desde=2026-12-14&hasta=2026-12-14');
  expect(res.status).toBe(200);
  const body = await res.json();
  expect(body.registros.map((entry: { modulo: string }) => entry.modulo)).toEqual(['cierre-caja', 'facturas', 'merma']);
  expect(body.registros[0]).toMatchObject({ motivo: 'Cuadratura', solicitadoPor: 'local-prueba' });
  expect(read.mock.calls.some(([resource]) => resource === '/traspasos')).toBe(false);
  expect(Object.fromEntries(read.mock.calls[0][1])).toMatchObject({
    branch: 'eq.bilbao', solicitud: 'not.is.null', order: 'updated_at.asc,id.asc',
  });
  expect(read.mock.calls[0][1].getAll('updated_at')).toEqual([
    'gte.2026-12-14T03:00:00.000Z', 'lt.2026-12-15T03:00:00.000Z',
  ]);
  expect(read.mock.lastCall?.[1].get('or')).toContain(`registro_id.eq.${id(2)}`);
});

test('la bandeja pagina globalmente por cursor y no por página de cada módulo', async () => {
  const date = '2026-12-14T14:00:00.123456+00:00';
  read.mockImplementation(async (resource, query) => resource === '/facturas'
    ? Array.from({ length: Number(query.get('limit')) }, (_, index) => ({
      id: id(index + 1), actualizadoEn: date, solicitud: 'correccion',
    }))
    : []);
  const body = await (await list()).json();
  expect(body.hayMas).toBe(true);
  expect(body.siguiente).toContain(id(body.registros.length));
  read.mockClear().mockResolvedValue([]);
  expect((await list('?' + new URLSearchParams({ cursor: body.siguiente }))).status).toBe(200);
  const queries = new Map(read.mock.calls);
  expect(queries.get('/facturas')?.get('or')).toContain(`id.gt.${id(body.registros.length)}`);
  expect(queries.get('/cierres')?.get('updated_at')).toBe('gt.2026-12-14T14:00:00.123456Z');
  expect(queries.get('/mermas')?.get('updated_at')).toBe('gte.2026-12-14T14:00:00.123456Z');
});

test('filtra facturas por consolidación bancaria y por número de cheque', async () => {
  expect((await list('?vista=facturas&consolidacion=si&cheque=0042')).status).toBe(200);
  expect(Object.fromEntries(read.mock.lastCall![1])).toMatchObject({
    consolidada_en: 'not.is.null', numero_cheque: 'imatch.0042',
  });
  expect(read.mock.lastCall![1].get('select')).toContain('consolidadaEn:consolidada_en');
  expect((await list('?vista=facturas&consolidacion=no')).status).toBe(200);
  expect(read.mock.lastCall![1].get('consolidada_en')).toBe('is.null');
  read.mockClear();
  for (const query of ['?vista=facturas&consolidacion=talvez', '?vista=merma&consolidacion=si', '?vista=merma&cheque=1']) {
    expect((await list(query)).status).toBe(400);
  }
  expect(read).not.toHaveBeenCalled();
});
