import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { stripVTControlCharacters } from 'node:util';

import { buildIsolatedEnv, loadWorkspaceConfig } from './run-gestion-locales-isolated.mjs';

const localHost = '127.0.0.1';
const relayPort = 3191;
const nextPort = 3100;
const stagingRest = 'https://mjvauumikbzgensszcuj.supabase.co/rest/v1/';
const routes = new Map([
  ['/facturas', { resource: 'gestion_locales_facturas', methods: ['GET', 'POST'], allowQuery: true }],
  ['/facturas/historial', { resource: 'gestion_locales_factura_events', methods: ['GET'], allowQuery: true }],
  ['/facturas/periodos', { resource: 'gestion_locales_periodos', methods: ['GET'], allowQuery: true }],
  ['/facturas/accion', { resource: 'rpc/gestion_locales_factura_accion', methods: ['POST'], allowQuery: false }],
  ['/facturas/periodo', { resource: 'rpc/gestion_locales_periodo_cambiar', methods: ['POST'], allowQuery: false }],
  ['/facturas/consolidar', { resource: 'rpc/gestion_locales_factura_consolidar', methods: ['POST'], allowQuery: false }],
  ['/traspasos', { resource: 'gestion_locales_traspasos', methods: ['GET'], allowQuery: true }],
  ['/traspasos/historial', { resource: 'gestion_locales_traspaso_events', methods: ['GET'], allowQuery: true }],
  ['/traspasos/ajustes', { resource: 'gestion_locales_traspaso_resumen', methods: ['GET'], allowQuery: true }],
  ['/traspasos/factura', { resource: 'rpc/gestion_locales_traspaso_factura', methods: ['GET'], allowQuery: true }],
  ['/traspasos/crear', { resource: 'rpc/gestion_locales_traspaso_crear', methods: ['POST'], allowQuery: false }],
  ['/traspasos/accion', { resource: 'rpc/gestion_locales_traspaso_accion', methods: ['POST'], allowQuery: false }],
  ['/cierres', { resource: 'gestion_locales_cierres_caja', methods: ['GET'], allowQuery: true }],
  ['/cierres/crear', { resource: 'rpc/gestion_locales_cierre_caja_crear', methods: ['POST'], allowQuery: false }],
  ['/cierres/accion', { resource: 'rpc/gestion_locales_cierre_caja_accion', methods: ['POST'], allowQuery: false }],
  ['/mermas', { resource: 'gestion_locales_mermas', methods: ['GET'], allowQuery: true }],
  ['/mermas/crear', { resource: 'rpc/gestion_locales_merma_crear', methods: ['POST'], allowQuery: false }],
  ['/mermas/accion', { resource: 'rpc/gestion_locales_merma_accion', methods: ['POST'], allowQuery: false }],
  ['/historial', { resource: 'gestion_locales_historial', methods: ['GET'], allowQuery: true }],
  ['/catalogos', { resource: 'gestion_locales_catalogos', methods: ['GET'], allowQuery: true }],
  ['/catalogos/crear', { resource: 'rpc/gestion_locales_catalogo_crear', methods: ['POST'], allowQuery: false }],
  ['/catalogos/guardar', { resource: 'rpc/gestion_locales_catalogo_guardar', methods: ['POST'], allowQuery: false }],
  ['/catalogos/disponibilidad', { resource: 'rpc/gestion_locales_catalogo_disponibilidad', methods: ['POST'], allowQuery: false }],
  ['/catalogos/eliminar', { resource: 'rpc/gestion_locales_catalogo_eliminar', methods: ['POST'], allowQuery: false }],
  ['/catalogos/resolver', { resource: 'rpc/gestion_locales_catalogo_resolver', methods: ['POST'], allowQuery: false }],
  // Sin guion bajo en el path: la expresión de prefijos de más abajo solo
  // admite minúsculas, y una ruta con «_» quedaría en 404 aunque esté acá.
  ['/catalogos/tipo', { resource: 'rpc/gestion_locales_catalogo_asignar_tipo', methods: ['POST'], allowQuery: false }],
  ['/gastos-fijos', { resource: 'gestion_locales_gastos_fijos', methods: ['GET'], allowQuery: true }],
  ['/gastos-fijos/historial', { resource: 'gestion_locales_gasto_fijo_events', methods: ['GET'], allowQuery: true }],
  ['/gastos-fijos/resumen', { resource: 'rpc/gestion_locales_gastos_fijos_resumen', methods: ['GET'], allowQuery: true }],
  ['/gastos-fijos/guardar', { resource: 'rpc/gestion_locales_gastos_fijos_guardar', methods: ['POST'], allowQuery: false }],
  ['/gastos-fijos/accion', { resource: 'rpc/gestion_locales_gasto_fijo_accion', methods: ['POST'], allowQuery: false }],
]);
const maximumBodyBytes = 24 * 1024;
const upstreamTimeoutMilliseconds = 15_000;
const startupTimeoutMilliseconds = 60_000;
const shutdownTimeoutMilliseconds = 5_000;
const nextSearchPath = '/usr/local/bin:/usr/bin:/bin';
const jsonContentType = /^application\/json(?:\s*;\s*charset\s*=\s*"?utf-8"?)?$/iu;
const sandboxProfile = [
  '(version 1)',
  '(allow default)',
  '(deny network-outbound)',
  `(allow network-outbound (remote ip "localhost:${relayPort}"))`,
].join(' ');
const workspaceDirectory = fileURLToPath(new URL('..', import.meta.url));

