// @vitest-environment node
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { SessionUser } from '@/lib/auth';
import { INVOICE_API_PATH } from '@/lib/gestion-locales/invoice-contract';
import { signSession } from '@/lib/session';
import { SESSION_COOKIE, SESSION_UI_COOKIE } from '@/lib/session-cookies';
import { GET, PATCH, POST } from './route';

const { openInvoiceStore, list, insert, events, periods, applyAction, changePeriod } = vi.hoisted(() => {
  const list = vi.fn();
  const insert = vi.fn();
  const events = vi.fn();
  const periods = vi.fn();
  const applyAction = vi.fn();
  const changePeriod = vi.fn();
  return { openInvoiceStore: vi.fn(async () => ({ list, insert, events, periods, applyAction, changePeriod })), list, insert, events, periods, applyAction, changePeriod };
});

vi.mock('@/lib/gestion-locales/invoice-store', () => ({
  openInvoiceStore,
  InvoiceStoreError: class extends Error {
    constructor(readonly code: string) { super(code); }
  },
}));

const admin: SessionUser = { username: 'admin-prueba', role: 'admin' };
const bilbao: SessionUser = { username: 'bilbao-prueba', role: 'local', sucursal: 'Bilbao' };
const draft = {
  fecha: '2026-11-26', fechaEmision: '2026-10-31', tipo: 'gasto', proveedor: 'Emisor ficticio',
  totalFactura: 1_000_000, numeroFactura: '00042', requestId: '772e9fe5-2548-41e1-80c4-5c700748d84a',
};

beforeEach(() => {
  vi.stubEnv('SESSION_SECRET', 'secreto-exclusivo-para-pruebas-facturas');
  vi.clearAllMocks();
  list.mockResolvedValue([]);
  insert.mockResolvedValue({ id: 'factura-prueba' });
  events.mockResolvedValue([{ tipo: 'created' }]);
  periods.mockResolvedValue([]);
});
afterEach(() => vi.unstubAllEnvs());

async function request(user?: SessionUser, query = '', body?: object, method = 'POST') {
  const req = new NextRequest('http://127.0.0.1:3100' + INVOICE_API_PATH + query, body ? {
    method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  } : undefined);
  if (user) req.cookies.set(SESSION_COOKIE, (await signSession(user))!);
  req.cookies.set(SESSION_UI_COOKIE, JSON.stringify(admin));
  return req;
}

test('exige la sesión firmada aunque la cookie de interfaz indique admin', async () => {
  expect((await GET(await request())).status).toBe(401);
  expect((await POST(await request(undefined, '', draft))).status).toBe(401);
  expect(openInvoiceStore).not.toHaveBeenCalled();
});

const lifecycle = { facturaId: draft.requestId, sucursal: 'bilbao', revision: 2, motivo: ' Ajustar folio ' };

test('protege el historial por sucursal y oculta identificadores no visibles', async () => {
  expect((await GET(await request(bilbao, '?factura=' + lifecycle.facturaId + '&sucursal=La+Reina'))).status).toBe(403);
  expect(events).not.toHaveBeenCalled();
  const own = await GET(await request(bilbao, '?factura=' + lifecycle.facturaId));
  expect(await own.json()).toEqual({ eventos: [{ tipo: 'created' }] });
  expect(events).toHaveBeenCalledWith('bilbao', lifecycle.facturaId, 1);
  events.mockResolvedValueOnce([]);
  expect((await GET(await request(bilbao, '?factura=' + lifecycle.facturaId))).status).toBe(404);
});

test('pagina facturas y solicitudes pendientes sin ampliar el alcance', async () => {
  list.mockResolvedValueOnce(Array.from({ length: 51 }, (_, id) => ({ id })));
  const secondPage = await GET(await request(bilbao, '?pagina=2&pendientes=1'));
  const result = await secondPage.json();
  expect(result.hayMas).toBe(true);
  expect(result.facturas).toHaveLength(50);
  expect(list).toHaveBeenCalledWith('bilbao', 2, true, false, { dateField: 'vencimiento', desde: null, hasta: null, numero: null, monto: null });
  expect((await GET(await request(bilbao, '?pagina=0'))).status).toBe(400);
  expect((await GET(await request(bilbao, '?pagina=2&sucursal=la-reina'))).status).toBe(403);
  expect((await GET(await request(bilbao, '?factura=' + lifecycle.facturaId + '&pagina=2'))).status).toBe(200);
  expect(events).toHaveBeenCalledWith('bilbao', lifecycle.facturaId, 2);
});

