import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { Readable } from 'node:stream';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { buildIsolatedEnv } from './run-gestion-locales-isolated.mjs';
import { buildPreviewEnvironment, forwardInvoiceRequest } from './run-gestion-locales-preview.mjs';

const stagingEndpoint = 'https://mjvauumikbzgensszcuj.supabase.co/rest/v1/gestion_locales_facturas';
const authorization = 'Bearer dGVzdA.dGVzdA.dGVzdA';
const apikey = 'sb_publishable_invoices_test_only';
const localConfig = {
  GESTION_LOCALES_ENV: 'local-isolated',
  SESSION_SECRET: 'local-only-test-session-secret-123',
  PORT: '3100',
};

function request({ method = 'GET', url = '/facturas', headers = {}, chunks = [] } = {}) {
  const body = Readable.from(chunks.map((chunk) => Buffer.from(chunk)));
  return Object.assign(body, {
    method,
    url,
    headersDistinct: {
      host: ['127.0.0.1:3191'],
      authorization: [authorization],
      apikey: [apikey],
      ...headers,
    },
  });
}

function unexpectedFetch() {
  assert.fail('Invalid input reached the upstream request');
}

test('forwards GET only to the staging invoices table, preserving the raw query and approved headers', async () => {
  const search = '?select=*&order=fecha_emision.desc&folio=eq.%2301&limit=10';
  let upstreamRequest;
  const response = await forwardInvoiceRequest(request({
    url: '/facturas' + search,
    headers: { cookie: ['unused=private'], prefer: ['return=representation'], 'x-forwarded-host': ['other.invalid'] },
  }), {
    fetchImpl: async (url, options) => {
      upstreamRequest = { url: String(url), ...options };
      return Response.json([{ id: 'factura-1' }], {
        headers: { 'set-cookie': 'unused=private', 'access-control-allow-origin': '*' },
      });
    },
  });

  assert.equal(upstreamRequest.url, stagingEndpoint + search);
  assert.equal(upstreamRequest.method, 'GET');
  assert.equal(upstreamRequest.redirect, 'error');
  assert.ok(upstreamRequest.signal instanceof AbortSignal);
  assert.deepEqual(Object.fromEntries(new Headers(upstreamRequest.headers)), { apikey, authorization });
  assert.equal(upstreamRequest.body, undefined);
  assert.deepEqual(await response.json(), [{ id: 'factura-1' }]);
  assert.equal(response.headers.get('set-cookie'), null);
  assert.equal(response.headers.get('access-control-allow-origin'), null);
});

test('forwards POST as JSON with return=representation', async () => {
  const body = '{"folio":"001","monto":100}';
  let upstreamRequest;
  const response = await forwardInvoiceRequest(request({
    method: 'POST',
    headers: {
      'content-type': ['application/json; charset=utf-8'],
      prefer: ['return=minimal,count=exact'],
    },
    chunks: [body.slice(0, 11), body.slice(11)],
  }), {
    fetchImpl: async (url, options) => {
      upstreamRequest = { url: String(url), ...options };
      return Response.json([{ folio: '001' }], { status: 201 });
    },
  });

  assert.equal(upstreamRequest.url, stagingEndpoint);
  assert.equal(upstreamRequest.method, 'POST');
  assert.deepEqual(Object.fromEntries(new Headers(upstreamRequest.headers)), {
    apikey,
    authorization,
    'content-type': 'application/json',
    prefer: 'return=representation',
  });
  assert.equal(upstreamRequest.body.toString(), body);
  assert.equal(response.status, 201);
  assert.deepEqual(await response.json(), [{ folio: '001' }]);
});