function onlyHeader(headers, name) {
  const values = headers[name];
  return values?.length === 1 ? values[0] : '';
}

function relayError(status, error) {
  return Response.json({ error }, { status });
}

async function readBoundedBody(stream) {
  let bytes = 0;
  const chunks = [];
  for await (const chunk of stream.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length;
    if (bytes > maximumBodyBytes) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, bytes);
}

function discardBody(response) {
  response.body?.cancel().catch(() => {});
}

function publicDatabaseCode(error, status) {
  // PostgREST responds with 500 for these PL/pgSQL codes.
  if ((error?.code === 'P0002' && error.message === 'not_found')
    || (error?.code === 'P0003' && error.message === 'period_closed')) return error.code;
  if (status >= 500) return null;
  if (error?.code === '22023' && error.message === 'invalid_invoice') return 'invoice_capacity';
  if (['23505', '22023'].includes(error?.code)) return error.code;
  if (error?.code === 'P0001' && ['stale', 'invalid_state', 'invoice_capacity'].includes(error.message)) return error.message;
  return null;
}

async function readUpstreamResponse(upstream) {
  if (upstream.status >= 400 && upstream.status <= 500 && upstream.body) {
    const stream = Readable.fromWeb(upstream.body);
    try {
      const body = await readBoundedBody(stream);
      const error = body && JSON.parse(body.toString('utf8'));
      const code = publicDatabaseCode(error, upstream.status);
      if (code) return Response.json({ code }, { status: upstream.status });
    } catch {
      // An unreadable or unrecognized error body is redacted.
    } finally {
      stream.destroy();
    }
    return relayError(upstream.status, 'staging_request_failed');
  }

  if (upstream.status >= 400 && upstream.status <= 599) {
    discardBody(upstream);
    return relayError(upstream.status, 'staging_request_failed');
  }

  if (upstream.status === 204) return new Response(null, { status: 204 });
  if (upstream.ok && jsonContentType.test(upstream.headers.get('content-type') ?? '')) {
    return new Response(upstream.body, {
      status: upstream.status,
      headers: { 'content-type': 'application/json' },
    });
  }

  discardBody(upstream);
  return relayError(502, 'invalid_staging_response');
}