test('un local solicita cambios solo para su sucursal y la sesión administra el alcance', async () => {
  const patch = (fields: object) => request(bilbao, '', { ...lifecycle, ...fields }, 'PATCH');
  expect((await PATCH(await patch({ accion: 'anular', rol: 'admin', autorizarPeriodo: true }))).status).toBe(403);
  expect((await PATCH(await patch({ accion: 'solicitar_correccion', sucursal: 'pt' }))).status).toBe(403);
  expect((await PATCH(await patch({ accion: 'solicitar_correccion', autorizarPeriodo: true }))).status).toBe(403);
  expect(applyAction).not.toHaveBeenCalled();
  expect((await PATCH(await patch({ accion: 'solicitar_correccion', actor: 'otro' }))).status).toBe(200);
  expect(applyAction).toHaveBeenCalledWith({
    branch: 'bilbao', invoiceId: lifecycle.facturaId, revision: 2, action: 'solicitar_correccion',
    reason: 'Ajustar folio', overridePeriod: false, changes: null,
  });
});

test('valida datos de corrección, motivo y revisión antes de llamar a la base', async () => {
  const patch = (fields: object) => request(admin, '', { ...lifecycle, accion: 'corregir', ...fields }, 'PATCH');
  const missingCheck = await PATCH(await patch({ cambios: { ...draft, medioPago: 'Cheque' } }));
  expect(missingCheck.status).toBe(400);
  expect((await missingCheck.json()).errors.numeroCheque).toEqual(expect.any(String));
  expect((await PATCH(await patch({ motivo: ' ', cambios: draft }))).status).toBe(400);
  expect((await PATCH(await patch({ revision: 0, cambios: draft }))).status).toBe(400);
  expect(applyAction).not.toHaveBeenCalled();
  expect((await PATCH(await patch({ cambios: { ...draft, totalFactura: 200 }, autorizarPeriodo: true }))).status).toBe(200);
  expect(applyAction).toHaveBeenCalledWith(expect.objectContaining({
    action: 'corregir', overridePeriod: true, changes: expect.objectContaining({ totalFactura: 200 }),
  }));
});

test('solo el administrador consulta y cambia períodos por mes calendario', async () => {
  expect((await GET(await request(bilbao, '?periodos=1'))).status).toBe(403);
  const input = { periodo: '2026-10-01', cerrado: true, motivo: ' Revisión de cierre ' };
  expect((await PATCH(await request(bilbao, '', input, 'PATCH'))).status).toBe(403);
  expect((await PATCH(await request(admin, '', { ...input, periodo: '2026-02-30' }, 'PATCH'))).status).toBe(400);
  expect(changePeriod).not.toHaveBeenCalled();
  expect((await PATCH(await request(admin, '', input, 'PATCH'))).status).toBe(200);
  expect(changePeriod).toHaveBeenCalledWith('2026-10-01', true, 'Revisión de cierre');
  expect(await (await GET(await request(admin, '?periodos=1'))).json()).toEqual({ periodos: [] });
});

test('los conflictos de revisión y de período llevan códigos recuperables', async () => {
  const { InvoiceStoreError } = await import('@/lib/gestion-locales/invoice-store');
  const input = { ...lifecycle, accion: 'anular' };
  applyAction.mockRejectedValueOnce(new InvoiceStoreError('stale'));
  const stale = await PATCH(await request(admin, '', input, 'PATCH'));
  expect(stale.status).toBe(409);
  expect(await stale.json()).toMatchObject({ code: 'stale' });
  applyAction.mockRejectedValueOnce(new InvoiceStoreError('period_closed'));
  const closed = await PATCH(await request(admin, '', input, 'PATCH'));
  expect(closed.status).toBe(409);
  expect(await closed.json()).toMatchObject({ code: 'period_closed' });
});

test('el local lista solo su sucursal y no puede elegir otra', async () => {
  const res = await GET(await request(bilbao));
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ facturas: [] });
  expect(list).toHaveBeenCalledWith('bilbao', 1, false, false, { dateField: 'vencimiento', desde: null, hasta: null, numero: null, monto: null });

  list.mockClear();
  expect((await GET(await request(bilbao, '?sucursal=la-reina'))).status).toBe(403);
  expect(list).not.toHaveBeenCalled();
});