for (const [label, options, status] of [
  ['alternate host', { headers: { host: ['localhost:3191'] } }, 400],
  ['duplicate host', { headers: { host: ['127.0.0.1:3191', 'example.invalid'] } }, 400],
  ['absolute request target', { url: 'http://127.0.0.1:3191/facturas' }, 404],
  ['alternate path', { url: '/rest/v1/gestion_locales_facturas' }, 404],
  ['normalized path', { url: '/other/../facturas' }, 404],
  ['encoded path', { url: '/%66acturas' }, 404],
  ['fragment in URL', { url: '/facturas?select=*#example' }, 404],
  ['OPTIONS preflight', { method: 'OPTIONS' }, 405],
  ['DELETE', { method: 'DELETE' }, 405],
  ['duplicate authorization', { headers: { authorization: [authorization, authorization] } }, 401],
  ['non-JWT authorization', { headers: { authorization: ['Bearer plain-test-key'] } }, 401],
  ['secret API key', { headers: { apikey: ['sb_secret_invoices_test_only'] } }, 401],
  ['legacy JWT API key', { headers: { apikey: ['dGVzdA.dGVzdA.dGVzdA'] } }, 401],
  ['GET with a body', { headers: { 'content-length': ['2'] }, chunks: ['{}'] }, 400],
  ['POST content type other than JSON', { method: 'POST', headers: { 'content-type': ['text/plain'] } }, 415],
  ['POST with invalid JSON', {
    method: 'POST', headers: { 'content-type': ['application/json'] }, chunks: ['{'],
  }, 400],
  ['POST body above the declared limit', {
    method: 'POST', headers: { 'content-type': ['application/json'], 'content-length': ['24577'] },
  }, 413],
  ['streamed POST body above the limit', {
    method: 'POST', headers: { 'content-type': ['application/json'] }, chunks: ['x'.repeat(24000), 'x'.repeat(577)],
  }, 413],
]) {
  test(`does not forward ${label}`, async () => {
    let upstreamCalled = false;
    const response = await forwardInvoiceRequest(request(options), {
      fetchImpl: () => {
        upstreamCalled = true;
        return unexpectedFetch();
      },
    });
    assert.equal(upstreamCalled, false);
    assert.equal(response.status, status);
    assert.equal(response.headers.get('access-control-allow-origin'), null);
  });
}

test('drops redirect responses from the upstream', async () => {
  const response = await forwardInvoiceRequest(request(), {
    fetchImpl: async () => Response.redirect('https://example.invalid/outside-staging'),
  });

  assert.equal(response.status, 502);
  assert.equal(response.headers.get('location'), null);
  assert.doesNotMatch(await response.text(), /example\.invalid/);
});

test('preserves the duplicate-invoice code without upstream error details', async () => {
  const response = await forwardInvoiceRequest(request(), {
    fetchImpl: async () => Response.json({
      code: '23505',
      message: 'private-upstream-error',
      details: 'another-private-detail',
    }, { status: 409 }),
  });

  assert.equal(response.status, 409);
  assert.deepEqual(await response.json(), { code: '23505' });
});

test('redacts upstream authentication errors', async () => {
  const response = await forwardInvoiceRequest(request(), {
    fetchImpl: async () => Response.json({ message: apikey }, { status: 401 }),
  });

  assert.equal(response.status, 401);
  assert.doesNotMatch(await response.text(), new RegExp(apikey));
});

