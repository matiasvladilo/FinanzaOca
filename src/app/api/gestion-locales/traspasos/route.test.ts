// @vitest-environment node
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { SessionUser } from '@/lib/auth';
import { signSession } from '@/lib/session';
import { SESSION_COOKIE } from '@/lib/session-cookies';
import { GET, PATCH, POST } from './route';

vi.mock('server-only', () => ({}));

const operations = vi.hoisted(() => ({
  list: vi.fn(), get: vi.fn(), insert: vi.fn(), applyAction: vi.fn(), events: vi.fn(), invoiceOptions: vi.fn(),
  adjustments: vi.fn(), linkedInvoice: vi.fn(),
}));
vi.mock('@/lib/gestion-locales/transfer-store', () => ({
  openTransferStore: vi.fn(() => operations),
}));

const bilbao: SessionUser = { username: 'bilbao-prueba', role: 'local', sucursal: 'Bilbao' };
const reina: SessionUser = { username: 'reina-prueba', role: 'local', sucursal: 'La Reina' };
const admin: SessionUser = { username: 'admin-prueba', role: 'admin' };
const id = '772e9fe5-2548-41e1-80c4-5c700748d84a';
const transfer = { id, origen: 'bilbao', destino: 'la-reina', estado: 'pendiente', revision: 1 };
const draft = {
  requestId: id, tipo: 'interno', origen: 'bilbao', destino: 'la-reina',
  monto: 400_000, fechaImputacion: '2026-11-30', observacion: 'Reasignación',
};
const action = { traspasoId: id, revision: 1, accion: 'confirmar', motivo: 'Validación' };

beforeEach(() => {
  vi.stubEnv('SESSION_SECRET', 'secreto-exclusivo-para-pruebas-traspasos');
  vi.resetAllMocks();
  operations.list.mockResolvedValue([]);
  operations.events.mockResolvedValue([{ id }]);
  operations.get.mockResolvedValue(transfer);
  operations.insert.mockResolvedValue(id);
  operations.invoiceOptions.mockResolvedValue([]);
  operations.adjustments.mockResolvedValue([
    { sucursal: 'bilbao', recibidos: '0', enviados: '400000' },
    { sucursal: 'la-reina', recibidos: '400000', enviados: '0' },
  ]);
});
afterEach(() => vi.unstubAllEnvs());

async function request(user?: SessionUser, method = 'GET', query = '', body?: object) {
  const req = new NextRequest('http://127.0.0.1:3100/api/gestion-locales/traspasos' + query, {
    method, ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
  });
  if (user) req.cookies.set(SESSION_COOKIE, (await signSession(user))!);
  return req;
}

test('protege el listado y las facturas elegibles con el alcance de la sesión', async () => {
  expect((await GET(await request())).status).toBe(401);
  expect((await GET(await request(bilbao, 'GET', '?sucursal=la-reina'))).status).toBe(403);
  expect((await GET(await request(bilbao, 'GET', '?pagina=2'))).status).toBe(200);
  expect(operations.list).toHaveBeenCalledWith('bilbao', 2);
  expect((await GET(await request(bilbao, 'GET', '?facturasOrigen=la-reina'))).status).toBe(403);
  expect((await GET(await request(admin, 'GET', '?facturasOrigen=la-reina'))).status).toBe(200);
  expect(operations.invoiceOptions).toHaveBeenCalledWith('la-reina', 1, null);
});

test('busca facturas elegibles del origen por folio y conserva los ceros iniciales', async () => {
  expect((await GET(await request(bilbao, 'GET', '?facturasOrigen=bilbao&numero=0008&pagina=2'))).status).toBe(200);
  expect(operations.invoiceOptions).toHaveBeenCalledWith('bilbao', 2, expect.objectContaining({ numero: '0008' }));
  expect((await GET(await request(bilbao, 'GET', '?facturasOrigen=bilbao&numero=%2A'))).status).toBe(400);
  expect(operations.invoiceOptions).toHaveBeenCalledTimes(1);
});

