// @vitest-environment node
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { SessionUser } from '@/lib/auth';
import { INVOICE_API_PATH } from '@/lib/gestion-locales/invoice-contract';
import { signSession } from '@/lib/session';
import { SESSION_COOKIE, SESSION_UI_COOKIE } from '@/lib/session-cookies';
import { GET, POST } from './route';

const { openInvoiceStore, list, insert } = vi.hoisted(() => {
  const list = vi.fn();
  const insert = vi.fn();
  return { openInvoiceStore: vi.fn(async () => ({ list, insert })), list, insert };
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
});
afterEach(() => vi.unstubAllEnvs());

async function request(user?: SessionUser, query = '', body?: object) {
  const req = new NextRequest('http://127.0.0.1:3100' + INVOICE_API_PATH + query, body ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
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

test('el local lista solo su sucursal y no puede elegir otra', async () => {
  const res = await GET(await request(bilbao));
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ facturas: [] });
  expect(list).toHaveBeenCalledWith('bilbao');

  list.mockClear();
  expect((await GET(await request(bilbao, '?sucursal=la-reina'))).status).toBe(403);
  expect(list).not.toHaveBeenCalled();
});

test('el administrador lista todas o solo la sucursal elegida', async () => {
  expect((await GET(await request(admin))).status).toBe(200);
  expect(list).toHaveBeenCalledWith(null);
  expect((await GET(await request(admin, '?sucursal=La+Reina'))).status).toBe(200);
  expect(list).toHaveBeenCalledWith('la-reina');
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