test('limits history, period reads and lifecycle actions to fixed staging endpoints', async () => {
  for (const [method, url, endpoint] of [
    ['GET', '/facturas/historial?limit=100', '/rest/v1/gestion_locales_factura_events?limit=100'],
    ['GET', '/facturas/periodos', '/rest/v1/gestion_locales_periodos'],
    ['POST', '/facturas/accion', '/rest/v1/rpc/gestion_locales_factura_accion'],
    ['POST', '/facturas/consolidar', '/rest/v1/rpc/gestion_locales_factura_consolidar'],
    ['POST', '/facturas/periodo', '/rest/v1/rpc/gestion_locales_periodo_cambiar'],
    ['GET', '/traspasos', '/rest/v1/gestion_locales_traspasos'],
    ['GET', '/traspasos/historial', '/rest/v1/gestion_locales_traspaso_events'],
    ['GET', '/traspasos/ajustes?select=sucursal', '/rest/v1/gestion_locales_traspaso_resumen?select=sucursal'],
    ['GET', '/traspasos/factura?p_traspaso=prueba', '/rest/v1/rpc/gestion_locales_traspaso_factura?p_traspaso=prueba'],
    ['POST', '/traspasos/crear', '/rest/v1/rpc/gestion_locales_traspaso_crear'],
    ['POST', '/traspasos/accion', '/rest/v1/rpc/gestion_locales_traspaso_accion'],
    ['GET', '/cierres?select=fecha', '/rest/v1/gestion_locales_cierres_caja?select=fecha'],
    ['POST', '/cierres/crear', '/rest/v1/rpc/gestion_locales_cierre_caja_crear'],
    ['POST', '/cierres/accion', '/rest/v1/rpc/gestion_locales_cierre_caja_accion'],
    ['GET', '/mermas?select=fecha', '/rest/v1/gestion_locales_mermas?select=fecha'],
    ['POST', '/mermas/crear', '/rest/v1/rpc/gestion_locales_merma_crear'],
    ['POST', '/mermas/accion', '/rest/v1/rpc/gestion_locales_merma_accion'],
    ['GET', '/historial?select=actor', '/rest/v1/gestion_locales_historial?select=actor'],
    ['GET', '/gastos-fijos?select=monto', '/rest/v1/gestion_locales_gastos_fijos?select=monto'],
    ['GET', '/gastos-fijos/historial?limit=10', '/rest/v1/gestion_locales_gasto_fijo_events?limit=10'],
    ['GET', '/gastos-fijos/resumen?p_destino=pv', '/rest/v1/rpc/gestion_locales_gastos_fijos_resumen?p_destino=pv'],
    ['POST', '/gastos-fijos/guardar', '/rest/v1/rpc/gestion_locales_gastos_fijos_guardar'],
    ['POST', '/gastos-fijos/accion', '/rest/v1/rpc/gestion_locales_gasto_fijo_accion'],
  ]) {
    const fetchImpl = async (target, options) => {
      assert.equal(target, 'https://mjvauumikbzgensszcuj.supabase.co' + endpoint);
      assert.equal(options.method, method);
      return method === 'POST' ? new Response(null, { status: 204 }) : Response.json([]);
    };
    const response = await forwardInvoiceRequest(request({
      method, url, headers: { 'content-type': ['application/json'] }, chunks: method === 'POST' ? ['{}'] : [],
    }), { fetchImpl });
    assert.equal(response.status, method === 'POST' ? 204 : 200);
  }
  for (const [method, url, status] of [
    ['POST', '/facturas/historial', 405],
    ['GET', '/facturas/accion', 405],
    ['POST', '/facturas/accion?select=*', 404],
    ['GET', '/facturas/../periodos', 404],
    ['POST', '/traspasos', 405],
    ['GET', '/traspasos/crear', 405],
    ['POST', '/cierres', 405],
    ['POST', '/cierres/crear?select=*', 404],
    ['GET', '/cierres/crear', 405],
    ['POST', '/cierres/accion?select=*', 404],
    ['POST', '/historial', 405],
    ['POST', '/mermas', 405],
    ['POST', '/mermas/accion?select=*', 404],
    ['POST', '/gastos-fijos', 405],
    ['GET', '/gastos-fijos/guardar', 405],
    ['POST', '/gastos-fijos/accion?select=*', 404],
  ]) {
    assert.equal((await forwardInvoiceRequest(request({ method, url }), { fetchImpl: unexpectedFetch })).status, status);
  }
});

test('maps only recognized business conflicts without disclosing the upstream message', async () => {
  for (const [status, code, message, expected] of [
    [400, 'P0001', 'stale', { code: 'stale' }],
    [400, 'P0001', 'invalid_state', { code: 'invalid_state' }],
    [400, 'P0001', 'a private detail', { error: 'staging_request_failed' }],
    [500, 'P0002', 'not_found', { code: 'P0002' }],
    [500, 'P0003', 'period_closed', { code: 'P0003' }],
    [500, 'P0003', 'unrelated private error', { error: 'staging_request_failed' }],
    [400, '22023', 'invalid_invoice', { code: 'invoice_capacity' }],
    [400, '22023', 'private', { code: '22023' }],
  ]) {
    const response = await forwardInvoiceRequest(request(), {
      fetchImpl: async () => Response.json({ code, message, hint: 'never forwarded' }, { status }),
    });
    assert.deepEqual(await response.json(), expected);
  }
});