export async function forwardInvoiceRequest(request, { fetchImpl = fetch, signal } = {}) {
  const { headersDistinct, method, url } = request;
  if (onlyHeader(headersDistinct, 'host') !== `${localHost}:${relayPort}`) {
    return relayError(400, 'invalid_host');
  }
  // Este filtro corre antes que la tabla de rutas: un prefijo que falte acá
  // deja la ruta en 404 por más que esté registrada más arriba.
  const target = /^(\/(?:facturas|traspasos|cierres|mermas|historial|catalogos|gastos-fijos)(?:\/[a-z]+)?)(\?[^\u0000-\u0020\u007f#]*)?$/u.exec(url);
  const route = target ? routes.get(target[1]) : undefined;
  if (!route || (target[2] && !route.allowQuery)) {
    return relayError(404, 'invalid_path');
  }
  if (!route.methods.includes(method)) {
    return relayError(405, 'invalid_method');
  }

  const authorization = onlyHeader(headersDistinct, 'authorization');
  const apikey = onlyHeader(headersDistinct, 'apikey');
  if (
    !/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/iu.test(authorization) ||
    !/^sb_publishable_[\w-]+$/u.test(apikey)
  ) {
    return relayError(401, 'invalid_credentials');
  }

  const headers = { authorization, apikey };
  const contentLength = onlyHeader(headersDistinct, 'content-length');
  let body;
  if (method === 'POST') {
    if (!jsonContentType.test(onlyHeader(headersDistinct, 'content-type'))) {
      return relayError(415, 'json_required');
    }
    if (Number(contentLength) > maximumBodyBytes) {
      return relayError(413, 'request_too_large');
    }
    try {
      body = await readBoundedBody(request);
      if (body === null) return relayError(413, 'request_too_large');
      JSON.parse(body.toString('utf8'));
    } catch {
      return relayError(400, 'invalid_json');
    }
    headers['content-type'] = 'application/json';
    headers.prefer = 'return=representation';
  } else if ((contentLength && contentLength !== '0') || headersDistinct['transfer-encoding']) {
    return relayError(400, 'invalid_get_body');
  }

  const timeout = AbortSignal.timeout(upstreamTimeoutMilliseconds);
  const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  try {
    const upstream = await fetchImpl(stagingRest + route.resource + (target[2] ?? ''), {
      method,
      headers,
      body,
      redirect: 'error',
      signal: requestSignal,
    });
    return await readUpstreamResponse(upstream);
  } catch {
    return requestSignal.aborted
      ? relayError(504, 'staging_request_timeout')
      : relayError(502, 'staging_request_unavailable');
  }
}

export function buildPreviewEnvironment(inheritedEnv, config) {
  if (inheritedEnv.GESTION_LOCALES_ENV !== 'local-isolated') {
    throw new Error('GESTION_LOCALES_ENV must be local-isolated');
  }

  const environment = buildIsolatedEnv({ PATH: nextSearchPath, TMPDIR: inheritedEnv.TMPDIR }, config);
  // macOS may inject this locale setting in a child after spawn. It never comes from the project's dotenv.
  if (Object.keys(inheritedEnv).some((key) => key !== '__CF_USER_TEXT_ENCODING' && !Object.hasOwn(environment, key))) {
    throw new Error('Unexpected isolated environment key');
  }
  if (Object.keys(config).some((key) => inheritedEnv[key] !== config[key])) {
    throw new Error('Inherited isolated environment must match the workspace config');
  }

  return { ...environment, GESTION_LOCALES_STAGING_RELAY: '1' };
}

async function serveInvoiceRequest(request, response, ready) {
  const client = new AbortController();
  response.once('close', () => client.abort());

  try {
    const result = ready
      ? await forwardInvoiceRequest(request, { signal: client.signal })
      : relayError(503, 'preview_unavailable');
    if (response.destroyed) {
      discardBody(result);
      return;
    }
    response.writeHead(result.status, {
      ...Object.fromEntries(result.headers),
      'cache-control': 'no-store',
      connection: 'close',
    });
    if (result.body) {
      await pipeline(Readable.fromWeb(result.body), response);
    } else {
      response.end();
    }
  } catch {
    response.destroy();
  }
}

function signalProcessGroup(pid, signal) {
  try {
    process.kill(-pid, signal);
  } catch (error) {
    if (error?.code !== 'ESRCH') throw error;
  }
}

async function runPreview(environment) {
  let ready = false;
  let child;
  let receivedSignal;
  let startupFailure;
  let startupTimer;
  let killTimer;
  let closingRelay;
  const relay = createServer({
    headersTimeout: 5_000,
    requestTimeout: 10_000,
    connectionsCheckingInterval: 1_000,
  }, (request, response) => {
    void serveInvoiceRequest(request, response, ready);
  });

  function closeRelay() {
    ready = false;
    if (relay.listening && !closingRelay) {
      closingRelay = new Promise((resolve) => relay.close(resolve));
      relay.closeAllConnections();
    }
    return closingRelay;
  }

  function stopChild(signal) {
    if (!child?.pid) return;
    signalProcessGroup(child.pid, signal);
    killTimer ??= setTimeout(() => signalProcessGroup(child.pid, 'SIGKILL'), shutdownTimeoutMilliseconds);
  }

  function stopWithError(message) {
    startupFailure = message;
    void closeRelay();
    stopChild('SIGTERM');
  }

  const onRelayError = () => stopWithError('Local invoice relay failed');
  const signalHandlers = new Map(['SIGINT', 'SIGTERM'].map((signal) => [signal, () => {
    receivedSignal ??= signal;
    void closeRelay();
    stopChild(signal);
  }]));

  for (const [signal, handler] of signalHandlers) process.on(signal, handler);

  try {
    await new Promise((resolve, reject) => {
      const onListenError = () => reject(new Error('Could not bind the local invoice relay'));
      relay.once('error', onListenError);
      relay.listen(relayPort, localHost, () => {
        relay.off('error', onListenError);
        relay.on('error', onRelayError);
        resolve();
      });
    });
    if (receivedSignal) return { signal: receivedSignal };

    child = spawn('/usr/bin/sandbox-exec', [
      '-p', sandboxProfile, '/usr/local/bin/npm', 'run', 'dev', '--',
      '--webpack', '--hostname', localHost, '--port', String(nextPort),
    ], {
      cwd: workspaceDirectory,
      env: environment,
      detached: true,
      stdio: ['inherit', 'pipe', 'inherit'],
    });

    let startupOutput = '';
    function checkReadiness(chunk) {
      startupOutput = (startupOutput + chunk).slice(-1024);
      if (!/^[ \t]*✓[ \t]+Ready in \d+(?:\.\d+)?(?:ms|s)[ \t]*$/mu.test(stripVTControlCharacters(startupOutput))) return;
      ready = !receivedSignal && !startupFailure;
      clearTimeout(startupTimer);
      child.stdout.off('data', checkReadiness);
    }
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', checkReadiness);
    child.stdout.pipe(process.stdout, { end: false });
    startupTimer = setTimeout(
      () => stopWithError('The sandboxed Next server did not report readiness'),
      startupTimeoutMilliseconds,
    );

    const result = await new Promise((resolve, reject) => {
      child.once('error', () => reject(new Error('Could not start the sandboxed Next server')));
      child.once('exit', (code, signal) => resolve({ code, signal }));
    });
    if (receivedSignal) return { signal: receivedSignal };
    if (startupFailure) throw new Error(startupFailure);
    if (!ready && result.code === 0) throw new Error('The sandboxed Next server exited before it was ready');
    return result;
  } finally {
    clearTimeout(startupTimer);
    clearTimeout(killTimer);
    if (child?.pid) signalProcessGroup(child.pid, 'SIGTERM');
    await closeRelay();
    for (const [signal, handler] of signalHandlers) process.off(signal, handler);
  }
}

async function runCli() {
  if (process.argv.length !== 2) throw new Error('The local invoice preview takes no arguments');
  if (process.env.GESTION_LOCALES_ENV !== 'local-isolated') {
    throw new Error('GESTION_LOCALES_ENV must be local-isolated');
  }

  const config = loadWorkspaceConfig(workspaceDirectory);
  const environment = buildPreviewEnvironment(process.env, config);
  const result = await runPreview(environment);
  if (result.signal) {
    process.kill(process.pid, result.signal);
  } else {
    process.exitCode = result.code ?? 1;
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    await runCli();
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'Local invoice preview failed');
    process.exitCode = 1;
  }
}