test('el administrador lista todas o solo la sucursal elegida', async () => {
  expect((await GET(await request(admin))).status).toBe(200);
  expect(list).toHaveBeenCalledWith(null, 1, false, false, { dateField: 'vencimiento', desde: null, hasta: null, numero: null, monto: null });
  expect((await GET(await request(admin, '?sucursal=La+Reina'))).status).toBe(200);
  expect(list).toHaveBeenCalledWith('la-reina', 1, false, false, { dateField: 'vencimiento', desde: null, hasta: null, numero: null, monto: null });
});

test('deniega roles heredados aunque la sesión sea válida', async () => {
  expect((await GET(await request({ ...admin, role: 'usuario' }))).status).toBe(403);
  expect(openInvoiceStore).not.toHaveBeenCalled();
});

test('guarda el monto completo y determina sucursal y mes en servidor', async () => {
  const res = await POST(await request(bilbao, '', {
    ...draft, rol: 'admin', creadoPor: 'otro', transferencia: 400_000, mes: 11,
  }));
  expect(res.status).toBe(201);
  expect(await res.json()).toEqual({ factura: { id: 'factura-prueba' } });
  expect(insert).toHaveBeenCalledWith('bilbao', draft.requestId, expect.objectContaining({
    totalFactura: 1_000_000, mes: 10, numeroFactura: '00042',
  }));
  expect(insert.mock.calls[0][2]).not.toHaveProperty('creadoPor');
});

test('bloquea la escritura ajena y exige al admin una sucursal para guardar', async () => {
  expect((await POST(await request(bilbao, '', { ...draft, sucursal: 'la-reina' }))).status).toBe(403);
  const res = await POST(await request(admin, '', draft));
  expect(res.status).toBe(400);
  expect((await res.json()).errors.sucursal).toEqual(expect.any(String));
  expect(insert).not.toHaveBeenCalled();
});

test('informa datos inválidos y duplicados sin detalles internos de Supabase', async () => {
  const invalid = await POST(await request(bilbao, '', { ...draft, totalFactura: 0 }));
  expect(invalid.status).toBe(400);
  expect((await invalid.json()).errors.totalFactura).toEqual(expect.any(String));
  expect(insert).not.toHaveBeenCalled();

  const { InvoiceStoreError } = await import('@/lib/gestion-locales/invoice-store');
  insert.mockRejectedValueOnce(new InvoiceStoreError('duplicate'));
  const conflict = await POST(await request(bilbao, '', draft));
  expect(conflict.status).toBe(409);
  expect(await conflict.json()).toMatchObject({ code: 'duplicate', message: expect.any(String) });
});

test('limita los bytes recibidos aunque el cliente omita Content-Length', async () => {
  const chunks = new TextEncoder().encode(JSON.stringify({ ...draft, extra: 'X'.repeat(25_000) }));
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(chunks.subarray(0, 13_000));
      controller.enqueue(chunks.subarray(13_000));
      controller.close();
    },
  });
  const init = {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body, duplex: 'half' as const,
  };
  const req = new NextRequest('http://127.0.0.1:3100' + INVOICE_API_PATH, init);
  req.cookies.set(SESSION_COOKIE, (await signSession(bilbao))!);
  expect(req.headers.has('content-length')).toBe(false);
  expect((await POST(req)).status).toBe(413);
  expect(insert).not.toHaveBeenCalled();
});

test('rechaza filtros malformados sin tocar el store', async () => {
  for (const query of ['?monto=0', '?numero=%25', '?desde=2026-02-30', '?campoFecha=creacion',
    '?desde=2026-10-31&hasta=2026-10-01']) {
    const response = await GET(await request(bilbao, query));
    expect(response.status).toBe(400);
  }
  expect(list).not.toHaveBeenCalled();
});

test('pasa los filtros válidos al store', async () => {
  const response = await GET(await request(
    bilbao, '?numero=A-12&monto=450000&campoFecha=ingreso&desde=2026-10-01'));
  expect(response.status).toBe(200);
  expect(list).toHaveBeenCalledWith('bilbao', 1, false, false, {
    dateField: 'ingreso', desde: '2026-10-01', hasta: null, numero: 'A-12', monto: 450000,
  });
});

test('un perfil local no puede leer otra sucursal aunque mande filtros', async () => {
  const response = await GET(await request(bilbao, '?sucursal=la-reina&monto=1000'));
  expect(response.status).toBe(403);
  expect(list).not.toHaveBeenCalled();
});