test('redacts upstream transport failures', async () => {
  const response = await forwardInvoiceRequest(request(), {
    fetchImpl: async () => { throw new Error(authorization); },
  });

  assert.equal(response.status, 502);
  assert.doesNotMatch(await response.text(), /Bearer/);
});

test('combines the upstream timeout with the local request signal', async () => {
  const controller = new AbortController();
  const pending = forwardInvoiceRequest(request(), {
    signal: controller.signal,
    fetchImpl: async (url, { signal }) => {
      await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }));
      assert.equal(signal.aborted, true);
      throw signal.reason;
    },
  });
  controller.abort();

  assert.equal((await pending).status, 504);
});

test('adds the relay marker to the Next environment only', () => {
  const inheritedEnv = buildIsolatedEnv({ PATH: '/custom/bin' }, localConfig);
  const nextEnv = buildPreviewEnvironment(inheritedEnv, localConfig);

  assert.equal(nextEnv.GESTION_LOCALES_STAGING_RELAY, '1');
  assert.equal(nextEnv.PATH, '/usr/local/bin:/usr/bin:/bin');
  assert.equal(inheritedEnv.GESTION_LOCALES_STAGING_RELAY, undefined);
});

test('refuses a missing isolation marker, mismatched workspace config, or extra inherited setting', () => {
  const inheritedEnv = buildIsolatedEnv({}, localConfig);

  assert.throws(() => buildPreviewEnvironment({}, localConfig), /local-isolated/);
  assert.throws(() => buildPreviewEnvironment({ ...inheritedEnv, PORT: '3101' }, localConfig), /workspace config/i);
  assert.throws(() => buildPreviewEnvironment({ ...inheritedEnv, NEXT_PUBLIC_SUPABASE_URL: 'test-private' }, localConfig),
    /Unexpected isolated environment key/);
});

test('accepts macOS automatic text encoding without forwarding it explicitly', () => {
  const inheritedEnv = { ...buildIsolatedEnv({}, localConfig), __CF_USER_TEXT_ENCODING: '0x1F5:0:0' };
  assert.equal(buildPreviewEnvironment(inheritedEnv, localConfig).__CF_USER_TEXT_ENCODING, undefined);
});

test('CLI rejects arbitrary arguments before starting a listener', () => {
  const previewPath = fileURLToPath(new URL('./run-gestion-locales-preview.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [previewPath, '--arbitrary-command'], { encoding: 'utf8' });

  assert.equal(result.status, 1);
  assert.match(result.stderr, /takes no arguments/);
  assert.doesNotMatch(result.stderr, /arbitrary-command/);
});

test('reaches the catalog table and its actions', async () => {
  // La tabla de rutas no alcanza: hay una expresión regular de prefijos
  // permitidos que corre antes, y olvidarla deja la ruta en 404.
  for (const [url, method, recurso] of [
    ['/catalogos?select=*&catalogo=eq.proveedor', 'GET', 'gestion_locales_catalogos'],
    ['/catalogos/crear', 'POST', 'rpc/gestion_locales_catalogo_crear'],
    ['/catalogos/guardar', 'POST', 'rpc/gestion_locales_catalogo_guardar'],
    ['/catalogos/disponibilidad', 'POST', 'rpc/gestion_locales_catalogo_disponibilidad'],
    ['/catalogos/eliminar', 'POST', 'rpc/gestion_locales_catalogo_eliminar'],
    ['/catalogos/resolver', 'POST', 'rpc/gestion_locales_catalogo_resolver'],
    ['/catalogos/tipo', 'POST', 'rpc/gestion_locales_catalogo_asignar_tipo'],
  ]) {
    let pedido;
    const response = await forwardInvoiceRequest(
      request({
        url, method,
        chunks: method === 'POST' ? ['{}'] : [],
        headers: method === 'POST' ? { 'content-type': ['application/json'] } : {},
      }),
      {
        fetchImpl: async (destino) => {
          pedido = String(destino);
          return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } });
        },
      },
    );
    assert.equal(response.status, 200, `${method} ${url}`);
    assert.ok(pedido.includes(recurso), `${pedido} debería apuntar a ${recurso}`);
  }
});