test('Por aceptar se limita a solicitudes para la sucursal de la sesión', async () => {
  operations.list.mockResolvedValueOnce([transfer]);
  const response = await GET(await request(reina, 'GET', '?porAceptar=1&pagina=2'));
  expect(await response.json()).toEqual({ traspasos: [transfer] });
  expect(operations.list).toHaveBeenCalledWith('la-reina', 2, true);
  for (const [user, query, status] of [
    [reina, '?porAceptar=1&sucursal=bilbao', 403],
    [admin, '?porAceptar=1', 403],
    [reina, '?porAceptar=0', 400],
    [reina, '?porAceptar=1&ajustesMes=2026-11', 400],
  ] as const) {
    expect((await GET(await request(user, 'GET', query))).status).toBe(status);
  }
  expect(operations.list).toHaveBeenCalledTimes(1);
});

test('solo el origen registra el traspaso con un destino distinto y requisitos por tipo', async () => {
  expect((await POST(await request(reina, 'POST', '', draft))).status).toBe(403);
  for (const invalid of [{ destino: 'bilbao' }, { observacion: ' ' }, { monto: 10.5 }, { tipo: 'factura' }, { facturaId: id }]) {
    expect((await POST(await request(bilbao, 'POST', '', { ...draft, ...invalid }))).status).toBe(400);
  }
  expect(operations.insert).not.toHaveBeenCalled();
  const result = await POST(await request(bilbao, 'POST', '', { ...draft, rol: 'admin', creadoPor: 'ajeno' }));
  expect(result.status).toBe(201);
  expect(operations.insert).toHaveBeenCalledWith({ ...draft, facturaId: null });
});

test('solo el receptor confirma, incluso ante una solicitud del administrador', async () => {
  expect((await PATCH(await request(bilbao, 'PATCH', '', action))).status).toBe(403);
  expect((await PATCH(await request(admin, 'PATCH', '', action))).status).toBe(403);
  expect((await PATCH(await request(reina, 'PATCH', '', { ...action, autorizarPeriodo: true }))).status).toBe(403);
  expect(operations.applyAction).not.toHaveBeenCalled();
  expect((await PATCH(await request(reina, 'PATCH', '', action))).status).toBe(200);
  expect(operations.get).toHaveBeenCalledWith(id, 'la-reina');
  expect(operations.applyAction).toHaveBeenCalledWith(id, 1, 'confirmar', 'Validación', false);
});

test('un identificador ajeno no concede acceso al historial ni habilita mutaciones', async () => {
  operations.events.mockResolvedValue([]);
  expect((await GET(await request(reina, 'GET', '?traspaso=' + id))).status).toBe(404);
  expect(operations.events).toHaveBeenCalledWith(id, 'la-reina', 1);
  operations.get.mockResolvedValue(null);
  expect((await PATCH(await request(reina, 'PATCH', '', action))).status).toBe(404);
  expect(operations.applyAction).not.toHaveBeenCalled();
});

test('consulta el resumen de factura por el traspaso y responde 404 cuando queda fuera de alcance', async () => {
  const factura = { numeroFactura: '0008', proveedor: 'Proveedor de origen', fechaEmision: '2026-11-30', totalFactura: 500_000 };
  operations.linkedInvoice.mockResolvedValueOnce(factura).mockResolvedValueOnce(null);
  const query = '?facturaDe=' + id;
  expect(await (await GET(await request(reina, 'GET', query))).json()).toEqual({ facturaVinculada: [factura] });
  expect(operations.linkedInvoice).toHaveBeenCalledWith(id);
  expect((await GET(await request(reina, 'GET', query))).status).toBe(404);
  expect((await GET(await request(reina, 'GET', query + '&facturasOrigen=la-reina'))).status).toBe(400);
  expect(operations.linkedInvoice).toHaveBeenCalledTimes(2);
});

test('resume ajustes por mes de imputación sin pérdida de precisión ni acceso ajeno', async () => {
  expect((await GET(await request(bilbao, 'GET', '?ajustesMes=2026-11&sucursal=la-reina'))).status).toBe(403);
  expect((await GET(await request(admin, 'GET', '?ajustesMes=2026-13'))).status).toBe(400);
  expect(operations.adjustments).not.toHaveBeenCalled();
  const result = await (await GET(await request(admin, 'GET', '?ajustesMes=2026-11'))).json();
  expect(operations.adjustments).toHaveBeenCalledWith('2026-11-01', null);
  expect(result).toMatchObject({
    periodo: '2026-11',
    neto: '0',
    ajustes: [{ sucursal: 'bilbao', neto: '-400000' }, { sucursal: 'la-reina', neto: '400000' }],
  });
});
