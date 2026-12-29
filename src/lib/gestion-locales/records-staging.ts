import 'server-only';

import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { JWK } from 'jose';
import { createRecordsTokenIssuer, type RecordsTokenPurpose } from './access-token';

const projectRef = 'mjvauumikbzgensszcuj';
const parent = 'xxmiujtywnnlqmekakzq';
const relay = 'http://127.0.0.1:3191';

type StoreErrorCode = 'unavailable' | 'upstream' | 'duplicate' | 'unauthorized' | 'forbidden'
  | 'not_found' | 'stale' | 'invalid_state' | 'period_closed' | 'invalid_input' | 'invoice_capacity';

export class RecordsStoreError extends Error {
  constructor(readonly code: StoreErrorCode) {
    super(code);
  }
}

const databaseErrors = new Map<string, StoreErrorCode>([
  ['23505', 'duplicate'], ['22023', 'invalid_input'], ['P0002', 'not_found'], ['P0003', 'period_closed'],
  ['stale', 'stale'], ['invalid_state', 'invalid_state'], ['invoice_capacity', 'invoice_capacity'],
]);

async function loadStagingAccess() {
  const filename = join(homedir(), '.supabase', `finanzaoca-staging-${projectRef}.json`);
  const file = await open(filename, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const info = await file.stat();
    if (!info.isFile() || (info.mode & 0o077) !== 0 || info.uid !== process.getuid?.() || info.size > 8192) {
      throw new RecordsStoreError('unavailable');
    }
    const config = JSON.parse(await file.readFile('utf8')) as {
      projectRef: string; parent: string; publishable: string; signingKey: JWK;
    };
    if (config.projectRef !== projectRef || config.parent !== parent
      || typeof config.publishable !== 'string' || !/^sb_publishable_[A-Za-z0-9_-]+$/.test(config.publishable)) {
      throw new RecordsStoreError('unavailable');
    }
    return { publishable: config.publishable, issue: await createRecordsTokenIssuer({
      projectRef, signingKey: config.signingKey,
    }) };
  } finally {
    await file.close();
  }
}

let stagingAccess: ReturnType<typeof loadStagingAccess> | undefined;

type RecordsResource = '/facturas' | '/traspasos' | '/cierres' | '/mermas' | '/historial' | '/catalogos' | '/gastos-fijos';
const productionResources: readonly RecordsResource[] = ['/facturas', '/traspasos', '/mermas'];

export async function openRecordsRelay(session: string | undefined, resource: RecordsResource, purpose: RecordsTokenPurpose = 'records') {
  if (purpose === 'production-analysis' && !productionResources.includes(resource)) throw new RecordsStoreError('forbidden');
  if (purpose === 'gasto-fijo-lectura' && resource !== '/gastos-fijos') throw new RecordsStoreError('forbidden');
  if (process.env.NODE_ENV !== 'development' || process.env.GESTION_LOCALES_ENV !== 'local-isolated'
    || process.env.GESTION_LOCALES_STAGING_RELAY !== '1') {
    throw new RecordsStoreError('unavailable');
  }
  stagingAccess ??= loadStagingAccess().catch(() => {
    stagingAccess = undefined;
    throw new RecordsStoreError('unavailable');
  });
  const { publishable, issue } = await stagingAccess;
  const jwt = await issue(session, purpose);
  if (!jwt) throw new RecordsStoreError('unauthorized');

  async function call(path: string, query: URLSearchParams | null, body?: object) {
    if (purpose !== 'records' && (path !== '' || body)) throw new RecordsStoreError('forbidden');
    let result: Response;
    try {
      result = await fetch(relay + resource + path + (query ? '?' + query : ''), {
        method: body ? 'POST' : 'GET', cache: 'no-store', redirect: 'error',
        signal: AbortSignal.timeout(9000),
        headers: {
          apikey: publishable, Authorization: 'Bearer ' + jwt,
          ...(body ? { 'Content-Type': 'application/json', Prefer: 'return=representation' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch {
      throw new RecordsStoreError('upstream');
    }
    if (result.status === 204) return null;
    const data: unknown = await result.json().catch(() => null);
    if (result.status === 401) throw new RecordsStoreError('unauthorized');
    if (result.status === 403) throw new RecordsStoreError('forbidden');
    if (!result.ok) {
      const errorCode = data && typeof data === 'object' && 'code' in data && typeof data.code === 'string'
        ? databaseErrors.get(data.code)
        : undefined;
      throw new RecordsStoreError(errorCode ?? 'upstream');
    }
    return data;
  }

  async function readRows<T>(path: string, query: URLSearchParams, body?: object) {
    const data = await call(path, query, body);
    if (!Array.isArray(data)) throw new RecordsStoreError('upstream');
    return data as T[];
  }

  return { call, readRows };
}
